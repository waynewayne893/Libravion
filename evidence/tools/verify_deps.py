#!/usr/bin/env python3
"""Verify dependency artifacts against the committed lockfiles.

Read-only. Two independent checks:

  cargo  every registry package in Cargo.lock has a downloaded .crate in the
         isolated CARGO_HOME whose SHA-256 equals the checksum recorded in
         Cargo.lock (recomputed here, not taken from cargo).
  npm    every package installed under <repo>/node_modules has the version the
         package-lock.json pins. Tarball integrity is enforced by `npm ci`
         itself against the lockfile's sha-512 entries; this reports coverage.

Usage: python3 -I verify_deps.py --repo <clone> --cargo-home <dir> --out <report.json>
"""
import argparse
import datetime
import glob
import hashlib
import json
import os
import sys
import tomllib


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True)
    ap.add_argument("--cargo-home", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()

    report = {"generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    failures = []

    # ---- cargo
    with open(os.path.join(args.repo, "apps/desktop/src-tauri/Cargo.lock"), "rb") as fh:
        lock = tomllib.load(fh)
    crates = []
    for pkg in lock["package"]:
        if "source" not in pkg:
            continue  # the workspace root package itself
        name, version, checksum = pkg["name"], pkg["version"], pkg.get("checksum")
        hits = glob.glob(os.path.join(args.cargo_home, "registry/cache/*", "%s-%s.crate" % (name, version)))
        entry = {"name": name, "version": version, "lock_checksum": checksum, "crate_files": len(hits)}
        if checksum is None:
            entry["status"] = "no-checksum-in-lock"
            failures.append(entry["status"] + ": " + name)
        elif len(hits) != 1:
            entry["status"] = "missing" if not hits else "duplicate"
            failures.append(entry["status"] + ": %s %s" % (name, version))
        else:
            actual = sha256_file(hits[0])
            entry["actual_sha256"] = actual
            entry["status"] = "ok" if actual == checksum else "checksum-mismatch"
            if entry["status"] != "ok":
                failures.append("checksum-mismatch: %s %s" % (name, version))
        crates.append(entry)
    report["cargo"] = {
        "lock_packages_total": len(lock["package"]),
        "registry_packages": len(crates),
        "ok": sum(1 for c in crates if c["status"] == "ok"),
        "failures": [c for c in crates if c["status"] != "ok"],
    }
    report["cargo_sha256_by_package"] = {"%s %s" % (c["name"], c["version"]): c.get("actual_sha256") for c in crates}

    # ---- npm
    with open(os.path.join(args.repo, "package-lock.json"), "r", encoding="utf-8") as fh:
        nlock = json.load(fh)
    pkgs = nlock["packages"]
    results = []
    for key, meta in pkgs.items():
        if key == "":
            continue
        if meta.get("link"):
            continue  # workspace links
        pjson = os.path.join(args.repo, key, "package.json")
        rec = {"path": key, "lock_version": meta.get("version"), "has_integrity": bool(meta.get("integrity"))}
        if not os.path.isfile(pjson):
            rec["status"] = "not-installed"
            # optional platform packages for other OSes are legitimately absent
            rec["optional"] = bool(meta.get("optional"))
            if not rec["optional"]:
                failures.append("not-installed: " + key)
        else:
            with open(pjson, "r", encoding="utf-8") as fh:
                installed = json.load(fh).get("version")
            rec["installed_version"] = installed
            rec["status"] = "ok" if installed == meta.get("version") else "version-mismatch"
            if rec["status"] != "ok":
                failures.append("version-mismatch: %s lock=%s installed=%s" % (key, meta.get("version"), installed))
        results.append(rec)
    report["npm"] = {
        "lockfile_version": nlock.get("lockfileVersion"),
        "lock_entries": len(pkgs) - 1,
        "installed_ok": sum(1 for r in results if r["status"] == "ok"),
        "with_integrity": sum(1 for r in results if r["has_integrity"]),
        "absent_optional": sum(1 for r in results if r["status"] == "not-installed" and r["optional"]),
        "problems": [r for r in results if r["status"] not in ("ok",) and not (r["status"] == "not-installed" and r["optional"])],
    }

    report["failures"] = failures
    report["ok"] = not failures
    with open(args.out, "w") as fh:
        json.dump(report, fh, indent=2, sort_keys=True)
        fh.write("\n")
    print("cargo registry packages: %d ok / %d" % (report["cargo"]["ok"], report["cargo"]["registry_packages"]))
    print("npm lock entries: %d, installed ok: %d, with integrity: %d, absent optional: %d" % (
        report["npm"]["lock_entries"], report["npm"]["installed_ok"], report["npm"]["with_integrity"], report["npm"]["absent_optional"]))
    for f in failures:
        print("FAIL " + f)
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
