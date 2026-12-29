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
                    INSERT INTO turns(session,native_id,prompt,reply,state,request_id,runtime_id)
                      VALUES (2,'local-turn','local question',
                      'local answer<system-reminder>private marker</system-reminder>',
                      'completed','offline-observation','offline-owner'),
                      (2,'partial-turn','unbound input','unbound result','completed','partial-request',NULL),
                      (2,'public-turn','research question','research result','completed','public-request','offline-owner');")?;
            }
            if round == 4 {
                let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("source");
                store.bind_project_folder(1, repo.to_str().unwrap()).expect("synthetic Git binding");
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
                        let safe = result.len() < 950 && result.bytes().all(|c|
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
    for name in ("build.rs", "Cargo.lock", "Cargo.toml", "tauri.conf.json", "tauri.macos.conf.json"):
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
    assert!(matches!(round, 1..=5));
    let narrow = matches!(round, 2 | 4);''')
    source = replace_once(source, ".setup(|app| {", """.setup(move |app| {
            app.set_activation_policy(tauri::ActivationPolicy::Prohibited);""")
    source = replace_once(source, "            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));",
                          SEED + "            let registry = std::sync::Arc::new(Mutex::new(Registry::discover()));")
    source = replace_once(source, ".inner_size(1280.0, 800.0)",
                          ".inner_size(if narrow { 800.0 } else { 1280.0 }, if narrow { 560.0 } else { 800.0 })")
    main.write_text(replace_once(source, ".maximized(true)", WINDOW.strip()))
    return target


def check_store(root, round_number):
    db = root / "offline-data/workspace-v1/workspace.sqlite3"
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
        row = conn.execute("""
          SELECT s.project, s.thread, l.archived, l.revision, t.request_id, t.native_id, t.state, t.prompt, t.reply, t.runtime_id
          FROM sessions s JOIN session_lifecycle l ON s.id=l.session JOIN turns t ON t.session=s.id
          WHERE s.name=? AND s.id=2 ORDER BY t.id""", ("Orchid" if round_number == 1 else "兰花手记",)).fetchall()
        scope = (1, "fixture-thread", int(round_number == 1), 2 if round_number == 1 else 4)
        expected = [
            (*scope, "offline-observation", "local-turn", "completed", "local question",
             "local answer<system-reminder>private marker</system-reminder>", "offline-owner"),
            (*scope, "partial-request", "partial-turn", "completed", "unbound input", "unbound result", None),
            (*scope, "public-request", "public-turn", "completed", "research question", "research result", "offline-owner"),
        ]
        if row != expected or conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise RuntimeError("Unexpected ledger after native UI run")
        if conn.execute("PRAGMA user_version").fetchone() != (14,):
            raise RuntimeError("Workspace schema not migrated")
        if round_number > 1:
            revisions = conn.execute("""
                SELECT count(*), count(distinct entry_id), max(version),
                       sum(category='summary'), sum(deleted), count(distinct project_id)
                FROM project_context_revisions WHERE project_id=1""").fetchone()
            expected_revisions = (5, 4, 2, 1, 0, 1) if round_number >= 4 else (4, 3, 2, 1, 0, 1)
            if revisions != expected_revisions:
                raise RuntimeError("Unexpected context history after native UI run")
            records = [(body, json.loads(origin)) for body, origin in conn.execute(
                "SELECT body, origin FROM project_context_revisions WHERE project_id=1")]
            sources = [(body, origin["source"]) for body, origin in records if origin["kind"] == "excerpt"]
            if sources != [("research question", {"agentId": "codex", "sessionId": "2",
                                                    "revision": 4, "turn": 3, "side": "human"})]:
                raise RuntimeError("Unexpected source or session identity in saved excerpt")
            summaries = [body for body, origin in records if origin["kind"] == "summary"]
            if (len(summaries) != 1 or "research question" not in summaries[0] or
                    any(term in body for body, _ in records
                        for term in ("private marker", "unbound input", "local question"))):
                raise RuntimeError("Ineligible message entered project context")
        if round_number >= 4:
            excerpts = conn.execute("""
                SELECT version, body FROM project_context_revisions
                WHERE project_id=1 AND category='reference'""").fetchall()
            if (len(excerpts) != 1 or excerpts[0][0] != 1 or not excerpts[0][1].startswith("工作树摘录 · ")
                    or "private marker" in excerpts[0][1]):
                raise RuntimeError("Expected one explicitly saved source excerpt")
            bindings = conn.execute("SELECT project_id, repository, read_only_enabled FROM project_github_mcp").fetchall()
            if bindings != [(1, "cedar-lab/field-notes", 0)]:
                raise RuntimeError("Local binding changed project or granted remote access")
            projects = conn.execute("SELECT project, archived, revision FROM project_sidebar_v1").fetchall()
            if projects != [(1, 1, 1) if round_number == 4 else (1, 0, 2)]:
                raise RuntimeError("Project archive or restore did not persist across launches")
            verdicts = conn.execute("""
                SELECT r.project, r.revision, r.verdict, r.binding = f.bound_at_ms
                FROM project_git_review_v1 r LEFT JOIN project_folders f ON f.project_id=r.project""").fetchall()
            if verdicts != [(1, 1, "accepted", 1)]:
                raise RuntimeError("Git review missing, duplicated or bound to another workspace")
            flows = conn.execute("SELECT id, project, state, snapshot FROM workflows").fetchall()
            if len(flows) != 1 or flows[0][1:3] != (1, "done"):
                raise RuntimeError("Manual workflow is missing, duplicated or associated with another project")
            snapshot = json.loads(flows[0][3])
            nodes = [(node["id"], node["result"], node["evidence"]) for node in snapshot["nodes"]]
            if nodes != [("prepare", "Cedar report", ["worktree:synthetic"]), ("review", "Verified offline", [])]:
                raise RuntimeError("Manual delivery or approval did not survive")
            history = conn.execute("SELECT event FROM workflow_events WHERE flow=? ORDER BY seq", (flows[0][0],))
            events = (json.loads(row[0]) for row in history)
            outcomes = [(event["nodeId"], event["state"], event["result"]) for event in events if event["result"]]
            if outcomes != [("prepare", "done", "Cedar report"), ("review", "failed", "Check supporting material"),
                            ("review", "done", "Verified offline")]:
                raise RuntimeError("Approval retry lost or duplicated a delivery, rejection or acceptance")
            if snapshot["usedAgentTurns"] or conn.execute("SELECT 1 FROM workflow_attempts LIMIT 1").fetchone():
                raise RuntimeError("Manual workflow recorded a provider attempt")
        if conn.execute("PRAGMA foreign_key_check").fetchall():
            raise RuntimeError("Broken identity link")
        if round_number > 1 and conn.execute("SELECT project, session FROM selection").fetchall() != [(1, 2)]:
            raise RuntimeError("Restored selection not durable")
    conn.close()


def seed_source(root):
    repo = root / "source"
    repo.mkdir(mode=0o700)
    env = {"PATH": "/usr/bin:/bin", "HOME": str(root / "home"), "GIT_CONFIG_GLOBAL": "/dev/null",
           "GIT_CONFIG_NOSYSTEM": "1", "GIT_ATTR_NOSYSTEM": "1", "GIT_ALLOW_PROTOCOL": "",
           "GIT_TERMINAL_PROMPT": "0", "GIT_NO_LAZY_FETCH": "1", "GIT_OPTIONAL_LOCKS": "0"}

    def git(*args):
        subprocess.run(["/Library/Developer/CommandLineTools/usr/bin/git",
                        "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
                        "-c", "protocol.allow=never", "-c", "credential.helper=", *args],
                       env=env, cwd=repo, check=True, stdin=subprocess.DEVNULL, capture_output=True, timeout=10)

    git("init", "--initial-branch=main", "--template=")
    (repo / "sample.ts").write_text('const selectedProject = "original"\n')
    (repo / "other.rs").write_text("// first line\n// 本地检索\n// following line\n", encoding="utf-8")
    (repo / "guarded.ts").write_text("// 本地检索 private marker\n// password: synthetic\n", encoding="utf-8")
    git("add", "--", "sample.ts", "other.rs", "guarded.ts")
    git("-c", "user.name=Fixture", "-c", "user.email=offline@example.invalid",
        "commit", "--no-gpg-sign", "-m", "Local fixture")
    (repo / "sample.ts").write_text('const selectedProject = "Cedar"\n')


def source_snapshot(root):
    repo = root / "source"
    return {name: (repo / name).read_bytes()
            for name in ("sample.ts", "other.rs", "guarded.ts", ".git/index", ".git/HEAD", ".git/refs/heads/main")}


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
        seed_source(root)
        before = source_snapshot(root)
        for number in (1, 2, 3, 4, 5):
            run_env = {"PATH": "/usr/bin:/bin", "HOME": str(root / "home"), "TMPDIR": str(root / "temp"),
                       "LIBRAVION_DATA_ROOT": str(root / "offline-data"), "LIBRAVION_GUI_NO_PROVIDER": "1",
                       "LANG": "en_US.UTF-8", "S02_ROUND": str(number)}
            result = subprocess.run([build / "debug/Stage02OfflineSmoke"], cwd=root, env=run_env,
                                    timeout=150, text=True, capture_output=True)
            lines = result.stdout.splitlines()
            reports = [line for line in lines if line.startswith("S02_RESULT=")]
            starts = [json.loads(line.split("=", 1)[1]) for line in lines if line.startswith("S02_STARTS=")]
            print("round", number, "exit", result.returncode, *reports, "providerStarts", starts, flush=True)
            if (result.returncode or not reports or not reports[0].startswith("S02_RESULT=OK-") or
                    len(starts) != 1 or any(starts[0].values())):
                raise RuntimeError("Native test process did not confirm a clean offline result")
            check_store(root, number)
            if source_snapshot(root) != before:
                raise RuntimeError("Local search or review changed Git state")
            print("ledger, selection and integrity checks passed", flush=True)


if __name__ == "__main__":
    run()
