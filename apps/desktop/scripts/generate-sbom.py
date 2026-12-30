#!/usr/bin/env python3
"""Deterministic CycloneDX 1.5 SBOM generator for Libravion.

Reads locked npm (package-lock.json) and Cargo (apps/desktop/src-tauri/Cargo.lock
via `cargo metadata --format-version 1 --locked --offline`) dependencies using
only the Python standard library. Emits docs/open-source/sbom.cdx.json with
reproducible ordering, PURLs, lockfile SHA-256 provenance, and SPDX licenses.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parents[3]
NPM_LOCK = REPO / "package-lock.json"
CARGO_LOCK = REPO / "apps/desktop/src-tauri/Cargo.lock"
CARGO_MANIFEST = REPO / "apps/desktop/src-tauri/Cargo.toml"
DESKTOP_PKG = REPO / "apps/desktop/package.json"
OUT_PATH = REPO / "docs/open-source/sbom.cdx.json"
PLATFORM_OUT_PATH = REPO / "docs/open-source/platform-distribution-sbom.json"
TARGET_PLATFORMS = (
    ("macos-arm64", "aarch64-apple-darwin"),
    ("windows-x64", "x86_64-pc-windows-msvc"),
)
BUNDLED_NOTICE_FILES = (
    "LICENSE",
    "NOTICE",
    "THIRD_PARTY_NOTICES.md",
    "ACKNOWLEDGEMENTS.md",
    "licenses/KATEX-MIT-LICENSE.txt",
    "licenses/KATEX-FONTS-SIL-OFL-1.1.txt",
    "licenses/RUNTIME-FRONTEND-LICENSES.txt",
    "licenses/PLATFORM-BINDINGS-LICENSES.txt",
)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def npm_purl(name: str, version: str) -> str:
    if name.startswith("@"):
        scope, pkg = name.split("/", 1)
        return f"pkg:npm/%40{scope[1:]}/{pkg}@{version}"
    return f"pkg:npm/{name}@{version}"


def cargo_purl(name: str, version: str) -> str:
    return f"pkg:cargo/{name}@{version}"


def license_entry(expr: str | None) -> list[dict[str, Any]]:
    if not expr or not expr.strip():
        return []
    return [{"expression": expr.strip()}]


def collect_npm_components() -> list[dict[str, Any]]:
    lock = json.loads(NPM_LOCK.read_text(encoding="utf-8"))
    direct_pkg = json.loads(DESKTOP_PKG.read_text(encoding="utf-8"))
    direct_runtime = set(direct_pkg.get("dependencies", {}).keys())
    direct_dev = set(direct_pkg.get("devDependencies", {}).keys())

    seen: dict[str, dict[str, Any]] = {}
    for path_key, info in sorted(lock.get("packages", {}).items()):
        if not path_key.startswith("node_modules/"):
            continue
        if info.get("link"):
            continue
        version = info.get("version")
        if not version:
            continue
        # Extract package name from nested node_modules/... paths.
        name = path_key.rsplit("node_modules/", 1)[-1]
        bom_ref = f"npm:{name}@{version}"
        if bom_ref in seen:
            continue
        scope = "required"
        if info.get("optional"):
            scope = "optional"
        elif info.get("dev") and name not in direct_runtime:
            scope = "excluded"
        comp: dict[str, Any] = {
            "type": "library",
            "bom-ref": bom_ref,
            "name": name,
            "version": version,
            "purl": npm_purl(name, version),
            "scope": scope,
            "properties": [
                {"name": "libravion:ecosystem", "value": "npm"},
                {
                    "name": "libravion:relation",
                    "value": "direct-runtime"
                    if name in direct_runtime
                    else ("direct-dev" if name in direct_dev else "transitive"),
                },
            ],
        }
        lic = info.get("license")
        if isinstance(lic, str) and lic.strip():
            comp["licenses"] = license_entry(lic)
        integrity = info.get("integrity")
        if isinstance(integrity, str) and integrity.startswith("sha512-"):
            comp["properties"].append(
                {"name": "libravion:npm-integrity", "value": integrity}
            )
        seen[bom_ref] = comp
    return [seen[k] for k in sorted(seen)]


def collect_cargo_components() -> list[dict[str, Any]]:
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
    manifest_text = CARGO_MANIFEST.read_text(encoding="utf-8")

    # Simple detection of direct runtime crates declared in Cargo.toml.
    direct_runtime: set[str] = set()
    section = ""
    for line in manifest_text.splitlines():
        s = line.strip()
        if s.startswith("[") and s.endswith("]"):
            section = s
            continue
        if not s or s.startswith("#") or "=" not in s:
            continue
        if section in ("[dependencies]",) or section.endswith(".dependencies]"):
            if "dev-dependencies" not in section:
                direct_runtime.add(s.split("=", 1)[0].strip())

    seen: dict[str, dict[str, Any]] = {}
    for pkg in meta.get("packages", []):
        name = pkg["name"]
        version = pkg["version"]
        if name == "libravion":
            continue
        bom_ref = f"cargo:{name}@{version}"
        if bom_ref in seen:
            continue
        comp: dict[str, Any] = {
            "type": "library",
            "bom-ref": bom_ref,
            "name": name,
            "version": version,
            "purl": cargo_purl(name, version),
            "scope": "required",
            "properties": [
                {"name": "libravion:ecosystem", "value": "cargo"},
                {
                    "name": "libravion:relation",
                    "value": "direct-runtime"
                    if name in direct_runtime
                    else "transitive",
                },
            ],
        }
        lic = pkg.get("license")
        if isinstance(lic, str) and lic.strip():
            comp["licenses"] = license_entry(lic)
        repo = pkg.get("repository")
        if isinstance(repo, str) and repo.strip():
            comp["externalReferences"] = [{"type": "vcs", "url": repo.strip()}]
        seen[bom_ref] = comp
    return [seen[k] for k in sorted(seen)]


def build_sbom() -> dict[str, Any]:
    app_pkg = json.loads(DESKTOP_PKG.read_text(encoding="utf-8"))
    tauri_conf = json.loads(
        (REPO / "apps/desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8")
    )
    npm_components = collect_npm_components()
    cargo_components = collect_cargo_components()
    return {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": "urn:uuid:00000000-0000-4000-8000-000000000049",
        "version": 1,
        "metadata": {
            "component": {
                "type": "application",
                "bom-ref": "libravion-desktop",
                "name": "Libravion",
                "version": tauri_conf.get("version", "0.0.0"),
                "description": "Desktop-first personal AI workbench (deterministic lockfile SBOM)",
            },
            "properties": [
                {
                    "name": "libravion:package-lock-sha256",
                    "value": sha256_file(NPM_LOCK),
                },
                {
                    "name": "libravion:cargo-lock-sha256",
                    "value": sha256_file(CARGO_LOCK),
                },
                {
                    "name": "libravion:npm-component-count",
                    "value": str(len(npm_components)),
                },
                {
                    "name": "libravion:cargo-component-count",
                    "value": str(len(cargo_components)),
                },
                {
                    "name": "libravion:desktop-runtime-deps",
                    "value": str(len(app_pkg.get("dependencies", {}))),
                },
            ],
        },
        "components": npm_components + cargo_components,
    }


def collect_platform_cargo_runtime(triple: str) -> list[dict[str, str]]:
    raw = subprocess.check_output(
        [
            "cargo",
            "metadata",
            "--format-version",
            "1",
            "--locked",
            "--offline",
            "--filter-platform",
            triple,
            "--manifest-path",
            str(CARGO_MANIFEST),
        ],
        text=True,
        encoding="utf-8",
    )
    meta = json.loads(raw)
    resolve = meta.get("resolve") or {}
    pkgs = {p["id"]: p for p in meta.get("packages", [])}
    nodes = {n["id"]: n for n in resolve.get("nodes", [])}
    root_id = resolve.get("root")
    if not root_id or root_id not in nodes:
        raise RuntimeError(f"Missing cargo resolve root for {triple}")
    # Traverse only normal/build runtime edges (exclude dev-dependencies).
    seen: set[str] = set()
    stack = [root_id]
    while stack:
        nid = stack.pop()
        if nid in seen:
            continue
        seen.add(nid)
        for dep in nodes[nid].get("deps", []):
            kinds = dep.get("dep_kinds") or []
            if any(k.get("kind") in (None, "build") for k in kinds):
                stack.append(dep["pkg"])
    out: dict[str, dict[str, str]] = {}
    for pid in seen:
        pkg = pkgs[pid]
        if pkg["name"] == "libravion":
            continue
        key = f"{pkg['name']}@{pkg['version']}"
        out[key] = {
            "name": pkg["name"],
            "version": pkg["version"],
            "license": (pkg.get("license") or "").strip(),
        }
    return [out[k] for k in sorted(out)]


def collect_npm_runtime_closure() -> list[dict[str, str]]:
    lock = json.loads(NPM_LOCK.read_text(encoding="utf-8"))
    packages = lock.get("packages", {})
    direct_pkg = json.loads(DESKTOP_PKG.read_text(encoding="utf-8"))
    root_deps = list(direct_pkg.get("dependencies", {}).keys())

    def resolve_key(name: str, from_key: str) -> str | None:
        # Walk up node_modules nesting from from_key.
        parts = from_key.split("/") if from_key else []
        while True:
            prefix = "/".join(parts)
            cand = f"{prefix}/node_modules/{name}" if prefix else f"node_modules/{name}"
            if cand in packages:
                return cand
            if "node_modules" not in parts:
                break
            idx = len(parts) - 1 - parts[::-1].index("node_modules")
            parts = parts[:idx]
        top = f"node_modules/{name}"
        return top if top in packages else None

    seen_keys: set[str] = set()
    queue: list[tuple[str, str]] = [(name, "apps/desktop") for name in root_deps]
    while queue:
        name, parent = queue.pop()
        key = resolve_key(name, parent)
        if not key or key in seen_keys:
            continue
        seen_keys.add(key)
        info = packages[key]
        for field in ("dependencies", "optionalDependencies"):
            for dep_name in (info.get(field) or {}).keys():
                queue.append((dep_name, key))

    out: dict[str, dict[str, str]] = {}
    for key in seen_keys:
        info = packages[key]
        ver = info.get("version")
        if not ver or info.get("link"):
            continue
        name = key.rsplit("node_modules/", 1)[-1]
        ref = f"{name}@{ver}"
        out[ref] = {
            "name": name,
            "version": ver,
            "license": (info.get("license") or "").strip(),
        }
    return [out[k] for k in sorted(out)]


def build_platform_distribution_sbom(sbom_text: str) -> dict[str, Any]:
    tauri_conf = json.loads(
        (REPO / "apps/desktop/src-tauri/tauri.conf.json").read_text(encoding="utf-8")
    )
    cargo_targets: dict[str, Any] = {}
    for label, triple in TARGET_PLATFORMS:
        crates = collect_platform_cargo_runtime(triple)
        cargo_targets[label] = {
            "targetTriple": triple,
            "cargoRuntimePackageCount": len(crates),
            "cargoRuntimePackages": crates,
        }
    npm_runtime = collect_npm_runtime_closure()
    notice_hashes = {
        rel: sha256_file(REPO / rel) for rel in BUNDLED_NOTICE_FILES
    }
    return {
        "schemaVersion": 1,
        "product": "Libravion",
        "version": tauri_conf.get("version", "0.0.0"),
        "lockfiles": {
            "packageLockSha256": sha256_file(NPM_LOCK),
            "cargoLockSha256": sha256_file(CARGO_LOCK),
            "cycloneDxSbomPath": "docs/open-source/sbom.cdx.json",
            "cycloneDxSbomSha256": hashlib.sha256(sbom_text.encode("utf-8")).hexdigest(),
        },
        "bundledNoticesSha256": notice_hashes,
        "frontendRuntime": {
            "packageCount": len(npm_runtime),
            "packages": npm_runtime,
            "bundledFonts": {
                "source": "katex@0.19.4",
                "format": "woff2",
                "count": 20,
                "standaloneAssets": 19,
                "cssInlinedAssets": 1,
                "license": "SIL-OFL-1.1",
            },
        },
        "targets": cargo_targets,
        "systemRuntimeDependenciesNotRedistributed": [
            "Apple WebKit / macOS System Frameworks (macos-arm64)",
            "Microsoft Edge WebView2 Runtime (windows-x64)",
        ],
        "externalUserLocalAgentsNotBundled": {
            "vendorPackageBundled": False,
            "agents": [
                "Codex CLI",
                "Antigravity CLI",
                "DeepSeek Harness",
                "MiniMax Code",
                "Grok Build",
            ],
        },
    }


def main() -> int:
    sbom = build_sbom()
    text = json.dumps(sbom, indent=2, ensure_ascii=False) + "\n"
    plat_sbom = build_platform_distribution_sbom(text)
    plat_text = json.dumps(plat_sbom, indent=2, ensure_ascii=False) + "\n"
    if "--check" in sys.argv[1:]:
        if not OUT_PATH.is_file():
            print(f"MISSING SBOM: {OUT_PATH}", file=sys.stderr)
            return 1
        existing = OUT_PATH.read_text(encoding="utf-8").replace("\r\n", "\n")
        if existing != text:
            print(
                f"STALE SBOM: {OUT_PATH} differs from regenerated lockfile output",
                file=sys.stderr,
            )
            return 1
        if not PLATFORM_OUT_PATH.is_file():
            print(f"MISSING PLATFORM SBOM: {PLATFORM_OUT_PATH}", file=sys.stderr)
            return 1
        existing_plat = PLATFORM_OUT_PATH.read_text(encoding="utf-8").replace("\r\n", "\n")
        if existing_plat != plat_text:
            print(
                f"STALE PLATFORM SBOM: {PLATFORM_OUT_PATH} differs from regenerated output",
                file=sys.stderr,
            )
            return 1
        print(
            f"SBOM OK: {len(sbom['components'])} components "
            f"(npm={sbom['metadata']['properties'][2]['value']}, "
            f"cargo={sbom['metadata']['properties'][3]['value']}); "
            f"platform-dist npm_runtime={plat_sbom['frontendRuntime']['packageCount']}, "
            f"macos={plat_sbom['targets']['macos-arm64']['cargoRuntimePackageCount']}, "
            f"windows={plat_sbom['targets']['windows-x64']['cargoRuntimePackageCount']}"
        )
        return 0
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(text, encoding="utf-8")
    PLATFORM_OUT_PATH.write_text(plat_text, encoding="utf-8")
    print(
        f"WROTE {OUT_PATH.relative_to(REPO)}: {len(sbom['components'])} components; "
        f"WROTE {PLATFORM_OUT_PATH.relative_to(REPO)}: "
        f"npm_runtime={plat_sbom['frontendRuntime']['packageCount']}, "
        f"macos={plat_sbom['targets']['macos-arm64']['cargoRuntimePackageCount']}, "
        f"windows={plat_sbom['targets']['windows-x64']['cargoRuntimePackageCount']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
