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


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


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


def main() -> int:
    sbom = build_sbom()
    text = json.dumps(sbom, indent=2, ensure_ascii=False) + "\n"
    if "--check" in sys.argv[1:]:
        if not OUT_PATH.is_file():
            print(f"MISSING SBOM: {OUT_PATH}", file=sys.stderr)
            return 1
        existing = OUT_PATH.read_text(encoding="utf-8")
        if existing != text:
            print(
                f"STALE SBOM: {OUT_PATH} differs from regenerated lockfile output",
                file=sys.stderr,
            )
            return 1
        print(
            f"SBOM OK: {len(sbom['components'])} components "
            f"(npm={sbom['metadata']['properties'][2]['value']}, "
            f"cargo={sbom['metadata']['properties'][3]['value']})"
        )
        return 0
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(text, encoding="utf-8")
    print(
        f"WROTE {OUT_PATH.relative_to(REPO)}: {len(sbom['components'])} components"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
