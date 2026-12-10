# 8 Conclusions and Future Work

## 8.1 Conclusions

In BTP-1, BharatSpectral demonstrated that public Indian hyperspectral Earth observation archives can be delivered directly in a standard web browser at zero cloud egress cost without specialist desktop software. We built an automated NASA CMR ingestion and Raspberry Pi 5 preprocessing pipeline converting raw AVIRIS-NG Level-2 (425-band, 4–8 m) and NASA EMIT Level-2A (285-band, 60 m) granules into quantized `uint16` BIP cubes and `EPSG:3857` DEFLATE COG tile pyramids across **43 live pan-India corridors (2 AVIRIS-NG and 41 EMIT, totaling 9.603 GB / 8.944 GiB)**. A verified deterministic physical spectroscopy engine (43 Python and 21 TypeScript unit tests passing; `1.66 ms/pixel` in Python) was deployed on Cloudflare R2, Workers (`27.16 KiB` gzipped), and Pages alongside a physically grounded **Gemini 4 Live** spectral assistant. Controlled physical audits quantified classical SAM albedo blindness (`36.4%` error) and FCLS intercropping unmixing error (`RMSE_A = 0.278`), establishing clear handoff boundaries for BTP-2 machine learning integration.

## 8.2 Limitations

Current BTP-1 outputs rely on single-date acquisitions without synchronous field spectrometer ground truth, crop curated corridor windows rather than wall-to-wall national mosaics to fit the 10 GB free-tier R2 bucket, and omit ISRO HysIS due to Bhoonidhi API constraints.

## 8.3 Remaining Tasks and Future Work

In BTP-2 during the eighth semester, all machine learning modeling and benchmarking will be executed: expanding the platform to host hyperspectral data across India's entire landmass, training **BharatSpectral-MAE** on that full-India corpus using GPU compute infrastructure (to be selected in BTP-2), benchmarking against classical and deep baselines, and coupling BharatSpectral-MAE with the BTP-1 physical spectroscopy engine so both process hyperspectral data cubes jointly inside the serverless WebGIS platform.
