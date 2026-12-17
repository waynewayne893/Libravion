#!/usr/bin/env python3
"""ACP frame ledger for the B-1 attempt 2 zero-inference program.

Reads a JSONL transcript of the ACP stdio channel and records every frame,
the methods that were called and how many prompts were sent. The zero prompt
constraint is checked here: the program must be able to prove that no
`session/prompt` frame ever reached the peer.

Usage:
    python acp_frame_log.py --transcript <frames.jsonl> --out <ledger.json>
"""
import argparse, json, sys
from pathlib import Path


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--transcript', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--max-prompts', type=int, default=0)
    args = ap.parse_args()
    frames = []
    for number, line in enumerate(Path(args.transcript).read_text(encoding='utf-8').splitlines(), 1):
        line = line.strip()
        if not line:
            continue
        try:
            frames.append({'line': number, 'frame': json.loads(line)})
        except json.JSONDecodeError:
            frames.append({'line': number, 'frame': None, 'error': 'invalid json'})
    methods = []
    prompts = 0
    for item in frames:
        frame = item.get('frame') or {}
        method = frame.get('method')
        if method:
            methods.append(method)
        if method == 'session/prompt':
            prompts += 1
    ledger = {
        'transcript': str(Path(args.transcript).resolve()),
        'frame_count': len(frames),
        'methods': sorted(set(methods)),
        'method_counts': {m: methods.count(m) for m in sorted(set(methods))},
        'prompt_count': prompts,
        'zero_prompt_respected': prompts <= args.max_prompts,
        'frames': frames,
    }
    Path(args.out).write_text(json.dumps(ledger, indent=2, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({k: v for k, v in ledger.items() if k != 'frames'}, indent=2, ensure_ascii=False))
    return 0 if ledger['zero_prompt_respected'] else 1


if __name__ == '__main__':
    sys.exit(main())
