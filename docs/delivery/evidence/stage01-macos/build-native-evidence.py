#!/usr/bin/env python3
"""Condense the native WKWebView evidence logs into one reviewable JSON file."""
import json, os, sys

RUN = sys.argv[1]
OUT = sys.argv[2]
LABELS = [
    ("macwk001-legacy", "legacy", "unmodified candidate navigation predicate"),
    ("macwk002-1440", "candidate", "candidate predicate, 1440x820"),
    ("macwk002-1280", "candidate", "candidate predicate, 1280x800"),
    ("macwk002-1024", "candidate", "candidate predicate, 1024x768"),
    ("macwk002-800", "candidate", "candidate predicate, 800x560"),
]

def parse(label, policy, note):
    path = os.path.join(RUN, "native-" + label + ".log")
    lines = open(path, encoding="utf-8", errors="replace").read().splitlines()
    entry = {"run": label, "policy": policy, "note": note, "log": os.path.basename(path)}
    entry["isEntryCheck"] = [l for l in lines if l.startswith("IS_ENTRY_CHECK")]
    entry["pageLoad"] = [l for l in lines if l.startswith("PAGE_LOAD")]
    probes = [l[len("DIAG_PROBE "):] for l in lines
              if l.startswith("DIAG_PROBE ") and not l.startswith("DIAG_PROBE TREE:")]
    trees = [l[len("DIAG_PROBE TREE:"):] for l in lines if l.startswith("DIAG_PROBE TREE:")]
    entry["documentProbes"] = len(probes)
    if probes:
        p = json.loads(probes[-1])
        entry["document"] = {k: p.get(k) for k in (
            "href", "title", "innerW", "innerH", "dpr", "clientW", "scrollW",
            "overflowX", "docNodes", "bodyTextLen", "rootChildren")}
        entry["worstOffenders"] = [
            {"id": o.get("id"), "class": o.get("cls"), "left": o.get("left"),
             "right": o.get("right"), "width": o.get("width"), "flex": o.get("flex"),
             "ancestorChain": o.get("chain")}
            for o in p.get("offenders", [])]
        if p.get("fixProbe"):
            entry["inMemoryFixProbe"] = p["fixProbe"]
    if trees:
        t = json.loads(trees[-1])
        entry["dockGeometry"] = {
            "dock": {k: t["self"].get(k) for k in (
                "left", "right", "width", "clientWidth", "scrollWidth", "cssWidth",
                "paddingLeft", "paddingRight", "boxSizing", "justifyContent", "gap")},
            "children": [{k: c.get(k) for k in (
                "tag", "cls", "left", "right", "width", "clientWidth", "scrollWidth",
                "cssWidth", "flex", "flexShrink", "position")} for c in t.get("children", [])],
            "strip": {k: t["strip"].get(k) for k in (
                "left", "right", "width", "clientWidth", "scrollWidth", "cssWidth",
                "flex", "flexShrink", "gap")} if t.get("strip") else None,
            "stripChildren": [{k: c.get(k) for k in (
                "id", "left", "right", "width", "cssWidth", "flex", "flexShrink")}
                for c in t.get("stripChildren", [])],
        }
    return entry

runs = [parse(*spec) for spec in LABELS]
out = {
    "schema_version": 1,
    "task": "MAC-WK-001 / MAC-WK-002",
    "platform": "macOS arm64, WKWebView 22626, Tauri 2.13.1 / wry 0.58.2",
    "isolation": {
        "LIBRAVION_DATA_ROOT": "private per-run directory under logs/stage01",
        "LIBRAVION_GUI_NO_PROVIDER": "1",
        "providerChildren": 0,
        "realLedgerTouched": False,
    },
    "notes": [
        "The diagnostic build only logs and measures; it never changes a navigation decision.",
        "The legacy policy is the byte-identical baseline predicate from main.rs:699-704.",
        "The candidate policy is the proposed fix under review.",
        "inMemoryFixProbe applies min-width to the chips at runtime only; no source file was edited.",
    ],
    "runs": runs,
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, "w", encoding="utf-8").write(json.dumps(out, ensure_ascii=False, indent=2) + "\n")
print("wrote", OUT, len(runs), "runs")
