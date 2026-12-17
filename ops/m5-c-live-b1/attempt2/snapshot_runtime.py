#!/usr/bin/env python3
"""Runtime snapshot recorder for the B-1 attempt 2 zero-inference program.

Records the identity of every file and directory inside an isolated root:
relative path, size, SHA-256, modification time, the Windows reparse point
flag, the hard link count and the device name reservation state. The record
is what proves that the profile group, the session tree and the overlay hold
exactly the expected objects.

Usage:
    python snapshot_runtime.py --root <isolated root> --out <snapshot.json>
"""
import argparse, hashlib, json, os, sys, stat
from pathlib import Path

RESERVED = {'CON', 'PRN', 'AUX', 'NUL'}


def reserved(name: str) -> bool:
    normalized = name.rstrip(' .').upper()
    base = normalized.split('.')[0]
    if base in RESERVED:
        return True
    return len(base) == 4 and base[:3] in ('COM', 'LPT') and base[3] in '123456789'


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', required=True)
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    root = Path(args.root).resolve()
    entries = []
    for base, dirs, files in os.walk(root):
        for name in list(dirs) + list(files):
            path = Path(base) / name
            rel = path.relative_to(root).as_posix()
            try:
                st = path.lstat()
            except OSError as exc:
                entries.append({'path': rel, 'error': str(exc)})
                continue
            is_link = path.is_symlink()
            reparse = bool(getattr(st, 'st_file_attributes', 0) & 0x400)
            item = {
                'path': rel,
                'directory': path.is_dir(),
                'size': st.st_size,
                'mtime_ns': st.st_mtime_ns,
                'links': st.st_nlink,
                'reparse_point': reparse,
                'symlink': is_link,
                'reserved_device_name': reserved(name),
            }
            if path.is_file() and not is_link:
                item['sha256'] = digest(path)
            entries.append(item)
    entries.sort(key=lambda e: e['path'])
    record = {
        'root': str(root),
        'entry_count': len(entries),
        'reserved_device_names': [e['path'] for e in entries if e.get('reserved_device_name')],
        'reparse_points': [e['path'] for e in entries if e.get('reparse_point')],
        'multi_link_files': [e['path'] for e in entries if (e.get('links') or 1) > 1],
        'entries': entries,
    }
    Path(args.out).write_text(json.dumps(record, indent=2, ensure_ascii=False), encoding='utf-8')
    print(json.dumps({k: v for k, v in record.items() if k != 'entries'}, indent=2, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
