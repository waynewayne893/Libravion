#!/bin/bash
# From a fresh checkout of this delivery, with a warmed npm/Cargo cache.
# No package upload, live probes, installation or system restart.
set -euo pipefail
[[ "$(uname -s)/$(uname -m)" == Darwin/arm64 ]] || { echo 'Native Apple Silicon required' >&2; exit 1; }
cd "$(git rev-parse --show-toplevel)"
export LIBRAVION_BUILD_SHA=029975c300ee8947fd37b690b870be8410c7c14c
git merge-base --is-ancestor "$LIBRAVION_BUILD_SHA" HEAD
git diff --exit-code "$LIBRAVION_BUILD_SHA" -- apps package.json package-lock.json
[[ -z "$(git status --porcelain --untracked-files=normal)" ]] || { echo 'Use a clean worktree' >&2; exit 1; }
unset CARGO_BUILD_TARGET RUSTFLAGS CARGO_ENCODED_RUSTFLAGS LIBRAVION_UPDATER_PUBKEY
export CARGO_NET_OFFLINE=true
sw_vers
node -v
npm -v
rustc -Vv
cargo -V
npm ci --offline --no-audit --no-fund
npm run typecheck
npm test
npm run build
cd apps/desktop/src-tauri
export CARGO_TARGET_DIR="$PWD/target"
cargo test --locked --offline -- f01_ f02_ f03_ f05_ tier1a_interlock
cargo test --locked --offline -- --quiet
export CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME/.cargo/registry/src=/cargo-registry"$'\x1f'"--remap-path-prefix=$HOME=/build-home"$'\x1f'"--remap-path-prefix=$PWD=/workspace"
cargo build --release --locked --offline
binary="$CARGO_TARGET_DIR/release/Libravion"
file "$binary" | grep 'Mach-O.*arm64'
shasum -a 256 "$binary"
python3 - "$binary" <<'PY'
import getpass, os, pathlib, subprocess, sys, tempfile
binary = pathlib.Path(sys.argv[1])
data = binary.read_bytes()
if os.environ['LIBRAVION_BUILD_SHA'].encode() not in data:
    sys.exit('Missing source SHA')
for token in (str(pathlib.Path.home()), getpass.getuser(), '/Users/'):
    if token.encode() in data:
        sys.exit('Local path or account found in release binary')
with tempfile.TemporaryDirectory(prefix='libravion-offline-') as tmp:
    root = pathlib.Path(tmp).resolve(strict=True)
    root.chmod(0o700)
    env = dict(os.environ, LIBRAVION_DATA_ROOT=str(root), LIBRAVION_GUI_NO_PROVIDER='1')
    with tempfile.TemporaryFile() as err:
        with subprocess.Popen([binary], env=env, stdout=subprocess.DEVNULL, stderr=err) as app:
            try:
                app.wait(timeout=5)
                sys.exit('App exited before the 5 s smoke check')
            except subprocess.TimeoutExpired:
                children = subprocess.run(['pgrep','-P',str(app.pid)],capture_output=True)
                if children.returncode != 1 or app.poll() is not None:
                    sys.exit('Check child processes and startup')
            finally:
                if app.poll() is None:
                    app.terminate()
                    try:
                        app.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        app.kill()
                        app.wait()
                        sys.exit('Smoke process did not terminate cleanly')
        if err.tell():
            sys.exit('Non-empty smoke stderr, investigate locally')
    if not (root / 'workspace-v1' / 'workspace.sqlite3').is_file():
        sys.exit('Isolated workspace not initialized')
print('5 s process smoke OK. Window, recovery across a real reboot, gates and package still require validation.')
PY
