"""Compare five #55 blobs to a local read-only source snapshot."""
from hashlib import sha1
from pathlib import Path
import sys

PINS = {
    'src-tauri/src/workflow/planner.rs': '121547f2a10581d19377ba2a20e4ceb978c50074',
    'src-tauri/src/workflow/dispatch.rs': '702dae5f9636d1291aa708fbaa0fdea875e2f04b',
    'src-tauri/src/workflow/tests.rs': 'f30f0f8fc286f59bbae69946dd91ae6e0d6a1e72',
    'src/workflow/contract.ts': '8ca24a14b922fada58c5b6b0296d09886cdea432',
    'src/workflow/templates.ts': 'e2fb6042149c242a71eb9d74026769c7dad4de01',
}

if __name__ == '__main__':
    root = Path(sys.argv[1]) / 'apps/desktop'
    for path, pin in PINS.items():
        data = (root / path).read_bytes()
        if sha1(b'blob %d\0' % len(data) + data).hexdigest() != pin:
            sys.exit('Snapshot mismatch: ' + path)
        print('matched', path)
    print('Static identity only. No Rust or provider execution.')
