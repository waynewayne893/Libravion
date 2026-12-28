"""Compare pinned #55 blobs to a local read-only source snapshot."""
from hashlib import sha1
from pathlib import Path
import sys

PINS_318 = {
    'src-tauri/src/workflow/planner.rs': '121547f2a10581d19377ba2a20e4ceb978c50074',
    'src-tauri/src/workflow/dispatch.rs': '702dae5f9636d1291aa708fbaa0fdea875e2f04b',
    'src-tauri/src/workflow/tests.rs': 'f30f0f8fc286f59bbae69946dd91ae6e0d6a1e72',
    'src/workflow/contract.ts': '8ca24a14b922fada58c5b6b0296d09886cdea432',
    'src/workflow/templates.ts': 'e2fb6042149c242a71eb9d74026769c7dad4de01',
}

PINS_320 = {
    'src-tauri/src/workflow/dispatch.rs': 'cce2a25f1e16362111013646c7d71487025be653',
    'src-tauri/src/workflow/model.rs': 'df9c8d90157e17f905258ff73b53209fe7d30c28',
    'src-tauri/src/workflow/planner.rs': '1ef4b63b5b3f416aab2f8117801c83b7a18058ec',
    'src-tauri/src/workflow/routing.rs': 'cb83e8476c861be58ce61fa7dbfe88ee5479ec3d',
    'src-tauri/src/workflow/tests/governance.rs': '8bfd76240e6667e8f84bb819ec726d1e84e96c62',
    'src-tauri/src/workflow/validation.rs': '3b7384599aab832929960db7239ba37db908e912',
    'src/agentAccountModel.ts': '9b9ffa86cdd43f101c92a5b40a8b9f51cab8f46d',
    'src/workflow/contract.ts': 'e4145a10ea0b72ab17ff54fca48084e1e76f4ca5',
    'src/workflow/model.ts': '15a9b92436156ff6a2a6e842ef97026edcf0878e',
}

if __name__ == '__main__':
    if len(sys.argv) not in (2, 3) or sys.argv[2:] not in ([], ["318"], ["320"]):
        sys.exit("usage: verify_source.py SNAPSHOT_DIR [318|320]")
    root = Path(sys.argv[1]) / 'apps/desktop'
    pins = PINS_320 if sys.argv[2:] == ["320"] else PINS_318
    for path, pin in pins.items():
        data = (root / path).read_bytes()
        if sha1(b'blob %d\0' % len(data) + data).hexdigest() != pin:
            sys.exit('Snapshot mismatch: ' + path)
        print('matched', path)
    print('Static identity only. No Rust or provider execution.')
