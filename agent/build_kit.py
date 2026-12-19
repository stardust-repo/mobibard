#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""agent/ 의 문서와 스크립트를 mabinogi-mml-ai-kit.zip 하나로 묶는다(관리용).

    python agent/build_kit.py

내용이 같으면 같은 바이트의 zip이 나오도록 파일 시각을 고정한다.
"""
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "mabinogi-mml-ai-kit.zip")
ROOT = "mabinogi-mml-ai-kit"
FILES = [
    "AI_GUIDE.md",
    "README.md",
    "docs/01-mml-spec.md",
    "docs/02-writing-and-editing.md",
    "docs/03-files-and-conversion.md",
    "docs/04-mobibard-products.md",
    "scripts/mabimml.py",
]


def main():
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for rel in FILES:
            with open(os.path.join(HERE, rel), "rb") as f:
                data = f.read().replace(b"\r\n", b"\n")
            info = zipfile.ZipInfo("%s/%s" % (ROOT, rel), date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, data)
    print("저장: %s (%d바이트, 파일 %d개)" % (OUT, os.path.getsize(OUT), len(FILES)))


if __name__ == "__main__":
    main()
