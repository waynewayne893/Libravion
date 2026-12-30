#!/usr/bin/env python3
"""Verify a pinned local image read-only. Never run an installer or an app.

--install is explicit and first-install only. It copies just the verified app,
using an atomic exclusive rename in /Applications. No updater or replacement.
"""
import argparse
import ctypes
import hashlib
import os
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile

TARGET = Path("/Applications/Libravion.app")
IDENTIFIER = "com.libravion.desktop.personal"


def require(test, message):
    if not test:
        raise SystemExit(message)


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def check_app(app, args):
    require(app.is_dir() and not app.is_symlink(), "Missing app")
    contents = app / "Contents"
    binary = contents / "MacOS/Libravion"
    files = set()
    for f in app.rglob("*"):
        require(not f.is_symlink(), "Unexpected bundle link")
        if not f.is_dir():
            require(f.is_file() and f.stat().st_nlink == 1, "Unexpected bundle member")
            files.add(str(f.relative_to(contents)))
    expected_notices = {
        "Resources/Notices/LICENSE",
        "Resources/Notices/NOTICE",
        "Resources/Notices/THIRD_PARTY_NOTICES.md",
        "Resources/Notices/ACKNOWLEDGEMENTS.md",
        "Resources/Notices/KATEX-MIT-LICENSE.txt",
        "Resources/Notices/KATEX-FONTS-SIL-OFL-1.1.txt",
        "Resources/Notices/RUNTIME-FRONTEND-LICENSES.txt",
        "Resources/Notices/PLATFORM-BINDINGS-LICENSES.txt",
    }
    expected_files = {"Info.plist", "MacOS/Libravion", "Resources/Libravion.icns",
                      "_CodeSignature/CodeResources"} | expected_notices
    require(files == expected_files, "Unexpected bundle contents")
    for notice in expected_notices:
        require((contents / notice).stat().st_size > 0, f"Empty notice file: {notice}")
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    require(info.get("LibravionSourceCommit") == args.commit
            and info.get("CFBundleIdentifier") == IDENTIFIER
            and info.get("CFBundleExecutable") == "Libravion", "Wrong identity")
    require(sha(binary) == args.executable_sha256 and args.commit.encode() in binary.read_bytes(),
            "Unexpected executable")
    require(subprocess.check_output(["/usr/bin/lipo", "-archs", binary]).strip() == b"arm64",
            "Wrong architecture")
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", app], check=True)
    return {name: sha(contents / name) for name in files}


def install(source, files, args):
    require(os.getuid() != 0 and os.getuid() == os.geteuid(), "Install as a normal user")
    require(TARGET.parent.resolve() == TARGET.parent and not os.path.lexists(TARGET),
            "Applications target already exists or is redirected")
    with tempfile.TemporaryDirectory(prefix=".Libravion-", dir=TARGET.parent) as temp:
        candidate = Path(temp) / TARGET.name
        subprocess.run(["/usr/bin/ditto", source, candidate], check=True)
        require(check_app(candidate, args) == files, "Staging copy mismatch")
        rename = ctypes.CDLL(None, use_errno=True).renamex_np
        rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
        rename.restype = ctypes.c_int
        exclusive = 0x00000004  # Darwin RENAME_EXCL
        if rename(os.fsencode(candidate), os.fsencode(TARGET), exclusive) != 0:
            raise OSError(ctypes.get_errno(), "Installation refused, destination left intact")
    require(check_app(TARGET, args) == files, "Installed files mismatch")
    print("INSTALLED", TARGET, "ALL_FILES_MATCH=true", flush=True)


def verify(args):
    for digest in [args.dmg_sha256, args.executable_sha256, args.package_sha256]:
        require(re.fullmatch("[0-9a-f]{64}", digest), "Missing SHA-256 pin")
    require(re.fullmatch("[0-9a-f]{40}", args.commit), "Missing source pin")
    require(not args.image.is_symlink() and sha(args.image) == args.dmg_sha256, "Image pin mismatch")
    subprocess.run(["/usr/bin/hdiutil", "verify", args.image], check=True)
    with tempfile.TemporaryDirectory(prefix="libravion-dmg-", dir="/private/tmp") as temp:
        mount = Path(temp) / "volume"
        mount.mkdir()
        subprocess.run(["/usr/bin/hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen",
                        "-mountpoint", mount, args.image], check=True)
        try:
            require(os.statvfs(mount).f_flag & os.ST_RDONLY, "Image is not read-only")
            require(os.readlink(mount / "Applications") == "/Applications", "Unexpected destination")
            package = mount / "Codex/Libravion-Codex-0.179.0-arm64.pkg"
            require(package.is_file() and not package.is_symlink() and sha(package) == args.package_sha256,
                    "Dependency mismatch")
            app = mount / TARGET.name
            files = check_app(app, args)
            print("DMG_READ_ONLY=true ARM64=true APP_SEAL=true PKG_PIN=true COMMIT=" + args.commit, flush=True)
            if args.install:
                install(app, files, args)
        finally:
            subprocess.run(["/usr/bin/hdiutil", "detach", mount], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("image", type=Path)
    parser.add_argument("commit")
    parser.add_argument("dmg_sha256")
    parser.add_argument("executable_sha256")
    parser.add_argument("package_sha256")
    parser.add_argument("--install", action="store_true")
    verify(parser.parse_args())
