from pathlib import Path
import os, fcntl, tempfile
s=Path('apps/desktop/src-tauri/src/tier1a_ipc.rs').read_text().split('pub(super) fn check_update_interlock(')[1].split('\n    }')[0]
with tempfile.TemporaryDirectory() as root:
    p=Path(root)
    a,b=[os.open(root,os.O_RDONLY) for _ in range(2)]
    fcntl.flock(a,fcntl.LOCK_EX|fcntl.LOCK_NB)
    try: fcntl.flock(b,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError: print('fixture: no DB, competing directory lock blocked')
    else: raise AssertionError
    for fd in (a,b): os.close(fd)
    for suffix in ('-wal','-journal','-shm'):
        x=p/('lease.sqlite3'+suffix)
        x.symlink_to('missing')
        assert not x.exists() and x.is_symlink()
    print('fixture: 3 dangling sidecars invisible to exists()')
checks={'lock before absent DB return':s.index('open_domain_lock')<s.index('if !db_exists'),
        'sidecars examined without following links':'join(sidecar).exists()' not in s and ('symlink_metadata' in s or '&[sidecar]' in s),
        'read only':'SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW' in s}
print('source checks',checks)
assert all(checks.values())
