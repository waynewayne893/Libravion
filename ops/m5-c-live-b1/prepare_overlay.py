#!/usr/bin/env python3
"""B-1 attempt 2 · overlay preparation.

The overlay is never re-implemented here: the tested Rust code writes it.

Usage (from the candidate worktree, on a host that has cargo):
    python ops/m5-c-live-b1/prepare_overlay.py \
        --run <isolated run dir> --credential-ref <path string only> \
        --model deepseek-flash --commit <candidate sha>

The script refuses to write anything unless the overlay it received satisfies
the same invariants the host gate enforces.
"""
import argparse, hashlib, json, os, subprocess, sys
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[2]
MANIFEST = REPO / "apps/desktop/src-tauri/Cargo.toml"
TEST = "agent_adapter::dsh_acp::tests::dump_chat_only_overlay_for_measurement"


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--credential-ref", required=True)
    ap.add_argument("--model", required=True)
    ap.add_argument("--commit", required=True)
    args = ap.parse_args()

    run = Path(args.run).resolve()
    overlay = run / "overlay" / "chat-only.override.yml"
    overlay.parent.mkdir(parents=True, exist_ok=True)
    if overlay.exists():
        raise SystemExit("overlay already exists; use a fresh run directory")

    env = dict(os.environ)
    env.update(
        LIBRAVION_OVERLAY_OUT=str(overlay),
        LIBRAVION_OVERLAY_WORKSPACE=str(run / "workspace"),
        LIBRAVION_OVERLAY_SESSIONS=str(run / "sessions"),
        LIBRAVION_OVERLAY_CREDENTIAL=args.credential_ref,
        LIBRAVION_OVERLAY_MODEL=args.model,
    )
    subprocess.run(
        ["cargo", "test", "--manifest-path", str(MANIFEST), "--", "--exact", TEST, "--nocapture"],
        check=True,
        env=env,
    )
    if not overlay.is_file():
        raise SystemExit("the dump test did not write the overlay")

    rows = {row["id"]: row for row in yaml.safe_load(overlay.read_text(encoding="utf-8"))}
    disabled = sorted(i for i, r in rows.items() if r.get("disabled") is True)
    enabled = sorted(i for i, r in rows.items() if r.get("disabled") is False)
    problems = []
    # Rows that only carry `config:` (acp, credentials, sandbox-policy, ...) have no
    # `disabled` key at all and are enabled by default. Only a row that *has*
    # the key must carry a real boolean; a missing key is not a non-boolean value.
    for row_id, row in rows.items():
        if "disabled" in row and not isinstance(row["disabled"], bool):
            problems.append(f"row {row_id} carries a non-boolean disabled value")
    log = rows.get("session-log-deepseek", {})
    if log.get("disabled") is not True or (log.get("config") or {}).get("enabled") is not False:
        problems.append("session-log-deepseek must be disabled and enabled:false")
    if (rows.get("credentials", {}).get("config") or {}).get("watch") is not False:
        problems.append("credentials.watch must be false")
    persistence = rows.get("session-persistence-jsonl", {}).get("config") or {}
    if persistence.get("compression") != "zstd":
        problems.append("session-persistence-jsonl.compression must be zstd")
    if (rows.get("acp", {}).get("config") or {}) != {"provider": "deepseek-account", "model": args.model}:
        problems.append("acp provider/model mismatch")
    if enabled != ["pwsh-sandbox"]:
        problems.append(f"required enabled rows must be exactly pwsh-sandbox, got {enabled}")
    if problems:
        raise SystemExit("overlay rejected: " + "; ".join(problems))

    plan = dict(
        overlay_hash=digest(overlay),
        required_disabled=disabled,
        required_enabled=enabled,
        source_commit=args.commit,
        provider="deepseek-account",
        model=args.model,
        credential_reference="path string only, contents never read",
        profile="acp",
        measurement="--dump-config only",
        profile_boot=False,
    )
    (run / "plan.json").write_text(json.dumps(plan, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({"overlay": str(overlay), "required_disabled": len(disabled), "hash": plan["overlay_hash"]}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
