"""Run the built frontend in an instrumented, hidden macOS Tauri test process.

Prerequisites: npm run build, a provisioned locked Cargo cache and macOS arm64.
No changes to the shipping entry point, IPC permissions or frontend bundle.
"""
import json
import os
from pathlib import Path
import platform
import shutil
import sqlite3
import subprocess
import tempfile

DESKTOP = Path(__file__).resolve().parents[1]
HOST = DESKTOP / "src-tauri"
DRIVER = Path(__file__).with_name("stage02-macos-ui.js")

# Only the test copy is instrumented. These replacements have to match once.
SEED = r'''
            let mut store = store;
            if round == 1 {
                assert_eq!(store.snapshot().expect("synthetic workspace")["sessionDirectory"], json!([]));
                store.edit(Edit::Project { name: "Cedar".into() }).expect("seed fixture");
                store.edit(Edit::Project { name: "Birch".into() }).expect("seed fixture");
                store.edit(Edit::Session { name: "Second".into(), project: Some(2) }).expect("seed fixture");
                store.edit(Edit::Session { name: "Orchid".into(), project: None }).expect("seed fixture");
                store.0.execute_batch("
                    UPDATE sessions SET thread='fixture-thread' WHERE id=2;
                    INSERT INTO turns(session,native_id,prompt,reply,state,request_id)
                      VALUES (2,'local-turn','local question',
                      'local answer<system-reminder>private marker</system-reminder>',
                      'completed','offline-observation');")?;
            }
'''

WINDOW = r'''
                .maximized(false)
                .visible(false)
                .focused(false)
                .incognito(true)
                .initialization_script(format!("const stage02Round = {};\n{}", round,
                    include_str!("stage02-macos-ui.js")))
                .on_document_title_changed(|window, title| {
                    if let Some(result) = title.strip_prefix("S02RESULT-") {
                        let counts = provider_stats::start_counts();
                        let zero = counts.as_object().is_some_and(|values|
                            values.len() >= 7 && values.values().all(|v| v.as_u64() == Some(0)));
                        let safe = result.len() < 400 && result.bytes().all(|c|
                            c.is_ascii_alphanumeric() || c == b',' || c == b'-');
                        if safe { println!("S02_RESULT={result}"); }
                        println!("S02_STARTS={counts}");
                        window.app_handle().exit(if safe && zero && provider_stats::no_provider_mode()
                            && result.starts_with("OK-") { 0 } else { 1 });
                    }
                })
'''


def replace_once(source, token, replacement):
    if source.count(token) != 1:
        raise RuntimeError("Smoke template no longer matches host")
    return source.replace(token, replacement)


def prepare(root):
    target = root / "src-tauri"
    target.mkdir()
    for name in ("src", "icons"):
        shutil.copytree(HOST / name, target / name)
    for name in ("build.rs", "Cargo.lock", "Cargo.toml", "tauri.conf.json"):
        shutil.copyfile(HOST / name, target / name)
    shutil.copytree(DESKTOP / "dist", root / "dist")
    shutil.copytree(DESKTOP / "src/contracts", root / "src/contracts")
    shutil.copyfile(DRIVER, target / "src" / DRIVER.name)
    manifest = target / "Cargo.toml"
    manifest.write_text(replace_once(manifest.read_text(), 'name = "Libravion"', 'name = "Stage02OfflineSmoke"'))
    main = target / "src/main.rs"
    source = replace_once(main.read_text(), "fn main() {", r'''fn main() {
    assert!(provider_stats::no_provider_mode());
    let sandbox = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("offline-data");
    assert_eq!(std::env::var_os("LIBRAVION_DATA_ROOT").unwrap(), sandbox.as_os_str());
    assert!(sandbox.parent().unwrap().is_dir());
    let round: u32 = std::env::var("S02_ROUND").unwrap().parse().unwrap();
    assert!(matches!(round, 1..=3));''')
    source = replace_once(source, ".setup(|app| {", """.setup(move |app| {
            app.set_activation_policy(tauri::ActivationPolicy::Prohibited);""")
    source = replace_once(source, "            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));",
                          SEED + "            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));")
    source = replace_once(source, ".inner_size(1280.0, 800.0)",
                          ".inner_size(if round == 2 { 800.0 } else { 1280.0 }, if round == 2 { 560.0 } else { 800.0 })")
    main.write_text(replace_once(source, ".maximized(true)", WINDOW.strip()))
    return target


def check_store(root, round_number):
    db = root / "offline-data/workspace-v1/workspace.sqlite3"
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
        row = conn.execute("""
          SELECT s.project, s.thread, l.archived, l.revision, t.request_id, t.native_id, t.state, t.prompt, t.reply
          FROM sessions s JOIN session_lifecycle l ON s.id=l.session JOIN turns t ON t.session=s.id
          WHERE s.name='Orchid' AND s.id=2""").fetchall()
        expected = (1, "fixture-thread", int(round_number == 1), 2 if round_number == 1 else 3,
                    "offline-observation", "local-turn", "completed", "local question",
                    "local answer<system-reminder>private marker</system-reminder>")
        if row != [expected] or conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("Unexpected ledger after native UI run")
        if conn.execute("PRAGMA foreign_key_check").fetchall():
            raise RuntimeError("Broken identity link")
        if round_number > 1 and conn.execute("SELECT project, session FROM selection").fetchall() != [(1, 2)]:
            raise RuntimeError("Restored selection not durable")
    conn.close()


def run():
    if (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        raise RuntimeError("Requires an Apple Silicon macOS test host")
    if not (DESKTOP / "dist/index.html").is_file():
        raise RuntimeError("Run npm run build first")
    with tempfile.TemporaryDirectory(prefix="s02-offline-") as temp:
        root = Path(temp).resolve()
        crate = prepare(root)
        build = Path(os.environ.get("CARGO_TARGET_DIR", root / "target")).resolve()
        env = {key: os.environ[key] for key in ("PATH", "CARGO_HOME", "RUSTUP_HOME", "HOME", "CARGO_BUILD_JOBS",
                                               "CARGO_INCREMENTAL", "CARGO_PROFILE_DEV_DEBUG") if key in os.environ}
        subprocess.run(["cargo", "build", "--locked", "--offline", "--bin", "Stage02OfflineSmoke",
                        "--target-dir", str(build)], env=env, cwd=crate, check=True)
        for name in ("home", "temp"):
            (root / name).mkdir(mode=0o700)
        for number in (1, 2, 3):
            run_env = {"PATH": "/usr/bin:/bin", "HOME": str(root / "home"), "TMPDIR": str(root / "temp"),
                       "LIBRAVION_DATA_ROOT": str(root / "offline-data"), "LIBRAVION_GUI_NO_PROVIDER": "1",
                       "LANG": "en_US.UTF-8", "S02_ROUND": str(number)}
            result = subprocess.run([build / "debug/Stage02OfflineSmoke"], cwd=root, env=run_env,
                                    timeout=75, text=True, capture_output=True)
            lines = result.stdout.splitlines()
            reports = [line for line in lines if line.startswith("S02_RESULT=")]
            starts = [json.loads(line.split("=", 1)[1]) for line in lines if line.startswith("S02_STARTS=")]
            print("round", number, "exit", result.returncode, *reports, "providerStarts", starts, flush=True)
            if (result.returncode or not reports or not reports[0].startswith("S02_RESULT=OK-") or
                    len(starts) != 1 or any(starts[0].values())):
                raise RuntimeError("Native test process did not confirm a clean offline result")
            check_store(root, number)
            print("ledger, selection and integrity checks passed", flush=True)


if __name__ == "__main__":
    run()
