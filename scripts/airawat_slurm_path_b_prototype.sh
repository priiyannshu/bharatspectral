#!/bin/bash
#SBATCH --job-name=bharatspectral_path_b
#SBATCH --partition=gpu
#SBATCH --nodes=1
#SBATCH --ntasks-per-node=4
#SBATCH --gres=gpu:4
#SBATCH --cpus-per-task=8
#SBATCH --time=04:00:00
#SBATCH --output=logs/path_b_%j.out
#SBATCH --error=logs/path_b_%j.err

# AIRAWAT 4-Hour Resumable Path B Prototype Runner
# Guarded at 220 minutes (3h 40m) so checkpoints flush safely before Slurm timeout.
set -euo pipefail
mkdir -p logs

echo "================================================================="
echo "AIRAWAT 4h GPU Window — BharatSpectral Path B Prototype"
echo "Job ID: ${SLURM_JOB_ID:-local} | Host: $(hostname) | $(date)"
echo "================================================================="

NPROC=${SLURM_NTASKS_PER_NODE:-$(python3 -c "import torch; print(max(1, torch.cuda.device_count()))")}
DATA_DIR="${DATA_DIR:-data/processed/patches/bharathsi_mini}"
CKPT_DIR="${CKPT_DIR:-outputs/checkpoints/airawat_proto}"

# 1. Self-Supervised Pretraining (AAM + RNRL + SHT + SSPE + ECSA)
torchrun --nproc_per_node="$NPROC" scripts/train_spectral_mae.py \
  --data_dir "$DATA_DIR" \
  --checkpoint_dir "$CKPT_DIR" \
  --preset small \
  --mode pretrain \
  --epochs 40 \
  --batch_size 64 \
  --lr 2e-4 \
  --amp_dtype bfloat16 \
  --walltime_guard_min 130 \
  --resume_latest

# 2. Ph-LoRA + FASU Unmixing Fine-Tuning + <15 MB ONNX Distillation
python3 scripts/train_spectral_mae.py \
  --data_dir "$DATA_DIR" \
  --checkpoint_dir "$CKPT_DIR" \
  --preset small \
  --mode finetune_fasu \
  --pretrained_ckpt "$CKPT_DIR/best_pretrain.pt" \
  --epochs 20 \
  --batch_size 64 \
  --lr 3e-4 \
  --amp_dtype bfloat16 \
  --walltime_guard_min 60 \
  --resume_latest \
  --distill_onnx

# 3. Real Cross-Domain Baselines + 7-Innovation Ablations + Scaling Cost BOM
python3 scripts/run_benchmarks_and_ablations.py \
  --data-dir "$DATA_DIR" \
  --ckpt-root "$CKPT_DIR" \
  --preset small \
  --epochs 12 \
  --dl-epochs 15

python3 scripts/benchmark_pi5_vs_gpu.py \
  --tag cuda \
  --preset small \
  --onnx-path "$CKPT_DIR/bharatspectral_edge_student.onnx"

echo "Completed AIRAWAT 4h Path B window at $(date)"
