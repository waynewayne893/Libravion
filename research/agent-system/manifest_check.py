"""Offline evidence inventory, one explicit input mapping, no filename guessing."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re


def inventory(manifest, inputs=None):
    manifest = manifest.resolve(strict=True)
    seen = set()
    rows = []
    for line, raw in enumerate(manifest.read_text(encoding="utf-8-sig").splitlines(), 1):
        if raw.startswith("#") or not raw.strip():
            continue
        match = re.fullmatch(r"([a-fA-F0-9]{64}) [ *](.+)", raw)
        if not match:
            raise ValueError(f"invalid manifest line {line}")
        expected, name = match.groups()
        parts = name.replace("\\", "/").split("/")
        if any(p in ("", ".", "..") or ":" in p for p in parts):
            raise ValueError(f"unsafe path at line {line}")
        root = manifest.parent
        if inputs and parts[0] == inputs[0]:
            root = inputs[1].resolve(strict=True)
            parts = parts[1:]
        file = root.joinpath(*parts).resolve()
        if not file.is_relative_to(root) or file in seen:
            raise ValueError(f"escaped or duplicate file at line {line}")
        seen.add(file)
        status = "unavailable"
        if file.is_file():
            with file.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            status = "matched" if digest == expected.lower() else "mismatch"
        rows.append((line, status))
    if not rows:
        raise ValueError("empty manifest")
    return dict(entries=len(rows), counts=dict(Counter(s for _, s in rows)),
                exceptions=[r for r in rows if r[1] != "matched"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("--mount", nargs=2, metavar=("PREFIX", "DIRECTORY"))
    args = parser.parse_args()
    mapping = (args.mount[0], Path(args.mount[1])) if args.mount else None
    result = inventory(args.manifest, mapping)
    print(json.dumps(result))
    raise SystemExit(int(bool(result["exceptions"])))
