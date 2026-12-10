#!/usr/bin/env python3
"""Build all 4 BharatSpectral BTP-1 role-wise Study & Presentation PDFs.

Usage:
    python3 report/role_guides/build_role_guides.py
Outputs:
    report/role_guides/Role1_Data_Acquisition_and_Preprocessing.pdf
    report/role_guides/Role2_Spectroscopy_Engine_and_Validation.pdf
    report/role_guides/Role3_Core_WebGIS_and_Edge_API.pdf
    report/role_guides/Role4_AI_Copilot_and_Reporting.pdf
"""
from __future__ import annotations

import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from content_role1 import get_role1_spec
from content_role2 import get_role2_spec
from content_role3 import get_role3_spec
from content_role4 import get_role4_spec
from template import render_role_pdf


def get_page_count(pdf_path: Path) -> str:
    try:
        out = subprocess.check_output(["pdfinfo", str(pdf_path)], text=True)
        for line in out.splitlines():
            if line.startswith("Pages:"):
                return line.split(":", 1)[1].strip()
    except Exception:
        pass
    return "?"


def main() -> None:
    specs = [
        get_role1_spec(),
        get_role2_spec(),
        get_role3_spec(),
        get_role4_spec(),
    ]
    for spec in specs:
        pdf_path = render_role_pdf(spec, HERE)
        pages = get_page_count(pdf_path)
        size_kb = pdf_path.stat().st_size / 1024.0
        print(f"Built {pdf_path.name}: {pages} pages ({size_kb:.1f} KiB)")


if __name__ == "__main__":
    main()
