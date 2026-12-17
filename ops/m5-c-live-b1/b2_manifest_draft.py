#!/usr/bin/env python3
"""B-2 manifest draft generator (budget 0, never production-usable).

Usage:
    python ops/m5-c-live-b1/b2_manifest_draft.py --evidence <dir> --install <root> --out <draft.json>
"""
import argparse, json, sys
from pathlib import Path

SCOPE = "Libravion#22/PhaseB/ACP-ChatOnly"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--evidence", required=True)
    ap.add_argument("--install", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    ev = Path(args.evidence).resolve()
    install = Path(args.install).resolve()
    files = json.loads((ev / "install-sha256.json").read_text(encoding="utf-8"))
    signature = json.loads((ev / "signature.json").read_text(encoding="utf-8"))
    report = json.loads((ev / "normalized.json").read_text(encoding="utf-8"))

    exe_hash = files.pop("DeepSeek Harness.exe")
    archive_hash = files.pop("resources/app.asar")
    draft = dict(
        scope=SCOPE,
        authorization=None,
        review=None,
        measured=None,
        expires=None,
        budget=0,
        install=str(install),
        version="0.3.0-rc.3",
        signer=signature[0]["thumbprint"],
        exe_hash=exe_hash,
        archive_hash=archive_hash,
        dependencies=files,
        launch_hash=None,
        effective_hash=report.get("effective_sha256"),
        report=report,
        credential_ref=None,
        agent_name=None,
        agent_version=None,
    )
    Path(args.out).write_text(json.dumps(draft, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"dependencies": len(files), "budget": 0, "production_usable": False}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
