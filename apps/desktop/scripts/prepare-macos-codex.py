#!/usr/bin/env python3
"""Build a local-only, script-free installer for the fixed B1 dependency.

No network, account, launch, signing secret or privileged action. The host
still checks the installed location, ancestry, contents and signature.
"""
from pathlib import Path, PurePosixPath
import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import xml.etree.ElementTree as ET

TRUST = (Path(__file__).resolve().parents[1] / "src-tauri/src/native/chat/trust.rs").read_text(encoding="utf-8")


def pin(name):
    return re.search(r'pub const ' + name + r': &str =\s*"([^"]+)";', TRUST)[1]


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def verify_tree(root):
    exe = root / pin("EXPECTED_MAIN_REL_PATH")
    require(sha(exe) == pin("EXPECTED_MAIN_SHA256"), "Binary digest mismatch")
    info = json.loads((root / "codex-package.json").read_text())
    require(info["version"] == pin("EXPECTED_VERSION"), "Unexpected version")
    paths = sorted(root.rglob("*"))
    require(0 < len(paths) < 256, "Unexpected package layout")
    manifest = hashlib.sha256()
    for path in paths:
        require(not path.is_symlink() and not path.stat().st_mode & 0o6022,
                "Unsafe file permissions or link")
        if not path.is_dir():
            require(path.is_file() and path.stat().st_nlink == 1, "Unexpected non-file")
            manifest.update(f"{sha(path)}  {path.relative_to(root)}\n".encode())
    require(manifest.hexdigest() == pin("EXPECTED_PACKAGE_MANIFEST_SHA256"), "Package manifest mismatch")
    binary = subprocess.check_output(["/usr/bin/file", "-b", exe], text=True)
    require("Mach-O 64-bit executable arm64" in binary, "Unexpected architecture")
    requirement = ('anchor apple generic and identifier "codex" and certificate leaf[subject.OU] = "'
                   + pin("EXPECTED_TEAM_ID") + '" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
                   + ' and certificate leaf = H"' + pin("EXPECTED_LEAF_SHA1") + '"')
    subprocess.run(["/usr/bin/codesign", "--verify", "--strict", "-R=" + requirement, exe], check=True)
    print("Verified arm64, version, package, signer and leaf", info["version"], manifest.hexdigest(), flush=True)


def create(archive, output):
    require(not os.path.lexists(output), "Refusing to overwrite a package")
    require(sha(archive) == pin("EXPECTED_ARCHIVE_SHA256"), "Archive digest mismatch")
    destination = pin("INSTALL")
    with tempfile.TemporaryDirectory(prefix="mac-codex-package-") as temp:
        root = Path(temp) / "payload"
        root.mkdir(mode=0o755)
        with tarfile.open(archive, "r:gz") as tar:
            for item in tar:
                name = PurePosixPath(item.name)
                require(not name.is_absolute() and name.parts and ".." not in name.parts
                        and (item.isdir() or item.isfile()), "Unexpected archive entry")
                path = root / name
                if item.isdir():
                    path.mkdir(parents=True, exist_ok=True)
                else:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with path.open("xb") as out, tar.extractfile(item) as src:
                        shutil.copyfileobj(src, out)
                    path.chmod(0o755 if item.mode & 0o111 else 0o644)
        verify_tree(root)
        package = Path(temp) / "dependency.pkg"
        subprocess.run(["/usr/bin/pkgbuild", "--root", root, "--ownership", "recommended",
                        "--identifier", "com.libravion.dependency.codex.b1", "--version", pin("EXPECTED_VERSION"),
                        "--install-location", destination, package], check=True)
        expanded = Path(temp) / "audit"
        subprocess.run(["/usr/sbin/pkgutil", "--expand-full", package, expanded], check=True)
        metadata = ET.parse(expanded / "PackageInfo").getroot()
        require(metadata.get("install-location") == destination and metadata.find("scripts") is None
                and not (expanded / "Scripts").exists(), "Unapproved installer behavior")
        verify_tree(expanded / "Payload")
        with output.open("xb") as out, package.open("rb") as src:
            shutil.copyfileobj(src, out)
        require(sha(package) == sha(output), "Package copy failed")
        print("Local installer only, not notarized", sha(output), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("official_archive", type=Path)
    parser.add_argument("output_pkg", type=Path)
    args = parser.parse_args()
    create(args.official_archive, args.output_pkg)
