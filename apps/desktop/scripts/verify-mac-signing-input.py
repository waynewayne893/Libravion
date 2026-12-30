#!/usr/bin/env python3
"""Fail-closed trust-chain verification for macOS preview signing inputs.

Pure Python stdlib only. Never signs, launches, extracts, or modifies artifacts.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import zlib

PINNED_UPDATER_PUBKEY_SHA256 = "30f25f24992516dcdd8e6ba9f488820b811a9a9467bd91263547f41ccd59bd90"
REPO_NAME = "waynewayne893/Libravion"
BUNDLE_ID = "com.libravion.desktop.personal"
APP_PREFIX = "Libravion.app/Contents/"
MAX_EXPANDED = 256 * 1024 * 1024
MAX_PLIST = 64 * 1024
MAX_ZERO_PADDING = 64 * 1024
EXPECTED_DIRS = {
    "Libravion.app/",
    "Libravion.app/Contents/",
    "Libravion.app/Contents/MacOS/",
    "Libravion.app/Contents/Resources/",
    "Libravion.app/Contents/Resources/Notices/",
    "Libravion.app/Contents/_CodeSignature/",
}
NOTICE_MAP = {
    "Resources/Notices/LICENSE": "LICENSE",
    "Resources/Notices/NOTICE": "NOTICE",
    "Resources/Notices/THIRD_PARTY_NOTICES.md": "THIRD_PARTY_NOTICES.md",
    "Resources/Notices/ACKNOWLEDGEMENTS.md": "ACKNOWLEDGEMENTS.md",
    "Resources/Notices/KATEX-MIT-LICENSE.txt": "licenses/KATEX-MIT-LICENSE.txt",
    "Resources/Notices/KATEX-FONTS-SIL-OFL-1.1.txt": "licenses/KATEX-FONTS-SIL-OFL-1.1.txt",
    "Resources/Notices/RUNTIME-FRONTEND-LICENSES.txt": "licenses/RUNTIME-FRONTEND-LICENSES.txt",
    "Resources/Notices/PLATFORM-BINDINGS-LICENSES.txt": "licenses/PLATFORM-BINDINGS-LICENSES.txt",
}
EXPECTED_FILES = {
    "Info.plist",
    "MacOS/Libravion",
    "Resources/Libravion.icns",
    "_CodeSignature/CodeResources",
} | set(NOTICE_MAP.keys())
FORBIDDEN_MARKERS = (
    b"dsh_native_fixture_",
    b"dsh_native_snapshot",
    b"dsh-native-chat.json",
    b"RAW_SHOULD_NOT_APPEAR",
    b"seed_synthetic_acp_exit_check",
    b"synthetic-handshake-fail-kept-group",
    b"github_mcp_fixture_call",
    b"gui_test_mode",
    b"createMockProvider",
)

HEX40 = re.compile(r"^[0-9a-f]{40}$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
STABLE_VER = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")
PREVIEW_VER = re.compile(r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-preview\.([1-9][0-9]*)$")
BUILD_NUM = re.compile(r"^[1-9][0-9]{0,9}$")


def channel_for_version(version: str) -> str:
    if STABLE_VER.fullmatch(version):
        return "stable"
    if PREVIEW_VER.fullmatch(version):
        return "preview"
    fail(f"invalid release version (expected X.Y.Z or X.Y.Z-preview.N): {version}")


def fail(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    raise SystemExit(1)


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def validate_inputs(
    *,
    source_sha: str | None = None,
    source_tree: str | None = None,
    version: str | None = None,
    mac_build: str | None = None,
    archive_sha256: str | None = None,
    executable_sha256: str | None = None,
) -> None:
    if source_sha is not None and not HEX40.fullmatch(source_sha):
        fail(f"invalid source_sha: {source_sha}")
    if source_tree is not None and not HEX40.fullmatch(source_tree):
        fail(f"invalid source_tree: {source_tree}")
    if version is not None:
        channel_for_version(version)
    if mac_build is not None and not BUILD_NUM.fullmatch(mac_build):
        fail(f"invalid mac_build: {mac_build}")
    if archive_sha256 is not None and not HEX64.fullmatch(archive_sha256):
        fail(f"invalid archive_sha256: {archive_sha256}")
    if executable_sha256 is not None and not HEX64.fullmatch(executable_sha256):
        fail(f"invalid executable_sha256: {executable_sha256}")


def parse_tar_octal(field: bytes, label: str) -> int:
    raw = field.rstrip(b"\x00 ")
    if not raw:
        return 0
    if not re.fullmatch(rb"[0-7]+", raw):
        fail(f"invalid octal tar field {label}: {field!r}")
    return int(raw.decode("ascii"), 8)


def verify_header_checksum(header: bytes) -> None:
    stored = parse_tar_octal(header[148:156], "checksum")
    unsigned_sum = sum(header[:148]) + (8 * 32) + sum(header[156:512])
    if stored != unsigned_sum:
        fail(f"tar header checksum mismatch: stored={stored} computed={unsigned_sum}")


def decompress_gzip_strict(raw: bytes) -> bytes:
    decomp = zlib.decompressobj(16 + zlib.MAX_WBITS)
    chunks: list[bytes] = []
    total = 0
    pos = 0
    chunk_size = 64 * 1024
    while pos < len(raw):
        piece = decomp.decompress(raw[pos : pos + chunk_size], max_length=(MAX_EXPANDED + 1 - total))
        total += len(piece)
        if total > MAX_EXPANDED:
            fail(f"expanded archive exceeds maximum {MAX_EXPANDED} bytes")
        chunks.append(piece)
        pos += chunk_size
        if decomp.eof:
            break
        if decomp.unconsumed_tail:
            # Should only happen if max_length stopped output, already bounded above.
            fail("unexpected unconsumed gzip payload within size bound")
    if not decomp.eof:
        fail("truncated or invalid gzip stream")
    # unused_data only covers bytes already submitted to zlib. At a chunk
    # boundary the next chunk may still contain a suffix or another member.
    if decomp.unused_data or pos < len(raw):
        fail("trailing bytes or concatenated gzip stream detected")
    tail = decomp.flush()
    total += len(tail)
    if total > MAX_EXPANDED:
        fail(f"expanded archive exceeds maximum {MAX_EXPANDED} bytes")
    chunks.append(tail)
    return b"".join(chunks)


def check_repo_identity(repo_root: Path, source_sha: str, source_tree: str, version: str, mac_build: str) -> None:
    def git(*args: str) -> str:
        return subprocess.check_output(["git", *args], cwd=repo_root, text=True).strip()

    head = git("rev-parse", "HEAD")
    if head != source_sha:
        fail(f"git HEAD {head} != source_sha {source_sha}")
    tree = git("rev-parse", "HEAD^{tree}")
    if tree != source_tree:
        fail(f"git tree {tree} != source_tree {source_tree}")
    count = git("rev-list", "--count", "HEAD")
    if count != mac_build:
        fail(f"git rev-list --count HEAD {count} != mac_build {mac_build}")
    tauri_conf = json.loads((repo_root / "apps/desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    if tauri_conf.get("version") != version:
        fail(f"tauri.conf.json version {tauri_conf.get('version')} != {version}")
    cargo_toml = (repo_root / "apps/desktop/src-tauri/Cargo.toml").read_text(encoding="utf-8")
    if f'version = "{version}"' not in cargo_toml.splitlines():
        fail(f"Cargo.toml missing exact version = \"{version}\"")
    notes_path = repo_root / ".github/mac-preview-request.md"
    notes = notes_path.read_text(encoding="utf-8")
    first_line = notes.splitlines()[0] if notes.splitlines() else ""
    if version not in first_line:
        fail(f".github/mac-preview-request.md header does not match {version}: {first_line!r}")
    if version != "0.2.0-preview.12" and "0.2.0-preview.12" in first_line:
        fail(".github/mac-preview-request.md header still references stale 0.2.0-preview.12")


def verify_archive(
    *,
    archive_path: Path,
    source_sha: str,
    source_tree: str,
    version: str,
    mac_build: str,
    archive_sha256: str,
    executable_sha256: str,
    pubkey_b64: str,
    expected_pubkey_sha256: str,
    repo_root: Path | None,
    skip_git_check: bool,
) -> None:
    validate_inputs(
        source_sha=source_sha,
        source_tree=source_tree,
        version=version,
        mac_build=mac_build,
        archive_sha256=archive_sha256,
        executable_sha256=executable_sha256,
    )
    pubkey_b64 = pubkey_b64.strip()
    if not pubkey_b64:
        fail("updater public key is empty")
    actual_pub_sha = sha256_hex(pubkey_b64.encode("ascii"))
    if actual_pub_sha != expected_pubkey_sha256:
        fail(f"updater public key SHA-256 mismatch: {actual_pub_sha} != {expected_pubkey_sha256}")

    if repo_root is not None and not skip_git_check:
        check_repo_identity(repo_root, source_sha, source_tree, version, mac_build)

    # Read archive exactly once via a single open descriptor to prevent TOCTOU.
    fd = os.open(archive_path, os.O_RDONLY)
    try:
        chunks = []
        while True:
            buf = os.read(fd, 1024 * 1024)
            if not buf:
                break
            chunks.append(buf)
        raw = b"".join(chunks)
    finally:
        os.close(fd)

    actual_archive_sha = sha256_hex(raw)
    if actual_archive_sha != archive_sha256:
        fail(f"archive SHA-256 mismatch: {actual_archive_sha} != {archive_sha256}")

    tar_bytes = decompress_gzip_strict(raw)
    if len(tar_bytes) % 512 != 0:
        fail("tar stream is not 512-byte aligned")

    offset = 0
    seen: set[str] = set()
    seen_files: set[str] = set()
    eof_reached = False
    while offset < len(tar_bytes):
        header = tar_bytes[offset : offset + 512]
        if header == b"\x00" * 512:
            eof_reached = True
            break
        offset += 512
        verify_header_checksum(header)
        magic = header[257:263]
        tar_ver = header[263:265]
        if magic != b"ustar\x00" or tar_ver != b"00":
            fail(f"non-USTAR tar header rejected: magic={magic!r} version={tar_ver!r}")
        typeflag = header[156:157]
        if typeflag in (b"x", b"g", b"X", b"L", b"K"):
            fail(f"PAX/GNU extended tar header rejected: typeflag={typeflag!r}")
        name_raw = header[0:100].split(b"\x00", 1)[0]
        prefix_raw = header[345:500].split(b"\x00", 1)[0]
        try:
            name = (prefix_raw.decode("utf-8") + "/" if prefix_raw else "") + name_raw.decode("utf-8")
        except UnicodeDecodeError:
            fail("non-UTF-8 tar member name rejected")
        mode = parse_tar_octal(header[100:108], "mode")
        if mode & 0o7000 != 0:
            fail(f"setuid/setgid/sticky mode rejected on {name}: {oct(mode)}")
        size = parse_tar_octal(header[124:136], "size")
        if size > MAX_EXPANDED:
            fail(f"entry size exceeds limit on {name}: {size}")
        if name in seen:
            fail(f"duplicate tar entry rejected: {name}")
        seen.add(name)

        padded_size = ((size + 511) // 512) * 512
        if offset + padded_size > len(tar_bytes):
            fail(f"truncated tar entry payload on {name}")
        payload = tar_bytes[offset : offset + size]
        pad_tail = tar_bytes[offset + size : offset + padded_size]
        if any(b != 0 for b in pad_tail):
            fail(f"non-zero tar block padding on {name}")
        offset += padded_size

        if typeflag == b"5":
            if size != 0 or name not in EXPECTED_DIRS:
                fail(f"unexpected directory entry rejected: {name} (size={size})")
            continue
        if typeflag not in (b"0", b"\x00"):
            fail(f"non-regular/non-directory entry rejected on {name}: typeflag={typeflag!r}")
        if size == 0:
            fail(f"empty regular file rejected: {name}")
        if not name.startswith(APP_PREFIX):
            fail(f"unexpected path outside bundle: {name}")
        rel = name[len(APP_PREFIX) :]
        if rel not in EXPECTED_FILES:
            fail(f"unexpected bundle file rejected: {name}")
        seen_files.add(rel)

        if rel == "Info.plist":
            if size > MAX_PLIST:
                fail("Info.plist exceeds size limit")
            try:
                info = plistlib.loads(payload)
            except Exception as exc:
                fail(f"invalid Info.plist: {exc}")
            expected_plist = {
                "CFBundleIdentifier": BUNDLE_ID,
                "CFBundleExecutable": "Libravion",
                "CFBundlePackageType": "APPL",
                "CFBundleVersion": mac_build,
                "LibravionVersion": version,
                "LibravionSourceCommit": source_sha,
            }
            for key, expected_val in expected_plist.items():
                if info.get(key) != expected_val:
                    fail(f"Info.plist {key}={info.get(key)!r} != {expected_val!r}")
        elif rel == "MacOS/Libravion":
            if mode & 0o100 == 0:
                fail("MacOS/Libravion is not executable")
            if not payload.startswith(b"\xcf\xfa\xed\xfe\x0c\x00\x00\x01") or payload[12:16] != b"\x02\x00\x00\x00":
                fail("MacOS/Libravion is not a thin arm64 Mach-O MH_EXECUTE binary")
            actual_exe_sha = sha256_hex(payload)
            if actual_exe_sha != executable_sha256:
                fail(f"executable SHA-256 mismatch: {actual_exe_sha} != {executable_sha256}")
            if source_sha.encode("ascii") not in payload:
                fail("executable missing embedded source_sha")
            if pubkey_b64.encode("ascii") not in payload:
                fail("executable missing embedded updater public key")
            for marker in FORBIDDEN_MARKERS:
                if marker in payload:
                    fail(f"executable contains forbidden test marker: {marker!r}")
        elif rel == "_CodeSignature/CodeResources":
            try:
                res = plistlib.loads(payload)
            except Exception as exc:
                fail(f"invalid _CodeSignature/CodeResources plist: {exc}")
            if not isinstance(res, dict) or not res:
                fail("empty _CodeSignature/CodeResources plist")
        elif rel in NOTICE_MAP and repo_root is not None:
            expected_bytes = (repo_root / NOTICE_MAP[rel]).read_bytes()
            if payload != expected_bytes:
                fail(f"bundled notice differs from checked-out source: {rel}")

    if not eof_reached:
        fail("tar stream missing end-of-archive zero block")
    trailing = tar_bytes[offset:]
    if len(trailing) > MAX_ZERO_PADDING:
        fail(f"tar trailing padding exceeds {MAX_ZERO_PADDING} bytes: {len(trailing)}")
    if any(b != 0 for b in trailing):
        fail("non-zero bytes after tar end-of-archive block")
    expected_entries = EXPECTED_DIRS | {APP_PREFIX + f for f in EXPECTED_FILES}
    expected_count = len(expected_entries)
    if seen != expected_entries:
        fail(f"bundle layout mismatch: got {len(seen)} entries, expected {expected_count}")
    if seen_files != EXPECTED_FILES:
        fail("bundle file set mismatch")

    print(
        f"SIGNING_INPUT_ARCHIVE_OK=true version={version} build={mac_build} "
        f"source={source_sha} tree={source_tree} archive_sha256={archive_sha256} "
        f"executable_sha256={executable_sha256} entries={expected_count}"
    )


def check_draft_provenance(
    *,
    release_json: Path,
    sums_file: Path,
    repo: str,
    version: str,
    source_sha: str,
    asset_id: str,
    archive_sha256: str,
    executable_sha256: str | None,
) -> None:
    validate_inputs(
        source_sha=source_sha,
        version=version,
        archive_sha256=archive_sha256,
        executable_sha256=executable_sha256,
    )
    if not asset_id.isdigit():
        fail(f"invalid asset_id: {asset_id}")
    release = json.loads(release_json.read_text(encoding="utf-8"))
    if release.get("draft") is not True:
        fail("release must be a draft before signing")
    channel = channel_for_version(version)
    expected_prerelease = channel == "preview"
    if release.get("prerelease") is not expected_prerelease:
        fail(f"release prerelease={release.get('prerelease')!r} != {expected_prerelease!r} for channel={channel}")
    expected_tag = f"v{version}"
    if release.get("tag_name") != expected_tag:
        fail(f"release tag_name {release.get('tag_name')!r} != {expected_tag!r}")
    if release.get("target_commitish") != source_sha:
        fail(f"release target_commitish {release.get('target_commitish')!r} != {source_sha!r}")
    html_url = release.get("html_url", "")
    if html_url and f"/{repo}/" not in html_url:
        fail(f"release html_url {html_url!r} does not belong to {repo}")
    assets = release.get("assets")
    if not isinstance(assets, list):
        fail("release JSON missing assets list")
    matches = [a for a in assets if str(a.get("id")) == asset_id]
    if len(matches) != 1:
        fail(f"expected exactly 1 asset with id={asset_id}, found {len(matches)}")
    asset = matches[0]
    if asset.get("name") != "Libravion.app.tar.gz":
        fail(f"asset name {asset.get('name')!r} != 'Libravion.app.tar.gz'")
    digest = asset.get("digest")
    if digest is not None and digest != f"sha256:{archive_sha256}":
        fail(f"asset API digest {digest!r} != 'sha256:{archive_sha256}'")

    archive_sums: list[str] = []
    exe_sums: list[str] = []
    for raw_line in sums_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        m = re.fullmatch(r"([0-9a-f]{64})\s+\*?(.+)", line)
        if not m:
            continue
        h, name = m.group(1), m.group(2)
        if name == "Libravion.app.tar.gz" or name.endswith("/Libravion.app.tar.gz"):
            archive_sums.append(h)
        elif name == "Libravion.app/Contents/MacOS/Libravion" or name.endswith("/Contents/MacOS/Libravion"):
            exe_sums.append(h)
        elif name == "EXECUTABLE_SHA256":
            exe_sums.append(h)
    if archive_sums != [archive_sha256]:
        fail(f"SHA256SUMS.txt archive entry mismatch: got {archive_sums}, expected [{archive_sha256}]")
    if executable_sha256 and exe_sums and exe_sums != [executable_sha256]:
        fail(f"SHA256SUMS.txt executable entry mismatch: got {exe_sums}, expected [{executable_sha256}]")

    print(
        f"DRAFT_PROVENANCE_OK=true tag={expected_tag} target={source_sha} "
        f"asset_id={asset_id} archive_sha256={archive_sha256}"
    )


def check_manifest(
    *,
    manifest_path: Path,
    version: str,
    source_sha: str,
    mac_build: str,
    archive_sha256: str,
    signature_file: Path,
) -> None:
    validate_inputs(
        source_sha=source_sha,
        version=version,
        mac_build=mac_build,
        archive_sha256=archive_sha256,
    )
    expected_channel = channel_for_version(version)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    expected_url = f"https://github.com/{REPO_NAME}/releases/download/v{version}/Libravion.app.tar.gz"
    expected_sig = signature_file.read_text(encoding="utf-8").strip()
    if manifest.get("channel") != expected_channel:
        fail(f"manifest channel {manifest.get('channel')!r} != expected {expected_channel!r}")
    if manifest.get("version") != version:
        fail("manifest version mismatch")
    if manifest.get("commit") != source_sha:
        fail("manifest commit mismatch")
    if manifest.get("schemaVersion") != 14:
        fail("manifest schemaVersion must be 14")
    if manifest.get("persistenceVersion") != 2:
        fail("manifest persistenceVersion must be 2")
    if manifest.get("sha256") != archive_sha256:
        fail("manifest top-level sha256 mismatch")
    platform = manifest.get("platforms", {}).get("darwin-aarch64", {})
    if platform.get("build") != int(mac_build):
        fail("manifest darwin-aarch64 build mismatch")
    if platform.get("sha256") != archive_sha256:
        fail("manifest darwin-aarch64 sha256 mismatch")
    if platform.get("url") != expected_url:
        fail("manifest darwin-aarch64 url mismatch")
    if platform.get("signature") != expected_sig or not expected_sig:
        fail("manifest darwin-aarch64 signature mismatch")
    notes = manifest.get("notes", "")
    first_line = notes.splitlines()[0] if isinstance(notes, str) and notes.splitlines() else ""
    if version not in first_line:
        fail(f"manifest notes header does not reference {version}: {first_line!r}")
    print(f"MANIFEST_OK=true version={version} build={mac_build} commit={source_sha}")


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_arc = sub.add_parser("check-archive")
    p_arc.add_argument("--archive", type=Path, required=True)
    p_arc.add_argument("--source-sha", required=True)
    p_arc.add_argument("--source-tree", required=True)
    p_arc.add_argument("--version", required=True)
    p_arc.add_argument("--mac-build", required=True)
    p_arc.add_argument("--archive-sha256", required=True)
    p_arc.add_argument("--executable-sha256", required=True)
    p_arc.add_argument("--repo-root", type=Path, default=None)
    p_arc.add_argument("--skip-git-check", action="store_true")
    p_arc.add_argument("--allow-test-pubkey-sha256", default=None)

    p_prov = sub.add_parser("check-draft-provenance")
    p_prov.add_argument("--release-json", type=Path, required=True)
    p_prov.add_argument("--sums-file", type=Path, required=True)
    p_prov.add_argument("--repo", default=REPO_NAME)
    p_prov.add_argument("--version", required=True)
    p_prov.add_argument("--source-sha", required=True)
    p_prov.add_argument("--asset-id", required=True)
    p_prov.add_argument("--archive-sha256", required=True)
    p_prov.add_argument("--executable-sha256", default=None)

    p_man = sub.add_parser("check-manifest")
    p_man.add_argument("--manifest", type=Path, required=True)
    p_man.add_argument("--version", required=True)
    p_man.add_argument("--source-sha", required=True)
    p_man.add_argument("--mac-build", required=True)
    p_man.add_argument("--archive-sha256", required=True)
    p_man.add_argument("--signature-file", type=Path, required=True)

    args = parser.parse_args()
    if args.cmd == "check-archive":
        expected_pub_sha = args.allow_test_pubkey_sha256 or PINNED_UPDATER_PUBKEY_SHA256
        if not HEX64.fullmatch(expected_pub_sha):
            fail("invalid expected pubkey SHA-256")
        verify_archive(
            archive_path=args.archive,
            source_sha=args.source_sha,
            source_tree=args.source_tree,
            version=args.version,
            mac_build=args.mac_build,
            archive_sha256=args.archive_sha256,
            executable_sha256=args.executable_sha256,
            pubkey_b64=os.environ.get("LIBRAVION_UPDATER_PUBKEY", ""),
            expected_pubkey_sha256=expected_pub_sha,
            repo_root=args.repo_root,
            skip_git_check=args.skip_git_check,
        )
    elif args.cmd == "check-draft-provenance":
        check_draft_provenance(
            release_json=args.release_json,
            sums_file=args.sums_file,
            repo=args.repo,
            version=args.version,
            source_sha=args.source_sha,
            asset_id=args.asset_id,
            archive_sha256=args.archive_sha256,
            executable_sha256=args.executable_sha256,
        )
    elif args.cmd == "check-manifest":
        check_manifest(
            manifest_path=args.manifest,
            version=args.version,
            source_sha=args.source_sha,
            mac_build=args.mac_build,
            archive_sha256=args.archive_sha256,
            signature_file=args.signature_file,
        )


if __name__ == "__main__":
    main()
