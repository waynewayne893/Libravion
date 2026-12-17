#!/usr/bin/env python3
"""B-1 attempt 2 · effective configuration measurement.

Five evidence layers are kept apart, because they prove different things:

1. overlay intent          — the overlay file the candidate would launch with
2. dump static check       — the measured `--dump-config` rows and their identity
3. profile boot evidence   — only a real boot can produce this
4. ACP runtime evidence    — only a live session can produce this
5. production admission    — a Human decision on a separately reviewed build

This script only ever produces layer 1 and layer 2. Layers 3 to 5 stay
`not_measured`; a static check is never presented as a runtime proof. The
host gate evaluates the same rules, so the two cannot disagree.

Usage:
    python ops/m5-c-live-b1/measure_effective_config.py \
        --run <isolated run dir> --plan <run/plan.json> --out <evidence dir> \
        [--evidence-kind dump-static|synthetic]
"""
import argparse, hashlib, json, os, subprocess, sys
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[2]
IDENTITY = REPO / 'ops' / 'm5-c-live-b1' / 'rc3-row-identity.json'


class Loader(yaml.SafeLoader):
    pass


# The dump does not evaluate !!js; keep the raw expression as a string so the
# gate can refuse it instead of guessing its value.
Loader.add_constructor('tag:yaml.org,2002:js', lambda loader, node: loader.construct_scalar(node))


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def row_identity(rows) -> str:
    h = hashlib.sha256()
    for row in rows:
        h.update(str(row['id']).encode('utf-8'))
        h.update(b'\t')
        h.update(str(row.get('name') or '').encode('utf-8'))
        h.update(b'\n')
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--run', required=True)
    ap.add_argument('--plan', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--evidence-kind', default='synthetic', choices=['dump-static', 'synthetic'])
    args = ap.parse_args()

    run = Path(args.run).resolve()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    plan = json.loads(Path(args.plan).read_text(encoding='utf-8'))
    effective = run / 'effective.yml'
    if not effective.is_file():
        raise SystemExit('the measured effective configuration is missing')
    rows = yaml.load(effective.read_text(encoding='utf-8'), Loader=Loader)
    by = {row['id']: row for row in rows}
    if len(by) != len(rows):
        raise SystemExit('duplicate plugin ids in the effective configuration')

    # Layer 1: the overlay intent. The plan must describe the overlay bytes
    # that are actually on disk, otherwise the plan proves nothing.
    overlay = run / 'overlay' / 'chat-only.override.yml'
    overlay_hash = digest(overlay) if overlay.is_file() else None
    if overlay_hash is None or overlay_hash != plan.get('overlay_hash'):
        raise SystemExit('the plan does not describe the overlay bytes on disk')

    # Layer 2: the dump static check against the pinned rc.3 row identity.
    identity = json.loads(IDENTITY.read_text(encoding='utf-8'))
    expected = {row['id']: row['name'] for row in identity['rows']}
    errors = []
    unknown = sorted(set(by) - set(expected))
    if unknown:
        errors.append('the dump contains rows the pinned rc.3 identity does not know: ' + ', '.join(unknown))
    for rid, name in expected.items():
        row = by.get(rid)
        if row is None:
            errors.append(f'the pinned row {rid} is missing from the dump')
        elif (row.get('name') or None) != name:
            errors.append(f'the row {rid} does not map to the pinned package {name}')
    if len(rows) != identity['row_count']:
        errors.append(f'the dump has {len(rows)} rows, the pinned identity has {identity["row_count"]}')
    if row_identity(rows) != identity['row_identity_sha256']:
        errors.append('the row identity digest does not match the pinned rc.3 identity')

    required_disabled = plan['required_disabled']
    required_enabled = plan['required_enabled']
    disabled_values = {k: (by.get(k) or {}).get('disabled') for k in required_disabled}
    enabled_values = {k: (by.get(k) or {}).get('disabled') for k in required_enabled}
    missing = [k for k in required_disabled if k not in by]
    for k, v in disabled_values.items():
        if v is not True:
            errors.append(f'the required row {k} is not disabled with a boolean true')
    for k, v in enabled_values.items():
        if v is not False:
            errors.append(f'the required enabled row {k} is not an explicit boolean false')

    def cfg(key):
        return (by.get(key) or {}).get('config') or {}

    def off(key):
        return (by.get(key) or {}).get('disabled') is True

    def present(names):
        return [k for k in names.split() if k in by and not off(k)]

    upload_rows = present('otel session-log-deepseek session-telemetry-otel remote-access typert-gateway')
    # The classification comes from the pinned row identity, not from an id
    # prefix: a tool registry is not a tool provider.
    kinds = {row['id']: row['kind'] for row in identity['rows']}
    packages = {row['id']: row['package'] for row in identity['rows']}
    services = {row['id']: row['required_services'] for row in identity['rows']}
    tools = [k for k in by if not off(k) and kinds.get(k) == 'tool']
    mcp = [k for k in by if not off(k) and kinds.get(k) == 'mcp']
    permission_enabled = 'permission' in by and not off('permission')
    persistence_enabled = 'session-persistence-jsonl' in by and not off('session-persistence-jsonl')
    sessions_root = run / 'sessions'
    if upload_rows:
        errors.append('telemetry, log upload or gateway rows are still active')
    if tools:
        errors.append('tool providers are still active')
    if mcp:
        errors.append('MCP providers are still active')
    if not permission_enabled:
        errors.append('the permission preset is not mounted')
    if not persistence_enabled:
        errors.append('the session persistence plugin is not mounted')
    if cfg('session-persistence-jsonl').get('compression') != 'zstd':
        errors.append('session compression is not pinned to zstd')
    if cfg('credentials').get('watch') is not False:
        errors.append('credential watching is not disabled')
    if (cfg('acp') or {}).get('provider') != 'deepseek-account':
        errors.append('the acp profile is not the account route')
    # The same core constraints the Rust gate enforces. A static check that
    # disagrees with the host gate is a defect, not a second opinion.
    if cfg('approval').get('policy') != 'never':
        errors.append('the approval policy must be never')
    if cfg('sandbox-policy').get('mode') != 'read-only':
        errors.append('the sandbox mode must be read-only')
    if cfg('permission').get('defaultPreset') != 'chat-only':
        errors.append('the permission default preset must be chat-only')
    preset = (cfg('permission').get('presets') or {}).get('chat-only') or {}
    if preset.get('sandbox') != 'read-only' or preset.get('approval') != 'never':
        errors.append('the chat-only preset must be read-only/never')
    if cfg('session-persistence-jsonl').get('root') != str(sessions_root):
        errors.append('the session root does not match the isolated session root')
    if not sessions_root.is_dir():
        errors.append('the isolated session root does not exist')
    if cfg('session-log-deepseek').get('enabled') is not False:
        errors.append('the session log plugin is not disabled')
    if not (cfg('acp').get('model') or '').strip():
        errors.append('the acp model must not be empty')
    # Every enabled row must find each service it requires. The providers are
    # pinned from the rc.3 sources, and a provider that is a plugin row must
    # itself be enabled.
    plugin_providers = {svc: set(provs) for svc, provs in identity.get('plugin_service_providers', {}).items()}
    host_builtin = {svc: set(provs) for svc, provs in identity.get('host_builtin_services', {}).items()}
    ids_by_package = {}
    for row in identity['rows']:
        ids_by_package.setdefault(row['package'], []).append(row['id'])
    missing_services = []
    for rid in sorted(by):
        if off(rid):
            continue
        for svc in services.get(rid, []):
            live = set()
            for prov in plugin_providers.get(svc, []):
                for pid in ids_by_package.get(prov, []):
                    if pid in by and not off(pid):
                        live.add(prov)
            # A host built-in is confirmed by the pinned source evidence.
            for prov in host_builtin.get(svc, []):
                live.add(prov)
            if not live:
                missing_services.append(f'{rid} requires {svc}')
    for absent in missing_services:
        errors.append('a required service is not mounted: ' + absent)
    # A relation that cannot be confirmed from the sources is UNKNOWN. An
    # unknown relation never passes.
    unknown_services = []
    for rid in sorted(by):
        if off(rid):
            continue
        for svc in services.get(rid, []):
            provs = plugin_providers.get(svc, set()) | host_builtin.get(svc, set())
            if not provs:
                unknown_services.append(f'{rid} requires {svc} (no confirmed provider)')
    for unknown in unknown_services:
        errors.append('a required service has no confirmed provider: ' + unknown)

    report = dict(
        evidence_kind=args.evidence_kind,
        provenance=(
            'rc.3 CLI --profile acp --dump-config with the candidate overlay; plugins unmounted, !!js unevaluated'
            if args.evidence_kind == 'dump-static'
            else 'synthetic dump-shaped fixture; no rc.3 CLI run produced this file'
        ),
        evidence_layers={
            'overlay_intent': {'status': 'measured', 'sha256': overlay_hash, 'required_disabled': len(required_disabled), 'required_enabled': len(required_enabled)},
            'dump_static_check': {'status': 'measured', 'path': str(effective), 'sha256': digest(effective), 'row_count': len(rows), 'row_identity_sha256': row_identity(rows)},
            'profile_boot_evidence': {'status': 'not_measured'},
            'acp_runtime_evidence': {'status': 'not_measured'},
            'production_admission': {'status': 'not_measured'},
        },
        path=str(effective),
        effective_sha256=digest(effective),
        row_count=len(rows),
        row_identity_sha256=row_identity(rows),
        required_disabled_total=len(required_disabled),
        required_disabled_ok=sum(1 for k in required_disabled if off(k)),
        required_disabled_values=disabled_values,
        required_enabled_values=enabled_values,
        missing_required_rows=missing,
        active_tool_provider_rows=tools,
        active_mcp_rows=mcp,
        active_upload_rows=upload_rows,
        active_subagent_rows=present('subagent agent-team'),
        active_workflow_rows=present('workflow-ptc ptc-runtime'),
        unknown_active_rows=unknown,
        unknown_required_services=unknown_services,
        missing_required_services=missing_services,
        unexpected_active_rows=present(
            'goal goal-round-driver command-goal command-compact command-feedback commands '
            'plugin-manager config-editor settings bash-sandbox'
        ),
        acp_config=cfg('acp').get('provider'),
        acp_model=cfg('acp').get('model'),
        account_mode=None,
        credentials_watch_disabled=cfg('credentials').get('watch') is False,
        session_log_enabled=cfg('session-log-deepseek').get('enabled'),
        telemetry_disabled=off('session-telemetry-otel'),
        llm_retry_disabled=off('llm-retry'),
        compaction_disabled=off('compaction-basic'),
        title_llm_disabled=off('session-title-llm'),
        permission_enabled=permission_enabled,
        persistence_enabled=persistence_enabled,
        all_log_upload_disabled=not upload_rows,
        api_route_disabled=off('llm-deepseek'),
        approval_policy=cfg('approval').get('policy'),
        sandbox_mode=cfg('sandbox-policy').get('mode'),
        sandbox_workspaceRoot=cfg('sandbox-policy').get('root') or cfg('sandbox-policy').get('workspaceRoot'),
        permission_defaultPreset=cfg('permission').get('defaultPreset'),
        permission_chat_only=(cfg('permission').get('presets') or {}).get('chat-only'),
        session_root=cfg('session-persistence-jsonl').get('root'),
        session_compression=cfg('session-persistence-jsonl').get('compression'),
        # Honest private-content split. rc.3 has no switch that stops DSH from
        # writing session content, so this stays null unless the isolated
        # session root really exists on disk.
        session_private_content_disabled=None,
        dsh_native_private_content_storage=(
            'isolated-local-sessions'
            if sessions_root.is_dir()
            and cfg('session-persistence-jsonl').get('root') == str(sessions_root)
            and not upload_rows
            else None
        ),
        libravion_host_zero_retention=None,
        auxiliary_inference_disabled=None,
        row_semantics='active lists denote rows without a boolean disabled=true; a dump mounts no plugin',
    )
    report['errors'] = errors
    report['gate_pass'] = not errors
    # The verdict belongs to the Rust gate: this script produces the evidence
    # and asks the deterministic verifier for the decision, so the two cannot
    # disagree.
    (out / 'normalized.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding='utf-8')
    gate_bin = os.environ.get('LIBRAVION_GATE_BIN', '')
    if gate_bin:
        verdict = subprocess.run(
            [gate_bin, '--b1-gate-check', str(out / 'normalized.json'), str(run / 'workspace'), str(sessions_root)],
            capture_output=True,
            text=True,
        )
        gate_report = {}
        gate_file = out / 'normalized.gate.json'
        if gate_file.is_file():
            try:
                gate_report = json.loads(gate_file.read_text(encoding='utf-8'))
            except (OSError, json.JSONDecodeError):
                gate_report = {}
        report['rust_gate'] = {
            'binary': gate_bin,
            'exit_code': verdict.returncode,
            'gate_pass': gate_report.get('gate_pass'),
            'errors': gate_report.get('errors', []),
        }
        if gate_report.get('gate_pass') is not True:
            report['gate_pass'] = False
            for error in gate_report.get('errors', []):
                if error not in report['errors']:
                    report['errors'].append(error)
    report['errors'] = errors

    (out / 'normalized.json').write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding='utf-8')
    (out / 'config-rows.json').write_text(
        json.dumps(
            [dict(id=r['id'], name=r.get('name'), disabled=r.get('disabled'), disabled_field_present='disabled' in r) for r in rows],
            indent=2,
            ensure_ascii=False,
        ),
        encoding='utf-8',
    )
    print(json.dumps({'gate_pass': report['gate_pass'], 'errors': errors, 'rows': len(rows), 'evidence_kind': args.evidence_kind}, indent=2, ensure_ascii=False))
    return 0 if report['gate_pass'] else 1


if __name__ == '__main__':
    sys.exit(main())
