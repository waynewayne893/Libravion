#!/usr/bin/env python3
"""B-1 attempt 2 · effective configuration measurement.

Reads the real `--dump-config` output and the overlay that produced it, and
writes the normalized summary the host gate evaluates. The summary never
claims a DSH-side switch that rc.3 does not have: private session content is
reported as an isolated local boundary, never as "disabled".

Usage:
    python ops/m5-c-live-b1/measure_effective_config.py \
        --run <isolated run dir> --plan <run/plan.json> --out <evidence dir>
"""
import argparse, hashlib, json, sys
from pathlib import Path

import yaml


class Loader(yaml.SafeLoader):
    pass


# The dump does not evaluate !!js; keep the raw expression as a string so the
# gate can refuse it instead of guessing its value.
Loader.add_constructor("tag:yaml.org,2002:js", lambda loader, node: loader.construct_scalar(node))


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--plan", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    run = Path(args.run).resolve()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
    effective = run / "effective.yml"
    rows = yaml.load(effective.read_text(encoding="utf-8"), Loader=Loader)
    by = {row["id"]: row for row in rows}
    if len(by) != len(rows):
        raise SystemExit("duplicate plugin ids in the effective configuration")

    def cfg(key):
        return by.get(key, {}).get("config") or {}

    def raw_disabled(key):
        return by.get(key, {}).get("disabled")

    def off(key):
        return raw_disabled(key) is True

    def present(names):
        return [k for k in names.split() if k in by and not off(k)]

    required_disabled = plan["required_disabled"]
    required_enabled = plan["required_enabled"]
    disabled_values = {k: raw_disabled(k) for k in required_disabled if k in by}
    enabled_values = {k: raw_disabled(k) for k in required_enabled if k in by}
    missing = [k for k in required_disabled if k not in by]

    tools = [k for k in by if not off(k) and k.startswith("tool-") and k not in ("tool-result-pruner", "tool-registry-native")]
    mcp = [k for k in by if not off(k) and "mcp" in (by[k].get("name") or "").lower()]
    upload_rows = present("otel session-log-deepseek session-telemetry-otel remote-access typert-gateway")

    report = dict(
        provenance="rc.3 CLI --profile acp --dump-config with the candidate overlay; plugins unmounted, !!js unevaluated",
        path=str(effective),
        effective_sha256=digest(effective),
        row_count=len(by),
        required_disabled_total=len(required_disabled),
        required_disabled_ok=sum(1 for k in required_disabled if off(k)),
        required_disabled_values=disabled_values,
        required_enabled_values=enabled_values,
        missing_required_rows=missing,
        active_tool_provider_rows=tools,
        active_mcp_rows=mcp,
        acp_config=cfg("acp").get("provider"),
        acp_model=cfg("acp").get("model"),
        account_mode=None,
        credentials_watch_disabled=cfg("credentials").get("watch") is False,
        session_log_enabled=cfg("session-log-deepseek").get("enabled"),
        telemetry_disabled=off("session-telemetry-otel"),
        llm_retry_disabled=off("llm-retry"),
        compaction_disabled=off("compaction-basic"),
        title_llm_disabled=off("session-title-llm"),
        approval_policy=cfg("approval").get("policy"),
        sandbox_mode=cfg("sandbox-policy").get("mode"),
        sandbox_workspaceRoot=cfg("sandbox-policy").get("workspaceRoot"),
        permission_defaultPreset=cfg("permission").get("defaultPreset"),
        permission_chat_only=(cfg("permission").get("presets") or {}).get("chat-only"),
        session_root=cfg("session-persistence-jsonl").get("root"),
        session_compression=cfg("session-persistence-jsonl").get("compression"),
        active_subagent_rows=present("subagent agent-team"),
        active_workflow_rows=present("workflow-ptc ptc-runtime"),
        # pwsh-sandbox is a required-enabled row and is reported separately.
        unexpected_active_rows=present(
            "goal goal-round-driver command-goal command-compact command-feedback commands "
            "plugin-manager config-editor settings bash-sandbox"
        ),
        active_upload_rows=upload_rows,
        api_route_disabled=off("llm-deepseek"),
        all_log_upload_disabled=not upload_rows,
        # Honest private-content split. rc.3 has no switch that stops DSH from
        # writing session content, so this field stays null and must never be
        # set to true.
        session_private_content_disabled=None,
        dsh_native_private_content_storage=(
            "isolated-local-sessions"
            if cfg("session-persistence-jsonl").get("root") == str(run / "sessions") and not upload_rows
            else None
        ),
        libravion_host_zero_retention=None,
        auxiliary_inference_disabled=None,
        row_semantics="active lists denote rows without a boolean disabled=true; no plugin was mounted by the dump",
    )

    errors = []
    if missing:
        errors.append("required rows missing from the effective configuration")
    if any(v is not True for v in disabled_values.values()):
        errors.append("a required row is not disabled with a boolean true")
    if any(v is not False for v in enabled_values.values()):
        errors.append("a required enabled row is not an explicit boolean false")
    if tools or mcp:
        errors.append("tool or MCP providers are still active")
    if report["active_subagent_rows"] or report["active_workflow_rows"] or report["unexpected_active_rows"]:
        errors.append("sub-agent, workflow or reviewed services are still active")
    if upload_rows:
        errors.append("telemetry, log upload or gateway rows are still active")
    if not report["api_route_disabled"]:
        errors.append("API key route is not disabled")
    if report["session_compression"] != "zstd":
        errors.append("session compression is not pinned to zstd")
    report["errors"] = errors
    report["gate_pass"] = not errors

    (out / "normalized.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    (out / "config-rows.json").write_text(
        json.dumps(
            [dict(id=r["id"], name=r.get("name"), disabled=r.get("disabled"), disabled_field_present="disabled" in r) for r in rows],
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(json.dumps({"gate_pass": report["gate_pass"], "errors": errors, "rows": len(by)}, indent=2, ensure_ascii=False))
    return 0 if report["gate_pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
