#!/usr/bin/env bash
# Install only for the current user. No sudo or HTTP service is needed.
set -euo pipefail
umask 077

SOURCE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$HOME/.local/share/ner-surligneur-natasha"
MANIFEST_DIR="$HOME/.mozilla/native-messaging-hosts"
mkdir -p "$ROOT" "$MANIFEST_DIR"

if ! [[ -x "$ROOT/venv/bin/python" ]]; then
  if command -v uv >/dev/null 2>&1; then
    uv venv --python 3.12 "$ROOT/venv"
  elif command -v python3.12 >/dev/null 2>&1; then
    python3.12 -m venv "$ROOT/venv"
  else
    echo "Install uv (Arch: sudo pacman -S uv) or Python 3.12, then retry." >&2
    exit 1
  fi
fi

if command -v uv >/dev/null 2>&1; then
  uv pip install --python "$ROOT/venv/bin/python" -r "$SOURCE/requirements.txt"
else
  "$ROOT/venv/bin/python" -m pip install -r "$SOURCE/requirements.txt"
fi

install -m 644 "$SOURCE/host.py" "$ROOT/host.py"
cat > "$ROOT/launch.sh" <<'SH'
#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec "$ROOT/venv/bin/python" "$ROOT/host.py"
SH
chmod 700 "$ROOT/launch.sh"

"$ROOT/venv/bin/python" "$ROOT/host.py" --self-test
# Register only after the installed model passes its smoke test.
"$ROOT/venv/bin/python" - "$ROOT" "$MANIFEST_DIR" <<'PY'
import json
import pathlib
import sys

root, manifest_dir = map(pathlib.Path, sys.argv[1:])
manifest = {
    "name": "ner_surligneur_natasha",
    "description": "Local Natasha NER analyzer for Firefox",
    "path": str(root / "launch.sh"),
    "type": "stdio",
    "allowed_extensions": ["ner-surligneur-natasha@megannnn98.github"],
}
target = manifest_dir / "ner_surligneur_natasha.json"
target.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print("Registered:", target)
PY

echo "Ready. Open the extension in Firefox and analyze a page."
