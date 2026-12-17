#!/usr/bin/env python3
"""B-1 attempt 2 · synthetic dump-shaped configuration.

Builds a configuration file with the row identity of the measured rc.3 dump
and the disabled rows of the candidate overlay. It is a fixture for the
static check only: it is never presented as a measured dump, and the
measurement records it as `synthetic`.

Usage:
    python ops/m5-c-live-b1/make_synthetic_dump.py \
        --overlay <overlay.yml> --out <effective.yml> --model <model> \
        --workspace <path> --sessions <path>
"""
import argparse, json, sys
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[2]
IDENTITY = REPO / 'ops' / 'm5-c-live-b1' / 'rc3-row-identity.json'


class Loader(yaml.SafeLoader):
    pass


Loader.add_constructor('tag:yaml.org,2002:js', lambda loader, node: loader.construct_scalar(node))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--overlay', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--model', required=True)
    ap.add_argument('--workspace', required=True)
    ap.add_argument('--sessions', required=True)
    args = ap.parse_args()

    overlay = yaml.safe_load(Path(args.overlay).read_text(encoding='utf-8'))
    identity = json.loads(IDENTITY.read_text(encoding='utf-8'))
    names = {row['id']: row['name'] for row in identity['rows']}

    disabled = {row['id'] for row in overlay if row.get('disabled') is True}
    enabled = {row['id'] for row in overlay if row.get('disabled') is False}
    configs = {row['id']: (row.get('config') or {}) for row in overlay}

    lines = ['# synthetic dump-shaped fixture; not a measured rc.3 dump']
    for rid, name in names.items():
        lines.append(f'- id: {rid}')
        lines.append(f"  name: '{name}'")
        if rid in disabled:
            lines.append('  disabled: true')
        elif rid in enabled:
            lines.append('  disabled: false')
        cfg = configs.get(rid)
        if cfg:
            lines.append('  config:')
            for key, value in cfg.items():
                lines.append(f'    {key}: {json.dumps(value)}')
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(json.dumps({'out': str(out), 'rows': len(names), 'disabled': len(disabled), 'enabled': len(enabled)}, indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
