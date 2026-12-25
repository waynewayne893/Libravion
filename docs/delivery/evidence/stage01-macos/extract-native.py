#!/usr/bin/env python3
"""Compact extractor for the native WKWebView evidence logs (MAC-WK-001/002)."""
import json, os, sys

RUN = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
KEYS = ("href", "title", "innerW", "innerH", "dpr", "clientW", "scrollW", "overflowX",
        "docNodes", "bodyTextLen", "rootChildren")

def parse(path):
    out = {"file": os.path.basename(path)}
    lines = open(path, encoding="utf-8", errors="replace").read().splitlines()
    out["isEntry"] = [l for l in lines if l.startswith("IS_ENTRY_CHECK")]
    out["pageLoad"] = [l for l in lines if l.startswith("PAGE_LOAD")]
    probes = [l[len("DIAG_PROBE "):] for l in lines if l.startswith("DIAG_PROBE ") and not l.startswith("DIAG_PROBE TREE:")]
    trees = [l[len("DIAG_PROBE TREE:"):] for l in lines if l.startswith("DIAG_PROBE TREE:")]
    out["probeCount"] = len(probes)
    out["treeCount"] = len(trees)
    if probes:
        p = json.loads(probes[-1])
        out["last"] = {k: p.get(k) for k in KEYS}
        out["offenders"] = [
            {"id": o.get("id"), "cls": o.get("cls"), "left": o.get("left"), "right": o.get("right"),
             "w": o.get("width"), "pos": o.get("position"), "flex": o.get("flex")}
            for o in p.get("offenders", [])
        ]
    if trees:
        t = json.loads(trees[-1])
        out["dock"] = {
            "self": {k: t["self"].get(k) for k in ("left","right","width","clientWidth","scrollWidth","cssWidth","paddingLeft","paddingRight","boxSizing","justifyContent","gap","display","position")},
            "children": [{k: c.get(k) for k in ("tag","cls","left","right","width","clientWidth","scrollWidth","cssWidth","flex","flexBasis","flexShrink","marginLeft","marginRight","position","boxSizing","justifyContent")} for c in t.get("children", [])],
            "strip": {k: t["strip"].get(k) for k in ("left","right","width","clientWidth","scrollWidth","cssWidth","flex","flexBasis","flexShrink","marginLeft","marginRight","position","boxSizing","gap")} if t.get("strip") else None,
            "stripChildren": [{k: c.get(k) for k in ("id","cls","left","right","width","offsetLeft","cssWidth","flex","flexBasis","flexShrink","position")} for c in t.get("stripChildren", [])],
            "profile": {k: t["profile"].get(k) for k in ("left","right","width","cssWidth","flex","flexBasis","marginLeft","marginRight","position")} if t.get("profile") else None,
        }
    return out

names = sys.argv[2:] or sorted(f for f in os.listdir(RUN) if f.startswith("native-") and f.endswith(".log"))
print(json.dumps([parse(os.path.join(RUN, n)) for n in names], ensure_ascii=False, indent=1))
