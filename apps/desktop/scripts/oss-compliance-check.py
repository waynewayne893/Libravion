#!/usr/bin/env python3
"""Automated open-source license, attribution, SBOM, and packaging gate.

Checks:
1. Every locked npm and Cargo dependency has an approved permissive license
   (or a dual/tri-license expression offering MIT, Apache-2.0, BSD, ISC, Zlib,
   0BSD, CC0-1.0, or Unlicense). Hard-fails on copyleft-only/AGPL/SSPL/GPL.
2. Every direct runtime dependency in apps/desktop/package.json and
   apps/desktop/src-tauri/Cargo.toml is registered in
   docs/open-source/INTEGRATION-REGISTER.md and THIRD_PARTY_NOTICES.md.
3. Every direct runtime npm dependency has its verbatim license marker in
   licenses/RUNTIME-FRONTEND-LICENSES.txt or licenses/KATEX-MIT-LICENSE.txt.
4. README.md, docs/README.md, and ACKNOWLEDGEMENTS.md all carry the open-source
   acknowledgements section with no unverified candidates claimed as integrated.
5. docs/open-source/sbom.cdx.json is synchronized with package-lock.json and
   Cargo.lock hashes.
6. Adapted/ported source files retain explicit upstream attribution comments.
"""

from __future__ import annotations

import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
NPM_LOCK = REPO / "package-lock.json"
CARGO_LOCK = REPO / "apps/desktop/src-tauri/Cargo.lock"
CARGO_MANIFEST = REPO / "apps/desktop/src-tauri/Cargo.toml"
DESKTOP_PKG = REPO / "apps/desktop/package.json"
REGISTER = REPO / "docs/open-source/INTEGRATION-REGISTER.md"
REUSE_MAP = REPO / "docs/open-source/REUSE-MAP.md"
NOTICES = REPO / "THIRD_PARTY_NOTICES.md"
ACK = REPO / "ACKNOWLEDGEMENTS.md"
README = REPO / "README.md"
DOCS_README = REPO / "docs/README.md"
ROOT_LICENSE = REPO / "LICENSE"
ROOT_NOTICE = REPO / "NOTICE"
RUNTIME_LIC = REPO / "licenses/RUNTIME-FRONTEND-LICENSES.txt"
KATEX_LIC = REPO / "licenses/KATEX-MIT-LICENSE.txt"
KATEX_OFL = REPO / "licenses/KATEX-FONTS-SIL-OFL-1.1.txt"
PLATFORM_LIC = REPO / "licenses/PLATFORM-BINDINGS-LICENSES.txt"
SBOM = REPO / "docs/open-source/sbom.cdx.json"
PLATFORM_SBOM = REPO / "docs/open-source/platform-distribution-sbom.json"

PERMISSIVE_TOKENS = (
    "MIT",
    "APACHE-2.0",
    "APACHE",
    "ISC",
    "BSD-2-CLAUSE",
    "BSD-3-CLAUSE",
    "ZLIB",
    "UNLICENSE",
    "CC0-1.0",
    "0BSD",
    "MIT-0",
    "UNICODE-3.0",
    "UNICODE-DFS-2016",
    "OFL-1.1",
    "BSL-1.0",
    "MPL-2.0",  # Pre-existing transitive crates only; flagged separately if direct.
)
FORBIDDEN_SOLE_TOKENS = ("GPL", "AGPL", "SSPL", "EUPL", "BUSL", "PROPRIETARY")

ATTRIBUTION_CHECKS = [
    ("apps/desktop/src/markdownHighlight.ts", ("lowlight", "highlight.js")),
    ("apps/desktop/src/components/DiffViewer.tsx", ("diff2html",)),
    ("apps/desktop/src/workflow/TopologyGraph.tsx", ("@xyflow/react", "@dagrejs/dagre")),
    ("apps/desktop/src/sessionSearch.ts", ("MiniSearch",)),
    ("apps/desktop/src-tauri/src/project_git/source_search.rs", ("ripgrep", "grep_searcher")),
    ("apps/desktop/src-tauri/src/agent_adapter/acp_schema.rs", ("agentclientprotocol/agent-client-protocol",)),
    ("apps/desktop/src-tauri/src/skill_frontmatter.rs", ("serde_yaml_ng",)),
    ("apps/desktop/src-tauri/src/github_cli.rs", ("gix-discover", "cli/cli")),
    ("apps/desktop/src-tauri/src/diagnostics.rs", ("tracing", "FTS5")),
]


def is_allowed_license(expr: str, *, allow_mpl: bool = True) -> bool:
    if not expr or not expr.strip():
        return False
    upper = expr.upper()
    # Dual/tri-licensed expressions with OR allow electing a permissive option.
    options = [part.strip() for part in re.split(r"\bOR\b|/", upper) if part.strip()]
    for opt in options:
        if any(bad in opt for bad in FORBIDDEN_SOLE_TOKENS):
            continue
        if opt == "MPL-2.0" and not allow_mpl:
            continue
        if any(ok in opt for ok in PERMISSIVE_TOKENS):
            return True
    return False


def direct_cargo_deps() -> list[str]:
    deps: list[str] = []
    section = ""
    for line in CARGO_MANIFEST.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if s.startswith("[") and s.endswith("]"):
            section = s
            continue
        if not s or s.startswith("#") or "=" not in s:
            continue
        if section == "[dependencies]" or (
            section.endswith(".dependencies]") and "dev-dependencies" not in section
        ):
            name = s.split("=", 1)[0].strip()
            if name not in deps:
                deps.append(name)
    return sorted(deps)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def run_checks() -> list[str]:
    errors: list[str] = []

    # 1. Check required files exist.
    for path in (
        ROOT_LICENSE,
        ROOT_NOTICE,
        REGISTER,
        REUSE_MAP,
        NOTICES,
        ACK,
        README,
        DOCS_README,
        RUNTIME_LIC,
        KATEX_LIC,
        KATEX_OFL,
        PLATFORM_LIC,
        SBOM,
        PLATFORM_SBOM,
    ):
        if not path.is_file():
            errors.append(f"Missing required compliance file: {path.relative_to(REPO)}")
    if errors:
        return errors

    root_license_text = ROOT_LICENSE.read_text(encoding="utf-8")
    root_notice_text = ROOT_NOTICE.read_text(encoding="utf-8")
    platform_lic_text = PLATFORM_LIC.read_text(encoding="utf-8")
    if "Apache License" not in root_license_text or "Version 2.0" not in root_license_text:
        errors.append("Root LICENSE missing Apache License Version 2.0 text")
    if "Copyright 2026 Brant Wayne" not in root_notice_text:
        errors.append("Root NOTICE missing Libravion copyright attribution")
    for marker in (
        "objc2-app-kit",
        "objc2-foundation",
        "webview2-com",
        "Bill Avery",
        "Mads Marquart",
        "minisign-verify",
        "Frank Denis",
        "Graydon Hoare",
        "Mozilla Foundation",
        "tracing-core",
        "Tokio Contributors",
    ):
        if marker not in platform_lic_text:
            errors.append(
                f"PLATFORM-BINDINGS-LICENSES.txt missing required attribution marker: {marker}"
            )

    register_text = REGISTER.read_text(encoding="utf-8")
    notices_text = NOTICES.read_text(encoding="utf-8")
    runtime_lic_text = RUNTIME_LIC.read_text(encoding="utf-8")
    for stale in ("evaluation-only", "not shipped in apps/desktop/dist"):
        if stale in runtime_lic_text:
            errors.append(
                f"RUNTIME-FRONTEND-LICENSES.txt contains stale inaccurate marker: {stale!r}"
            )
    for marker in ("webkid GmbH", "Chris Pettitt", "Paul Henschel", "Mike Bostock"):
        if marker not in runtime_lic_text:
            errors.append(
                f"RUNTIME-FRONTEND-LICENSES.txt missing required attribution marker: {marker}"
            )
    katex_lic_text = KATEX_LIC.read_text(encoding="utf-8")
    readme_text = README.read_text(encoding="utf-8")
    docs_readme_text = DOCS_README.read_text(encoding="utf-8")
    ack_text = ACK.read_text(encoding="utf-8")

    # 2. npm lockfile SPDX license check.
    npm_lock = json.loads(NPM_LOCK.read_text(encoding="utf-8"))
    desktop_pkg = json.loads(DESKTOP_PKG.read_text(encoding="utf-8"))
    direct_npm = sorted(desktop_pkg.get("dependencies", {}).keys())

    for pkg_key, info in sorted(npm_lock.get("packages", {}).items()):
        if not pkg_key.startswith("node_modules/") or info.get("link"):
            continue
        name = pkg_key.rsplit("node_modules/", 1)[-1]
        lic = info.get("license", "")
        if not is_allowed_license(lic, allow_mpl=(name not in direct_npm)):
            errors.append(
                f"Disallowed or missing npm license: {name}@{info.get('version')} -> {lic!r}"
            )

    # 3. Direct runtime npm registration + verbatim license text check.
    for name in direct_npm:
        ver_spec = desktop_pkg["dependencies"][name]
        if f"`{name}`" not in register_text and name not in register_text:
            errors.append(f"Direct npm dep missing from INTEGRATION-REGISTER.md: {name}")
        if f"`{name}`" not in notices_text and name not in notices_text:
            errors.append(f"Direct npm dep missing from THIRD_PARTY_NOTICES.md: {name}")
        if name == "katex":
            if "Khan Academy" not in katex_lic_text:
                errors.append("katex license text missing Khan Academy attribution")
        else:
            if name not in runtime_lic_text:
                errors.append(
                    f"Direct runtime npm dep missing verbatim license section in RUNTIME-FRONTEND-LICENSES.txt: {name} ({ver_spec})"
                )

    # 4. Cargo lockfile SPDX license check via offline cargo metadata.
    raw = subprocess.check_output(
        [
            "cargo",
            "metadata",
            "--format-version",
            "1",
            "--locked",
            "--offline",
            "--manifest-path",
            str(CARGO_MANIFEST),
        ],
        text=True,
        encoding="utf-8",
    )
    meta = json.loads(raw)
    direct_cargo = direct_cargo_deps()
    direct_cargo_set = set(direct_cargo)
    for pkg in meta.get("packages", []):
        name = pkg["name"]
        if name == "libravion":
            continue
        lic = pkg.get("license") or ""
        if not is_allowed_license(lic, allow_mpl=(name not in direct_cargo_set)):
            errors.append(
                f"Disallowed or missing Cargo license: {name}@{pkg['version']} -> {lic!r}"
            )

    for name in direct_cargo:
        if f"`{name}`" not in register_text and name not in register_text:
            errors.append(f"Direct Cargo dep missing from INTEGRATION-REGISTER.md: {name}")
        if f"`{name}`" not in notices_text and name not in notices_text:
            errors.append(f"Direct Cargo dep missing from THIRD_PARTY_NOTICES.md: {name}")

    # 5. SBOM lockfile hash synchronization.
    sbom = json.loads(SBOM.read_text(encoding="utf-8"))
    if sbom.get("bomFormat") != "CycloneDX" or sbom.get("specVersion") != "1.5":
        errors.append("SBOM is not CycloneDX 1.5")
    props = {p["name"]: p["value"] for p in sbom.get("metadata", {}).get("properties", [])}
    if props.get("libravion:package-lock-sha256") != sha256_file(NPM_LOCK):
        errors.append("SBOM package-lock.json SHA-256 is stale; re-run generate-sbom.py")
    if props.get("libravion:cargo-lock-sha256") != sha256_file(CARGO_LOCK):
        errors.append("SBOM Cargo.lock SHA-256 is stale; re-run generate-sbom.py")

    plat_sbom = json.loads(PLATFORM_SBOM.read_text(encoding="utf-8"))
    lockfiles = plat_sbom.get("lockfiles", {})
    if lockfiles.get("packageLockSha256") != sha256_file(NPM_LOCK):
        errors.append("platform-distribution-sbom.json package-lock.json SHA-256 is stale")
    if lockfiles.get("cargoLockSha256") != sha256_file(CARGO_LOCK):
        errors.append("platform-distribution-sbom.json Cargo.lock SHA-256 is stale")
    if lockfiles.get("cycloneDxSbomSha256") != sha256_file(SBOM):
        errors.append("platform-distribution-sbom.json sbom.cdx.json SHA-256 is stale")
    for rel, expected_hash in (plat_sbom.get("bundledNoticesSha256") or {}).items():
        if sha256_file(REPO / rel) != expected_hash:
            errors.append(f"platform-distribution-sbom.json hash mismatch for {rel}")

    # 6. Public Acknowledgements parity check.
    if "Acknowledgements" not in readme_text or "开源致谢" not in readme_text:
        errors.append("README.md missing Acknowledgements / 开源致谢 section")
    if "ACKNOWLEDGEMENTS.md" not in docs_readme_text:
        errors.append("docs/README.md missing link to ACKNOWLEDGEMENTS.md")
    if "not an endorsement" not in ack_text.lower() and "vendor endorsement" not in ack_text.lower():
        errors.append("ACKNOWLEDGEMENTS.md missing non-endorsement disclaimer")

    # 7. Ensure unadopted candidates are not falsely listed as integrated in README.md.
    readme_ack_idx = readme_text.find("开源致谢")
    if readme_ack_idx >= 0:
        ack_section = readme_text[readme_ack_idx:]
        for unadopted in ("Open-WebUI", "Monaco Editor", "AutoGen", "LangGraph", "PowerContext"):
            if unadopted.lower() in ack_section.lower():
                errors.append(
                    f"README Acknowledgements section mentions unadopted candidate as integrated: {unadopted}"
                )

    # 8. Adapted source attribution header preservation.
    for rel_path, markers in ATTRIBUTION_CHECKS:
        full = REPO / rel_path
        if not full.is_file():
            errors.append(f"Expected adapted source file missing: {rel_path}")
            continue
        content = full.read_text(encoding="utf-8")
        for marker in markers:
            if marker not in content:
                errors.append(f"Attribution marker {marker!r} missing from {rel_path}")

    return errors


def main() -> int:
    errors = run_checks()
    if errors:
        print(f"OSS COMPLIANCE CHECK FAILED ({len(errors)} issue(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print("OSS COMPLIANCE CHECK PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
