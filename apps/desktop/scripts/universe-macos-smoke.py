"""Exercise the shipping UI and real IPC in a disposable installed-personal profile."""
import argparse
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


def check_ledger(conn, multi_agent):
    expected = [(1, 2, 1, "failed")]
    if multi_agent:
        expected.append((2, 1, 1, "draft"))
    actual = conn.execute("SELECT id,project,revision,state FROM workflows ORDER BY id").fetchall()
    if (actual != expected
            or conn.execute("SELECT count(*) FROM workflow_events").fetchone() != (int(multi_agent),)
            or conn.execute("SELECT flow,request FROM workflow_attempts").fetchall() != [(1, "synthetic")]
            or conn.execute("SELECT count(*) FROM workflow_previews").fetchone() != (0,)
            or conn.execute("PRAGMA foreign_key_check").fetchall()
            or conn.execute("PRAGMA integrity_check").fetchone() != ("ok",)):
        raise RuntimeError("Unexpected workflow mutation or database damage")
    if not multi_agent:
        return
    data = json.loads(conn.execute("SELECT snapshot FROM workflows WHERE id=2").fetchone()[0])
    event = conn.execute("SELECT flow,seq,revision,json_extract(event,'$.label') FROM workflow_events").fetchone()
    draft = data["definition"]
    policy = draft["policy"]
    if (event != (2, 1, 1, "保存草稿") or data["usedAgentTurns"] != 0
            or draft["goal"] != "核对合成说明" or draft["name"] != "星座协作"
            or policy["maxAgentTurns"] != 0 or policy["maxRetries"] != 0 or policy.get("delegation")
            or [n["kind"] for n in draft["nodes"]] != ["agent", "human", "agent", "approval"]
            or [n["id"] for n in draft["nodes"]] != ["step1", "step2", "step3", "step4"]
            # The approval covers producer, selected handoff and independent review.
            or [n["dependsOn"] for n in draft["nodes"]] != [[], ["step1"], ["step2"], ["step1", "step2", "step3"]]
            or any(n.get("agent") or n.get("fallback") or n.get("projectNotes") for n in draft["nodes"])
            or any(n["attempt"] or n.get("sessionId") or n.get("requestId") for n in data["nodes"])):
        raise RuntimeError("Template changed task ownership, permissions or dependencies")


def run(multi_agent=False):
    if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        raise RuntimeError("Requires macOS ARM64 and a built desktop dist")
    with tempfile.TemporaryDirectory(dir="/private/tmp", prefix="universe-") as temp:
        root = Path(temp)
        crate = base["prepare"](root)
        main = crate / "src/main.rs"
        code = base["replace_once"](main.read_text(), 'join("offline-data")', f'join("{profile}")')
        registry = '            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));'
        if multi_agent:
            # Report only test step names and elapsed milliseconds on timeout.
            marker = 'if let Some(result) = title.strip_prefix("S02RESULT-") {'
            code = base["replace_once"](code, marker, """if let Some(step) = title.strip_prefix("S02STEP-") {
                        if step.len() < 60 && step.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
                            println!("S02_STEP={step}");
                            let _ = std::io::Write::flush(&mut std::io::stdout());
                        }
                    }
                    """ + marker)
        main.write_text(base["replace_once"](code, registry, seed + registry))
        driver = Path(__file__).with_name("universe-macos-ui.js").read_text(encoding="utf-8")
        (crate / "src/stage02-macos-ui.js").write_text(
            f"const multiAgentSmoke = {json.dumps(multi_agent)};\n" + driver, encoding="utf-8")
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
            # Hidden WebKit windows can throttle timers. Use the same ceiling as Stage 02.
            print("Starting isolated WebKit round", number, flush=True)
            try:
                result = subprocess.run([exe], cwd=root, env=env, timeout=150, capture_output=True, text=True)
            except subprocess.TimeoutExpired as error:
                output = error.stdout or b""
                lines = (output.decode("utf-8", "replace") if isinstance(output, bytes) else output).splitlines()
                steps = [line for line in lines if line.startswith("S02_STEP=")]
                print("Last observed step", steps[-1] if steps else "unknown", flush=True)
                raise
            lines = result.stdout.splitlines()
            starts = [json.loads(s.split("=", 1)[1]) for s in lines if s.startswith("S02_STARTS=")]
            reports = [s for s in lines if s.startswith("S02_RESULT=")]
            print("exit", result.returncode, *reports, "providerStarts", starts, flush=True)
            if (result.returncode or len(reports) != 1 or not reports[0].startswith("S02_RESULT=OK-")
                    or len(starts) != 1 or len(starts[0]) < 7 or any(starts[0].values())):
                print(result.stderr[-1000:])
                raise RuntimeError("Native personal navigation was not confirmed")
            if not (root / profile / ".libravion-personal").is_file():
                raise RuntimeError("Personal profile marker missing")
            db = root / profile / "workspace-v1/workspace.sqlite3"
            with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
                check_ledger(conn, multi_agent)
            print("Isolated personal profile and workflow ledger verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--multi-agent", action="store_true", help="Save one unassigned zero-turn draft and verify again after restart")
    run(parser.parse_args().multi_agent)
