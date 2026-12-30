#!/usr/bin/env python3
"""Positive and negative tests for the macOS preview signing trust chain.

Uses ONLY ephemeral isolated test keypairs generated in TemporaryDirectory and
deleted on exit. Never reads or touches any formal signing key.
"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import subprocess
import tarfile
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent
REPO = SCRIPTS.parents[2]
VERIFIER = SCRIPTS / "verify-mac-signing-input.py"
VERIFY_SH = SCRIPTS / "verify-mac-update.sh"
TAURI_BIN = SCRIPTS / "signing/node_modules/.bin/tauri"
GEN_MANIFEST = SCRIPTS / "generate-latest-json.mjs"
WORKFLOW = REPO / ".github/workflows/sign-mac-preview.yml"

VERSION = "0.2.0-preview.14"
BUILD = "509"
COMMIT = "a" * 40
TREE = "b" * 40
NOTICE_MAP = {
    "Libravion.app/Contents/Resources/Notices/LICENSE": "LICENSE",
    "Libravion.app/Contents/Resources/Notices/NOTICE": "NOTICE",
    "Libravion.app/Contents/Resources/Notices/THIRD_PARTY_NOTICES.md": "THIRD_PARTY_NOTICES.md",
    "Libravion.app/Contents/Resources/Notices/ACKNOWLEDGEMENTS.md": "ACKNOWLEDGEMENTS.md",
    "Libravion.app/Contents/Resources/Notices/KATEX-MIT-LICENSE.txt": "licenses/KATEX-MIT-LICENSE.txt",
    "Libravion.app/Contents/Resources/Notices/KATEX-FONTS-SIL-OFL-1.1.txt": "licenses/KATEX-FONTS-SIL-OFL-1.1.txt",
    "Libravion.app/Contents/Resources/Notices/RUNTIME-FRONTEND-LICENSES.txt": "licenses/RUNTIME-FRONTEND-LICENSES.txt",
    "Libravion.app/Contents/Resources/Notices/PLATFORM-BINDINGS-LICENSES.txt": "licenses/PLATFORM-BINDINGS-LICENSES.txt",
}


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def generate_ephemeral_keypair(directory: Path, label: str) -> tuple[str, str]:
    key_path = directory / f"{label}.key"
    subprocess.run(
        [str(TAURI_BIN), "signer", "generate", "--ci", "--force", "-w", str(key_path)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    priv = key_path.read_text(encoding="utf-8").strip()
    pub = Path(f"{key_path}.pub").read_text(encoding="utf-8").strip()
    return priv, pub


def build_synthetic_archive(
    *,
    pubkey_b64: str,
    version: str = VERSION,
    build: str = BUILD,
    commit: str = COMMIT,
    change: str = "",
) -> tuple[bytes, str]:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", format=tarfile.USTAR_FORMAT) as tf:
        def add_dir(name: str) -> None:
            info = tarfile.TarInfo(name.rstrip("/"))
            info.type = tarfile.DIRTYPE
            info.mode = 0o755
            info.uid = info.gid = 0
            tf.addfile(info)

        def add_file(name: str, data: bytes, mode: int = 0o644) -> None:
            info = tarfile.TarInfo(name)
            info.type = tarfile.REGTYPE
            info.mode = mode
            info.size = len(data)
            info.uid = info.gid = 0
            tf.addfile(info, io.BytesIO(data))

        dirs = [
            "Libravion.app",
            "Libravion.app/Contents",
            "Libravion.app/Contents/MacOS",
            "Libravion.app/Contents/Resources",
            "Libravion.app/Contents/_CodeSignature",
        ]
        if change != "legacy_9":
            dirs.insert(4, "Libravion.app/Contents/Resources/Notices")
        for d in dirs:
            add_dir(d)

        plist_bytes = plistlib.dumps({
            "CFBundleIdentifier": "com.libravion.desktop.personal",
            "CFBundleExecutable": "Libravion",
            "CFBundlePackageType": "APPL",
            "CFBundleVersion": build,
            "LibravionVersion": version,
            "LibravionSourceCommit": commit,
        })
        add_file("Libravion.app/Contents/Info.plist", plist_bytes)

        exe = bytearray(b"\xcf\xfa\xed\xfe\x0c\x00\x00\x01\x00\x00\x00\x00\x02\x00\x00\x00")
        if change != "missing_commit":
            exe.extend(commit.encode("ascii"))
        if change != "missing_pubkey":
            exe.extend(pubkey_b64.encode("ascii"))
        if change == "forbidden_marker":
            exe.extend(b"dsh_native_fixture_")
        exe_bytes = bytes(exe)
        add_file("Libravion.app/Contents/MacOS/Libravion", exe_bytes, mode=0o755)
        add_file("Libravion.app/Contents/Resources/Libravion.icns", b"icns-data")
        code_res = plistlib.dumps({"files": {}, "rules": {}})
        add_file("Libravion.app/Contents/_CodeSignature/CodeResources", code_res)

        if change != "legacy_9":
            for tar_name, repo_rel in NOTICE_MAP.items():
                if change == "missing_notice" and repo_rel.endswith("KATEX-MIT-LICENSE.txt"):
                    continue
                if change == "missing_license" and repo_rel == "LICENSE":
                    continue
                if change == "missing_root_notice" and repo_rel == "NOTICE":
                    continue
                if change == "missing_platform_license" and repo_rel.endswith("PLATFORM-BINDINGS-LICENSES.txt"):
                    continue
                content = (REPO / repo_rel).read_bytes()
                if change == "tampered_notice" and repo_rel.endswith("KATEX-MIT-LICENSE.txt"):
                    content = content + b" "
                if change == "tampered_license" and repo_rel == "LICENSE":
                    content = content + b" "
                if change == "tampered_root_notice" and repo_rel == "NOTICE":
                    content = content + b" "
                if change == "tampered_platform_license" and repo_rel.endswith("PLATFORM-BINDINGS-LICENSES.txt"):
                    content = content + b" "
                add_file(tar_name, content)

        if change == "extra_file":
            add_file("Libravion.app/Contents/Resources/extra.txt", b"extra")
        if change == "symlink":
            info = tarfile.TarInfo("Libravion.app/Contents/Resources/link")
            info.type = tarfile.SYMTYPE
            info.linkname = "/etc/passwd"
            tf.addfile(info)

    raw = buf.getvalue()
    if change == "concat_gzip":
        raw = raw + raw
    if change == "pax":
        buf2 = io.BytesIO()
        with tarfile.open(fileobj=buf2, mode="w:gz", format=tarfile.PAX_FORMAT) as tf:
            info = tarfile.TarInfo("Libravion.app")
            info.type = tarfile.DIRTYPE
            info.pax_headers = {"path": "Libravion.app"}
            tf.addfile(info)
        raw = buf2.getvalue()
    return raw, sha256_hex(exe_bytes)


def run_verifier(*args: str, env_extra: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    return subprocess.run(
        ["python3", "-B", str(VERIFIER), *args],
        env=env,
        text=True,
        capture_output=True,
    )


class MacSigningChainTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory(prefix="libravion-signing-test-")
        self.dir = Path(self.tmp.name)
        self.priv1, self.pub1 = generate_ephemeral_keypair(self.dir, "iso1")
        self.priv2, self.pub2 = generate_ephemeral_keypair(self.dir, "iso2")
        self.pub1_sha = sha256_hex(self.pub1.encode("ascii"))
        self.pub2_sha = sha256_hex(self.pub2.encode("ascii"))

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _archive_args(self, archive: Path, arc_sha: str, exe_sha: str, **overrides: str) -> list[str]:
        vals = {
            "source_sha": COMMIT,
            "source_tree": TREE,
            "version": VERSION,
            "mac_build": BUILD,
            "archive_sha256": arc_sha,
            "executable_sha256": exe_sha,
            "pub_sha": self.pub1_sha,
        }
        vals.update(overrides)
        return [
            "check-archive",
            "--archive", str(archive),
            "--source-sha", vals["source_sha"],
            "--source-tree", vals["source_tree"],
            "--version", vals["version"],
            "--mac-build", vals["mac_build"],
            "--archive-sha256", vals["archive_sha256"],
            "--executable-sha256", vals["executable_sha256"],
            "--repo-root", str(REPO),
            "--skip-git-check",
            "--allow-test-pubkey-sha256", vals["pub_sha"],
        ]

    def test_workflow_hardening_static_contract(self) -> None:
        text = WORKFLOW.read_text(encoding="utf-8")
        for required in (
            "source_tree:",
            "release_id:",
            "executable_sha256:",
            "environment: mac-preview-signing",
            "github.sha == inputs.source_sha",
            "github.ref == 'refs/heads/integration/final-personal-release'",
            "verify-mac-signing-input.py check-draft-provenance",
            "verify-mac-signing-input.py check-archive",
            "verify-mac-signing-input.py check-manifest",
            "verify-mac-update.sh",
            "verify-mac-bundle/Cargo.toml",
            "secrets.MAC_PREVIEW_ENV_SIGNING_KEY || secrets.TAURI_SIGNING_PRIVATE_KEY",
            "Draft release ID mismatch",
            "chmod 0444",
        ):
            self.assertIn(required, text, f"workflow missing {required}")
        self.assertNotIn("gh release", text)
        self.assertNotIn("contents: write", text)

    def test_end_to_end_isolated_test_key_sign_verify_and_manifest(self) -> None:
        raw, exe_sha = build_synthetic_archive(pubkey_b64=self.pub1)
        arc_sha = sha256_hex(raw)
        archive = self.dir / "Libravion.app.tar.gz"
        archive.write_bytes(raw)

        # 1. Pre-sign archive check
        res = run_verifier(*self._archive_args(archive, arc_sha, exe_sha), env_extra={"LIBRAVION_UPDATER_PUBKEY": self.pub1})
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertIn("SIGNING_INPUT_ARCHIVE_OK=true", res.stdout)

        # 2. Draft provenance check
        rel_json = self.dir / "release.json"
        rel_json.write_text(json.dumps({
            "draft": True,
            "prerelease": True,
            "tag_name": f"v{VERSION}",
            "target_commitish": COMMIT,
            "html_url": f"https://github.com/waynewayne893/Libravion/releases/tag/v{VERSION}",
            "assets": [{
                "id": 123456,
                "name": "Libravion.app.tar.gz",
                "digest": f"sha256:{arc_sha}",
            }],
        }), encoding="utf-8")
        sums = self.dir / "SHA256SUMS.txt"
        sums.write_text(f"{arc_sha}  Libravion.app.tar.gz\n{exe_sha}  EXECUTABLE_SHA256\n", encoding="utf-8")
        res = run_verifier(
            "check-draft-provenance",
            "--release-json", str(rel_json),
            "--sums-file", str(sums),
            "--version", VERSION,
            "--source-sha", COMMIT,
            "--asset-id", "123456",
            "--archive-sha256", arc_sha,
            "--executable-sha256", exe_sha,
        )
        self.assertEqual(res.returncode, 0, res.stderr)

        # 3. Isolated test-key signing (never uses formal key)
        env = dict(os.environ, TAURI_SIGNING_PRIVATE_KEY=self.priv1, LIBRAVION_UPDATER_PUBKEY=self.pub1)
        subprocess.run(
            [str(TAURI_BIN), "signer", "sign", "--app-version", VERSION, str(archive)],
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            check=True,
        )
        sig_file = Path(f"{archive}.sig")
        self.assertTrue(sig_file.is_file())

        # 4. Real cryptographic minisign-verify check (PASS)
        v_ok = subprocess.run(
            ["bash", str(VERIFY_SH), str(archive), VERSION, "Libravion.app.tar.gz"],
            env=env,
            text=True,
            capture_output=True,
        )
        self.assertEqual(v_ok.returncode, 0, v_ok.stderr)
        self.assertIn("Modified bytes rejected", v_ok.stdout)

        # 5. Negative: wrong public key rejected
        env_wrong_pub = dict(os.environ, LIBRAVION_UPDATER_PUBKEY=self.pub2)
        v_bad_pub = subprocess.run(
            ["bash", str(VERIFY_SH), str(archive), VERSION, "Libravion.app.tar.gz"],
            env=env_wrong_pub,
            text=True,
            capture_output=True,
        )
        self.assertNotEqual(v_bad_pub.returncode, 0)

        # 6. Negative: wrong version rejected
        v_bad_ver = subprocess.run(
            ["bash", str(VERIFY_SH), str(archive), "0.2.0-preview.15", "Libravion.app.tar.gz"],
            env=env,
            text=True,
            capture_output=True,
        )
        self.assertNotEqual(v_bad_ver.returncode, 0)

        # 7. Negative: wrong filename rejected
        v_bad_name = subprocess.run(
            ["bash", str(VERIFY_SH), str(archive), VERSION, "Other.app.tar.gz"],
            env=env,
            text=True,
            capture_output=True,
        )
        self.assertNotEqual(v_bad_name.returncode, 0)

        # 8. Negative: 1-byte tampered archive rejected
        tampered = self.dir / "tampered.tar.gz"
        t_bytes = bytearray(raw)
        t_bytes[len(t_bytes) // 2] ^= 1
        tampered.write_bytes(bytes(t_bytes))
        Path(f"{tampered}.sig").write_bytes(sig_file.read_bytes())
        v_tampered = subprocess.run(
            ["bash", str(VERIFY_SH), str(tampered), VERSION, "Libravion.app.tar.gz"],
            env=env,
            text=True,
            capture_output=True,
        )
        self.assertNotEqual(v_tampered.returncode, 0)

        # 9. Negative: corrupted signature rejected
        corrupt = self.dir / "corrupt.tar.gz"
        corrupt.write_bytes(raw)
        raw_sig = base64.b64decode(sig_file.read_text(encoding="utf-8").strip()).decode("utf-8").splitlines()
        raw_sig[1] = base64.b64encode(b"x" * 74).decode("ascii")
        Path(f"{corrupt}.sig").write_text(base64.b64encode("\n".join(raw_sig).encode("utf-8")).decode("ascii"), encoding="utf-8")
        v_corrupt = subprocess.run(
            ["bash", str(VERIFY_SH), str(corrupt), VERSION, "Libravion.app.tar.gz"],
            env=env,
            text=True,
            capture_output=True,
        )
        self.assertNotEqual(v_corrupt.returncode, 0)

        # 10. Manifest generation + check-manifest
        preview_notes = self.dir / "notes-preview.md"
        preview_notes.write_text(f"Libravion {VERSION} preview verification notes\n", encoding="utf-8")
        manifest = self.dir / "latest.json"
        subprocess.run(
            [
                "node", str(GEN_MANIFEST),
                "--channel", "preview",
                "--version", VERSION,
                "--commit", COMMIT,
                "--mac-build", BUILD,
                "--installer", str(archive),
                "--signature", str(sig_file),
                "--notes-file", str(preview_notes),
                "--output", str(manifest),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        m_ok = run_verifier(
            "check-manifest",
            "--manifest", str(manifest),
            "--version", VERSION,
            "--source-sha", COMMIT,
            "--mac-build", BUILD,
            "--archive-sha256", arc_sha,
            "--signature-file", str(sig_file),
        )
        self.assertEqual(m_ok.returncode, 0, m_ok.stderr)

    def test_gzip_member_end_on_either_side_of_a_read_boundary(self) -> None:
        raw, exe_sha = build_synthetic_archive(pubkey_b64=self.pub1)
        self.assertEqual(raw[3], 0)
        archive = self.dir / "boundary.tar.gz"
        for delta in (-1, 0, 1):
            # Add a legal NUL-terminated gzip comment without changing the tar.
            size = 2 * 65536 + delta
            member = raw[:3] + b"\x10" + raw[4:10] + b"x" * (size - len(raw) - 1) + b"\0" + raw[10:]
            self.assertEqual(len(member), size)
            for suffix in (b"", b"\0", raw):
                with self.subTest(delta=delta, suffix_size=len(suffix)):
                    data = member + suffix
                    archive.write_bytes(data)
                    res = run_verifier(*self._archive_args(archive, sha256_hex(data), exe_sha),
                                       env_extra={"LIBRAVION_UPDATER_PUBKEY": self.pub1})
                    self.assertEqual(res.returncode == 0, not suffix, res.stderr)
                    if suffix:
                        self.assertIn("trailing bytes", res.stderr)

    def test_archive_negative_cases(self) -> None:
        raw, exe_sha = build_synthetic_archive(pubkey_b64=self.pub1)
        arc_sha = sha256_hex(raw)
        archive = self.dir / "ok.tar.gz"
        archive.write_bytes(raw)
        env = {"LIBRAVION_UPDATER_PUBKEY": self.pub1}

        for label, overrides in [
            ("wrong_source_sha", {"source_sha": "c" * 40}),
            ("wrong_version", {"version": "0.2.0-preview.15"}),
            ("wrong_build", {"mac_build": "510"}),
            ("wrong_archive_sha", {"archive_sha256": "0" * 64}),
            ("wrong_exe_sha", {"executable_sha256": "0" * 64}),
            ("wrong_pub_sha", {"pub_sha": self.pub2_sha}),
        ]:
            res = run_verifier(*self._archive_args(archive, arc_sha, exe_sha, **overrides), env_extra=env)
            self.assertNotEqual(res.returncode, 0, f"{label} unexpectedly passed")

        for change in (
            "legacy_9",
            "missing_notice",
            "missing_license",
            "missing_root_notice",
            "missing_platform_license",
            "tampered_notice",
            "tampered_license",
            "tampered_root_notice",
            "tampered_platform_license",
            "missing_commit",
            "missing_pubkey",
            "forbidden_marker",
            "extra_file",
            "symlink",
            "concat_gzip",
            "pax",
        ):
            bad_raw, bad_exe_sha = build_synthetic_archive(pubkey_b64=self.pub1, change=change)
            bad_arc = self.dir / f"{change}.tar.gz"
            bad_arc.write_bytes(bad_raw)
            res = run_verifier(
                *self._archive_args(bad_arc, sha256_hex(bad_raw), bad_exe_sha),
                env_extra=env,
            )
            self.assertNotEqual(res.returncode, 0, f"change={change} unexpectedly passed")

    def test_stable_release_channel_and_prerelease_mismatch(self) -> None:
        stable_ver = "0.2.0"
        raw, exe_sha = build_synthetic_archive(pubkey_b64=self.pub1, version=stable_ver)
        arc_sha = sha256_hex(raw)
        archive = self.dir / "Libravion.app.tar.gz"
        archive.write_bytes(raw)
        env = dict(os.environ, TAURI_SIGNING_PRIVATE_KEY=self.priv1, LIBRAVION_UPDATER_PUBKEY=self.pub1)

        res = run_verifier(*self._archive_args(archive, arc_sha, exe_sha, version=stable_ver), env_extra=env)
        self.assertEqual(res.returncode, 0, res.stderr)

        sums = self.dir / "SHA256SUMS.txt"
        sums.write_text(f"{arc_sha}  Libravion.app.tar.gz\n{exe_sha}  EXECUTABLE_SHA256\n", encoding="utf-8")

        rel_ok = self.dir / "stable-ok.json"
        rel_ok.write_text(json.dumps({
            "draft": True,
            "prerelease": False,
            "tag_name": f"v{stable_ver}",
            "target_commitish": COMMIT,
            "html_url": f"https://github.com/waynewayne893/Libravion/releases/tag/v{stable_ver}",
            "assets": [{"id": 777, "name": "Libravion.app.tar.gz", "digest": f"sha256:{arc_sha}"}],
        }), encoding="utf-8")
        p_ok = run_verifier(
            "check-draft-provenance", "--release-json", str(rel_ok), "--sums-file", str(sums),
            "--version", stable_ver, "--source-sha", COMMIT, "--asset-id", "777",
            "--archive-sha256", arc_sha, "--executable-sha256", exe_sha,
        )
        self.assertEqual(p_ok.returncode, 0, p_ok.stderr)

        rel_bad = self.dir / "stable-bad-pre.json"
        rel_bad.write_text(json.dumps({
            "draft": True,
            "prerelease": True,
            "tag_name": f"v{stable_ver}",
            "target_commitish": COMMIT,
            "html_url": f"https://github.com/waynewayne893/Libravion/releases/tag/v{stable_ver}",
            "assets": [{"id": 777, "name": "Libravion.app.tar.gz", "digest": f"sha256:{arc_sha}"}],
        }), encoding="utf-8")
        p_bad = run_verifier(
            "check-draft-provenance", "--release-json", str(rel_bad), "--sums-file", str(sums),
            "--version", stable_ver, "--source-sha", COMMIT, "--asset-id", "777",
            "--archive-sha256", arc_sha, "--executable-sha256", exe_sha,
        )
        self.assertNotEqual(p_bad.returncode, 0)

        subprocess.run(
            [str(TAURI_BIN), "signer", "sign", "--app-version", stable_ver, str(archive)],
            env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True,
        )
        sig_file = Path(f"{archive}.sig")
        manifest = self.dir / "latest-stable.json"
        subprocess.run(
            [
                "node", str(GEN_MANIFEST), "--channel", "stable", "--version", stable_ver,
                "--commit", COMMIT, "--mac-build", BUILD, "--installer", str(archive),
                "--signature", str(sig_file), "--notes-file", str(REPO / ".github/mac-preview-request.md"), "--output", str(manifest),
            ],
            check=True, stdout=subprocess.DEVNULL,
        )
        m_ok = run_verifier(
            "check-manifest", "--manifest", str(manifest), "--version", stable_ver,
            "--source-sha", COMMIT, "--mac-build", BUILD, "--archive-sha256", arc_sha,
            "--signature-file", str(sig_file),
        )
        self.assertEqual(m_ok.returncode, 0, m_ok.stderr)

        # Negative: preview manifest claimed for stable version
        bad_manifest = self.dir / "latest-bad.json"
        obj = json.loads(manifest.read_text(encoding="utf-8"))
        obj["channel"] = "preview"
        bad_manifest.write_text(json.dumps(obj), encoding="utf-8")
        m_bad = run_verifier(
            "check-manifest", "--manifest", str(bad_manifest), "--version", stable_ver,
            "--source-sha", COMMIT, "--mac-build", BUILD, "--archive-sha256", arc_sha,
            "--signature-file", str(sig_file),
        )
        self.assertNotEqual(m_bad.returncode, 0)

    def test_draft_provenance_negative_cases(self) -> None:
        arc_sha = "d" * 64
        sums = self.dir / "SHA256SUMS.txt"
        sums.write_text(f"{arc_sha}  Libravion.app.tar.gz\n", encoding="utf-8")

        base = {
            "draft": True,
            "prerelease": True,
            "tag_name": f"v{VERSION}",
            "target_commitish": COMMIT,
            "html_url": f"https://github.com/waynewayne893/Libravion/releases/tag/v{VERSION}",
            "assets": [{"id": 99, "name": "Libravion.app.tar.gz", "digest": f"sha256:{arc_sha}"}],
        }
        cases = [
            ("not_draft", {**base, "draft": False}, "99", sums),
            ("wrong_tag", {**base, "tag_name": "v0.2.0-preview.99"}, "99", sums),
            ("wrong_commit", {**base, "target_commitish": "f" * 40}, "99", sums),
            ("wrong_asset_id", base, "100", sums),
            ("wrong_asset_name", {**base, "assets": [{"id": 99, "name": "other.tar.gz"}]}, "99", sums),
            ("wrong_api_digest", {**base, "assets": [{"id": 99, "name": "Libravion.app.tar.gz", "digest": f"sha256:{'e'*64}"}]}, "99", sums),
        ]
        bad_sums = self.dir / "BAD_SUMS.txt"
        bad_sums.write_text(f"{'e'*64}  Libravion.app.tar.gz\n", encoding="utf-8")
        cases.append(("wrong_sums", base, "99", bad_sums))

        for label, rel_obj, aid, sums_path in cases:
            rel_json = self.dir / f"{label}.json"
            rel_json.write_text(json.dumps(rel_obj), encoding="utf-8")
            res = run_verifier(
                "check-draft-provenance",
                "--release-json", str(rel_json),
                "--sums-file", str(sums_path),
                "--version", VERSION,
                "--source-sha", COMMIT,
                "--asset-id", aid,
                "--archive-sha256", arc_sha,
            )
            self.assertNotEqual(res.returncode, 0, f"{label} unexpectedly passed")


if __name__ == "__main__":
    unittest.main()
