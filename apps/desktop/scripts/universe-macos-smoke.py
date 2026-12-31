"""Exercise the shipping UI and real IPC in a disposable installed-personal profile."""
import json
import os
from pathlib import Path
import platform
import runpy
import shutil
import sqlite3
import subprocess
import tempfile

base = runpy.run_path(str(Path(__file__).with_name("stage02-macos-smoke.py")))
profile = "com.libravion.desktop.personal"
seed = r'''
            assert!(!mac_desktop::image_preview());
            if round == 1 {
                store.0.execute_batch(r#"
              INSERT INTO project_context_revisions VALUES
                (2,'11111111111111111111111111111111',1,'decision','Birch context','{"kind":"manual"}',10,0);
              INSERT INTO workflows VALUES(1,2,1,'Review',1,'failed','{"definition":{"name":"Review","goal":"Review","nodes":[{"id":"review","title":"Check","kind":"agent","agent":"codex","dependsOn":[],"goal":"Check","context":"","acceptance":"Record","priority":3,"links":[]}],"policy":{"parallel":1,"maxAgentTurns":1,"maxRetries":1,"ttlMinutes":5,"maxDepth":1}},"nodes":[{"id":"review","state":"failed","detail":"Synthetic failure","attempt":1,"result":"","evidence":[],"sessionId":"1","requestId":"synthetic"}],"usedAgentTurns":1,"expiresAt":4102444800000,"stopRequested":false}');
              INSERT INTO workflow_attempts VALUES(1,2,'review',1,'codex','1','synthetic',hex(zeroblob(32)),hex(zeroblob(32)),0,NULL,1,'failed');
                "#)?;
            } else {
                // Simulate a source session that has moved out of the project.
                store.0.execute("UPDATE sessions SET project=NULL WHERE id=1 AND project=2", [])?;
            }
'''


def run():
    if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        raise RuntimeError("Requires macOS ARM64 and a built desktop dist")
    with tempfile.TemporaryDirectory(dir="/private/tmp", prefix="universe-") as temp:
        root = Path(temp)
        crate = base["prepare"](root)
        main = crate / "src/main.rs"
        code = base["replace_once"](main.read_text(), 'join("offline-data")', f'join("{profile}")')
        registry = '            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));'
        main.write_text(base["replace_once"](code, registry, seed + registry))
        shutil.copyfile(Path(__file__).with_name("universe-macos-ui.js"), crate / "src/stage02-macos-ui.js")
        build = Path(os.environ.get("CARGO_TARGET_DIR", root / "target")).resolve()
        subprocess.run(["cargo", "build", "--locked", "--offline", "--release", "--bin",
                        "Stage02OfflineSmoke", "--target-dir", str(build)], cwd=crate, check=True)
        exe = root / "Libravion.app/Contents/MacOS/Libravion"
        exe.parent.mkdir(parents=True)
        shutil.copy2(build / "release/Stage02OfflineSmoke", exe)
        for name in ("home", "temp"):
            (root / name).mkdir(mode=0o700)
        env = {"PATH": "/usr/bin:/bin", "HOME": str(root / "home"), "TMPDIR": str(root / "temp"),
               "LIBRAVION_DATA_ROOT": str(root / profile), "LIBRAVION_GUI_NO_PROVIDER": "1",
               "LANG": "en_US.UTF-8", "S02_ROUND": "1"}
        for number in (1, 2):
            env["S02_ROUND"] = str(number)
            result = subprocess.run([exe], cwd=root, env=env, timeout=100, capture_output=True, text=True)
            lines = result.stdout.splitlines()
            starts = [json.loads(s.split("=", 1)[1]) for s in lines if s.startswith("S02_STARTS=")]
            reports = [s for s in lines if s.startswith("S02_RESULT=")]
            print("exit", result.returncode, *reports, "providerStarts", starts, flush=True)
            if result.returncode or not reports or not reports[0].startswith("S02_RESULT=OK-") or len(starts) != 1 or any(starts[0].values()):
                print(result.stderr[-1000:])
                raise RuntimeError("Native personal navigation was not confirmed")
            if not (root / profile / ".libravion-personal").is_file():
                raise RuntimeError("Personal profile marker missing")
            db = root / profile / "workspace-v1/workspace.sqlite3"
            with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
                if (conn.execute("SELECT id,project,revision,state FROM workflows").fetchall() != [(1, 2, 1, "failed")]
                        or conn.execute("SELECT count(*) FROM workflow_events").fetchone() != (0,)
                        or conn.execute("SELECT count(*) FROM workflow_attempts").fetchone() != (1,)
                        or conn.execute("PRAGMA integrity_check").fetchone() != ("ok",)):
                    raise RuntimeError("Unexpected workflow mutation or database damage")
            print("Isolated personal profile and workflow ledger verified")


if __name__ == "__main__":
    run()
