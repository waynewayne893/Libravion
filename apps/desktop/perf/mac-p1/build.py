"""Only export frozen commits into new private scratch directories. Never edit a worktree."""
import json
import os
from pathlib import Path
import plistlib
import runpy
import shutil
import subprocess as sp
import sys

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
BASES = {"before": "eec682757e2f03bd8db85f23a1c63a4a7988f270",
         "after": "482333f8ef6c65a7d2d09fa65ab927db5058e2f0"}
ID = "org.libravion.lab.p686."


def workspace(path, prefix):
    lab = Path(path).resolve()
    assert lab.parent == Path("/private/tmp") and lab.name.startswith(prefix)
    assert lab.is_dir() and lab.stat().st_uid == os.getuid() and lab.stat().st_mode & 0o077 == 0
    return lab


def edit(path, pairs):
    text = path.read_text()
    for old, new in pairs:
        assert text.count(old) == 1, old
        text = text.replace(old, new)
    path.write_text(text)


def build(version, tag, lab, sha, identifier=ID):
    assert sha and len(sha) == 40
    root = lab / (version + "-" + tag)
    root.mkdir()
    with sp.Popen(["git", "archive", sha], cwd=REPO, stdout=sp.PIPE) as p:
        sp.run(["tar", "-xf", "-", "-C", root], stdin=p.stdout, check=True)
        assert p.wait() == 0
    app = root / "apps/desktop"
    src = app / "src-tauri/src"
    # Use the already locked Objective-C binding for per-WebView process IDs.
    edit(src.parent / "Cargo.toml", [('objc2-app-kit = ', 'objc2 = "=0.6.5"\nobjc2-app-kit = ')])
    edge = ' "grep-searcher",\n "httparse",\n "libc",\n "objc2-app-kit",'
    edit(src.parent / "Cargo.lock", [(edge, edge.replace(' "objc2-app-kit",', ' "objc2",\n "objc2-app-kit",'))])
    shutil.copyfile(HERE / "probe.rs", src / "ab_probe.rs")
    edit(src / "main.rs", [
        ("fn main() {", "mod ab_probe;\nfn main() {\n    if !ab_probe::isolated() { return; }"),
        ("            provider_driver::provider_request,", "            ab_probe::ab_mark, ab_probe::ab_stream,\n            provider_driver::provider_request,"),
        ("            mac_desktop::install_menu(app)?;", "            mac_desktop::install_menu(app)?;\n            app.set_activation_policy(tauri::ActivationPolicy::Prohibited);"),
        ("            window_builder\n                .data_directory(data_dir)",
         """            let driver = std::fs::read_to_string(home.join("../Resources/Scenario.js"))?;
            let measured = window_builder
                .visible(false).focused(false)
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
                .initialization_script(driver)
                .data_directory(data_dir)"""),
        (".maximized(true)", ".maximized(false)"),
        ("                .build()?;\n            Ok(())", "                .build()?;\n            ab_probe::present(&measured)?;\n            Ok(())"),
    ])
    # The standard desktop still boots and owns the workspace. Only expose the
    # same production components to the test resource in these private copies.
    with (app / "src/main.tsx").open("a") as f:
        f.write("""
import { createElement } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { UnifiedSessionView } from './UnifiedSessionView'
import { buildCodexManifest } from './agentCapability'
import { previewStreamProgress, acceptPreviewStreamFrame } from './stateContract'
Object.defineProperty(window, '__AB', { value: { createElement, createRoot, Channel, invoke,
  UnifiedSessionView, buildCodexManifest, previewStreamProgress, acceptPreviewStreamFrame } })
""")
    env = {k: os.environ[k] for k in ("HOME", "PATH", "TMPDIR", "LANG", "CARGO_HOME", "RUSTUP_HOME") if k in os.environ}
    env.update(CARGO_NET_OFFLINE="true", LIBRAVION_BUILD_SHA=sha, LIBRAVION_BUILD_NUMBER="686",
               TAURI_CONFIG=json.dumps({"identifier": identifier + version}))
    for args in [["npm","ci","--offline","--ignore-scripts","--no-audit","--no-fund"], ["npm","run","build"]]:
        sp.run(args, env=env, cwd=root, check=True)
    out = lab / "target"
    sp.run(["cargo","build","--locked","--offline","--release","--bin","Libravion","-j","3",
            "--target-dir",out], env=env, cwd=src.parent, check=True)
    binary = out / "release/Libravion"
    assert sp.check_output(["lipo","-archs",binary]).strip() == b"arm64"
    shutil.copy2(binary, root / "Libravion")
    print("compiled", version, sha, flush=True)


def package(version, tag, group, lab, sha, identifier=ID):
    root = lab / (version + "-" + tag)
    target = lab / group / version
    target.mkdir(parents=True)
    scratch = target / "icon-build"
    scratch.mkdir()
    builder = runpy.run_path(str(root / "apps/desktop/scripts/build-macos-release.py"))
    builder["bundle"](target, scratch, root / "Libravion", sha, "686")
    bundle = target / "Libravion.app"
    info = bundle / "Contents/Info.plist"
    meta = plistlib.loads(info.read_bytes())
    meta.update(CFBundleIdentifier=identifier + version,
                CFBundleDisplayName="Libravion Offline AB " + version,
                LSUIElement=True, NSAppSleepDisabled=True, OfflineBenchmarkOnly=True)
    info.write_bytes(plistlib.dumps(meta))
    shutil.copyfile(HERE / "Scenario.js", bundle / "Contents/Resources/Scenario.js")
    sp.run(["codesign","--force","--sign","-","--options","runtime","--timestamp=none",bundle],check=True)
    sp.run(["codesign","--verify","--strict","--deep",bundle],check=True)
    print("packaged", bundle, flush=True)


if __name__ == "__main__":
    lab = workspace(sys.argv[1], "libravion-p1-desktop.")
    op, tag = sys.argv[2:4]
    assert tag.isalnum()
    for version in BASES:
        if op == "compile":
            build(version, tag, lab, BASES[version])
        elif op == "package" and sys.argv[4].isalnum():
            package(version, tag, sys.argv[4], lab, BASES[version])
        else:
            raise ValueError("compile TAG or package TAG OUTPUT")
