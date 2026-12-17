#!/usr/bin/env python3
"""Build an unsigned Firefox XPI using only extension runtime files."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
output = root / "dist" / "ner-surligneur-natasha.xpi"
output.parent.mkdir(exist_ok=True)
files = [
    "manifest.json", "background.js", "inject.js", "popup.html", "popup.css",
    "popup.js", "src/content.js", "src/content.css", "src/ner-engine.js",
    "LICENSE",
]
for relative in ("_locales", "icons"):
    files.extend(str(p.relative_to(root)) for p in sorted((root / relative).rglob("*")) if p.is_file())
with ZipFile(output, "w", ZIP_DEFLATED) as archive:
    for filename in files:
        archive.write(root / filename, filename)
print(output)
