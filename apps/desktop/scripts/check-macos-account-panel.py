"""Verify settings, entry points and popup geometry with a new test profile on Apple Silicon.

Requires the pinned, preinstalled dependency and a built frontend. Uses a
hidden copy with no opt-in. Abort on every attempted agent/auth launch.
"""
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

smoke = runpy.run_path(str(Path(__file__).with_name("stage02-macos-smoke.py")))
replace = smoke["replace_once"]

def hide_preferences(crate):
    # Keep the real settings webview, its origin, IPC policy and callbacks.
    # Suppress focus/show operations only in this disposable test build.
    (crate / "src/macos-preferences-ui.js").write_text(
        Path(__file__).with_name("macos-preferences-ui.js").read_text())
    prefs = crate / "src/mac_settings.rs"
    source = prefs.read_text()
    begin = source.index("        w.unminimize()?")
    end = source.index("\n    }", begin)
    source = source[:begin] + '        return w.eval("window.__verifyReuse()");' + source[end:]
    source = replace(source, ".center()", r'''.center()
        .visible(false)
        .focused(false)
        .incognito(true)
        .initialization_script(include_str!("macos-preferences-ui.js"))
        .on_document_title_changed(|window, title| {
            if let Some(result) = title.strip_prefix("S02PREF-") {
                if result.len() <= 40 && result.bytes().all(|b| b.is_ascii_alphanumeric()) {
                    println!("S02_STEP=prefs{result}");
                    window.app_handle().get_webview_window("main").unwrap()
                        .eval(format!("window.__prefCheck='{result}'")).unwrap();
                }
            }
        })''')
    source = replace(source, ".inner_size(704., 536.)",
                     '''.inner_size(if std::env::var("LAYOUT_WIDTH").as_deref() == Ok("800") {516.} else {704.},
                                 if std::env::var("LAYOUT_WIDTH").as_deref() == Ok("800") {438.} else {536.})''')
    start = source.index("        main.unminimize()")
    end = source.index("\n    }", start)
    prefs.write_text(source[:start] + '        assert!(!main.is_visible().unwrap());' + source[end:])


if __name__ == "__main__":
    if not __debug__ or (platform.system(), platform.machine()) != ("Darwin", "arm64"):
        raise RuntimeError("Use Python with assertions on macOS arm64")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--acp-exit", action="store_true",
                        help="Exercise recovery with local shell peers in the disposable test copy")
    parser.add_argument("--onboarding", action="store_true",
                        help="Check the account and official installation guide without opening a browser")
    args = parser.parse_args()
    if args.acp_exit and args.onboarding:
        parser.error("Choose one fixture at a time")
    exit_cases = args.acp_exit
    script = ("macos-acp-exit-ui.js" if exit_cases else
              "macos-native-onboarding-ui.js" if args.onboarding else "macos-settings-ui.js")
    run_js = Path(__file__).with_name(script).read_text()
    with tempfile.TemporaryDirectory(prefix="mac-initial-", dir="/private/tmp") as temp:
        root = Path(temp).resolve()
        (root / "tmp").mkdir(mode=0o700)
        crate = smoke["prepare"](root)
        hide_preferences(crate)
        entry = crate / "src/main.rs"
        source = entry.read_text()
        begin = source.index("    assert!(provider_stats::no_provider_mode());")
        end = source.index("    assert!(matches!(round, 1..=5));", begin)
        preflight = r'''    let round = 2u32;
    let width: u32 = std::env::var("LAYOUT_WIDTH").unwrap().parse().unwrap();
    assert!(matches!(width, 800 | 1024 | 1152 | 1280));
    let home = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join(format!("home-{width}"));
    assert_eq!(std::env::home_dir().unwrap(), home);
    assert!(std::env::var_os("LIBRAVION_DATA_ROOT").is_none());
    assert!(!native::personal_mac_b1_chat_enabled());
'''
        source = source[:begin] + preflight + source[end:]
        source = replace(source, "    let auth_host = agent_auth::Host::default();", r'''    assert_eq!(
        mac_desktop::root().unwrap(), home.join("Library/Application Support/com.libravion.desktop.personal"));
    assert!(!mac_desktop::next_launch());
    assert!(!native::personal_mac_b1_chat_enabled());
    if width == 800 {
        use std::os::unix::fs::OpenOptionsExt;
        // A Build 440-shaped record, exclusively inside the asserted fresh profile.
        let root = mac_desktop::root().unwrap().join("workspace-v1/native-preview");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600)
            .open(root.join(".mac-acp-active-antigravity")).unwrap().sync_all().unwrap();
    }
    let auth_host = agent_auth::Host::default();''')
        source = replace(source, ".inner_size(if narrow { 800.0 } else { 1280.0 }, "
                         "if narrow { 560.0 } else { 800.0 })",
                         ".inner_size(width as f64, if width == 800 { 560.0 } else { 720.0 })")
        if exit_cases:
            # At 1024 inject a failed signal in the disposable crate only.
            # Otherwise the verified group kill can clear the real helper
            # before the first frame. 1152 exercises that normal fast path.
            darwin = crate / "src/native/darwin_session.rs"
            signal = "let rc = unsafe { kill(-pinned.pgid, SIGKILL) };"
            darwin.write_text(replace(darwin.read_text(), signal, r"""
    if include_zombie && std::env::var("LAYOUT_WIDTH").as_deref() == Ok("1024") {
        println!("S02_STEP=signalDenied");
        return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied).into());
    }
    """ + signal))
            # Leave production registration, window ACLs, auth aborts and the
            # status/disconnect handlers intact. Only the disposable crate
            # receives a local peer, before the WebView exists.
            owner = crate / "src/native_preview/mac_personal_lifecycle.rs"
            peer = Path(__file__).with_name("macos-acp-exit-fixture.rs").read_text()
            owner.write_text(owner.read_text() + "\n" + peer)
            registration = 'app.manage(native_preview::Host::new(base.join("native-preview")).with_auth_host(auth_for_preview));'
            source = replace(source, registration, registration +
                             '\n            app.state::<native_preview::Host>()'
                             '.seed_synthetic_acp_exit_check(width, mac_desktop::root().unwrap());')
        # Hidden WebKit windows can coalesce timers aggressively. Report
        # progress to the native event loop, including the last safe step on
        # timeout. Only the final result and zero-start receipt can pass.
        finish = 'if let Some(result) = title.strip_prefix("S02RESULT-") {'
        source = replace(source, finish, r'''if let Some(step) = title.strip_prefix("S02STEP-") {
                        if step.len() <= 40 && step.bytes().all(|b| b.is_ascii_alphanumeric()) {
                            println!("S02_STEP={step}");
                        }
                    }
                    ''' + finish)
        # Distinguish stalled WebKit timers from a refused shutdown without
        # printing arbitrary native errors or bypassing the quit interlocks.
        for name, predicate in (("Inspection", "!inspections.begin_close()"),
                                ("Terminal", "!terminal.begin_close(&core)"),
                                ("Dsh", "!close_dsh()"), ("Preview", "!close_preview()"),
                                ("Registry", "!close_registry()"), ("Auth", "!auth_host.close()")):
            guard = "if " + predicate + " {"
            source = replace(source, guard, guard + f' println!("S02_STEP=closeBusy{name}");')
        entry.write_text(replace(source, "safe && zero && provider_stats::no_provider_mode()",
                                 "safe && zero && !native::personal_mac_b1_chat_enabled()"))
        stats = crate / "src/provider_stats.rs"
        source = stats.read_text()
        for name in ("note_codex_start()", "note_auth_flow_start()", "note_agy_usage_start()",
                     "note_preview_start(agent: &str)"):
            header = "pub fn " + name + " {"
            source = replace(source, header, header + "\n    std::process::abort();")
        stats.write_text(source)
        # Even an accidental future test click cannot start a browser or an
        # interactive platform dialog.
        for module, name in (("local_resources", "pub(crate) async fn reveal_local_resource("),
                             ("google_identity", "pub fn google_identity_start("),
                             ("google_identity_mac", "pub(super) fn save_identity("),
                             ("google_identity_mac", "pub(super) fn load_identity("),
                             ("google_identity_mac", "pub(super) fn clear_profile("),
                             ("mac_desktop", "pub(crate) fn request_chat(")):
            path = crate / f"src/{module}.rs"
            code = path.read_text()
            start = code.index("{", code.index(name)) + 1
            path.write_text(code[:start] + "\n    std::process::abort();" + code[start:])
        driver = crate / "src/stage02-macos-ui.js"
        js = driver.read_text()
        helpers = js[:js.index("  async function run() {")]
        helpers = replace(helpers, "for (let n = 0; n < 80; n++) {",
                          "for (const deadline = Date.now() + 20000; Date.now() < deadline;) {")
        helpers = helpers.replace("step = name", "step = name; document.title = 'S02STEP-' + name")
        driver.write_text(helpers + run_js + js[js.index("  window.addEventListener('DOMContentLoaded'"):])
        build = Path(os.environ.get("CARGO_TARGET_DIR", root / "target")).resolve()
        env = {key: os.environ[key] for key in ("PATH", "CARGO_HOME", "RUSTUP_HOME", "HOME", "CARGO_BUILD_JOBS",
                                               "CARGO_INCREMENTAL", "CARGO_PROFILE_DEV_DEBUG") if key in os.environ}
        subprocess.run(["cargo", "build", "--locked", "--offline", "--bin", "Stage02OfflineSmoke",
                        "--target-dir", str(build)], env=env, cwd=crate, check=True)
        binary = root / "Contents/MacOS/Libravion"
        binary.parent.mkdir(parents=True)
        shutil.copyfile(build / "debug/Stage02OfflineSmoke", binary)
        binary.chmod(0o700)
        for width in ((1024, 1152, 1280) if exit_cases else (800, 1024, 1280)):
            # Each width must start empty. Chat restoration has its own
            # three-launch test in stage02-macos-smoke.py.
            home = root / f"home-{width}"
            for folder in (home, home / "Library", home / "Library/Application Support"):
                folder.mkdir(mode=0o700)
            skill = home / ".agents/skills/libravion-fixture"
            skill.mkdir(parents=True, mode=0o700)
            (skill / "SKILL.md").write_text("private marker")
            mcp = home / ".cursor"
            mcp.mkdir(mode=0o700)
            (mcp / "mcp.json").write_text('{"fixture":"private marker"}')
            run_env = {"PATH": "/usr/bin:/bin", "HOME": str(home), "TMPDIR": str(root / "tmp"),
                       "LANG": "en_US.UTF-8", "LAYOUT_WIDTH": str(width),
                       "LIBRAVION_NATIVE_PREVIEW_AUTOSTART": "0"}
            if width == 1024:
                run_env["LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1"] = "0"
            try:
                result = subprocess.run([binary], cwd=root, env=run_env, timeout=170, text=True, capture_output=True)
            except subprocess.TimeoutExpired as error:
                steps = [line for line in (error.stdout or b"").splitlines()
                         if line.startswith((b"S02_STEP=", b"S02_RESULT="))]
                raise RuntimeError(f"Window {width} timed out at {steps[-4:]}") from None
            reports = [line for line in result.stdout.splitlines() if line.startswith("S02_RESULT=")]
            starts = [json.loads(line.split("=", 1)[1]) for line in result.stdout.splitlines()
                      if line.startswith("S02_STARTS=")]
            if exit_cases:
                assert result.stdout.splitlines().count("S02_STEP=signalDenied") == int(width == 1024)
            if result.returncode:
                print([line for line in result.stdout.splitlines() if line.startswith("S02_STEP=")][-8:])
            print("width", width, "exit", result.returncode, *reports, "providerStarts", starts, flush=True)
            assert result.returncode == 0 and len(reports) == 1 and reports[0].startswith(f"S02_RESULT=OK-{width}-")
            assert len(starts) == 1 and len(starts[0]) == 7 and not any(starts[0].values())
            profile = home / "Library/Application Support/com.libravion.desktop.personal"
            assert (profile / ".libravion-personal").is_file() and not (profile / ".codex-b1-opt-in").exists()
            assert not (profile / "providers").exists()
            acp = profile / "workspace-v1/native-preview"
            assert not (profile / ".mac-personal-acp-opt-in.json").exists()
            marker = acp / ".mac-acp-active-antigravity"
            witness = acp / ".mac-acp-reboot-antigravity"
            if width == 800:
                assert marker.read_bytes() == b"" and 32 < witness.stat().st_size <= 2048
                assert not list(acp.glob(".mac-acp-retired-*"))
                print("ACP legacy record preserved, explicit witness only, still blocked until reboot")
            else:
                assert not marker.exists() and not witness.exists()
            db = profile / "workspace-v1/workspace.sqlite3"
            with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as conn:
                assert conn.execute("PRAGMA quick_check").fetchall() == [("ok",)]
                expected = [] if exit_cases or args.onboarding else [(f"中文工作台 {width}",)]
                assert conn.execute("SELECT name FROM projects").fetchall() == expected
                assert conn.execute("SELECT count(*) FROM turns").fetchone() == (0,)
                assert conn.execute("SELECT count(*) FROM google_desktop_client").fetchone() == (0,)
            conn.close()
            print(f"isolated profile, {len(expected)} local projects, zero messages, no consent or provider directory")
