#!/usr/bin/env python3
"""Observe unmodified native Libravion windows without substituting Chromium."""
import json
import os
import subprocess
import sys
import time

def window_list(pid=None):
    try:
        import Quartz
    except Exception as exc:
        return {"error": f"Quartz unavailable: {exc}"}
    opts = Quartz.kCGWindowListOptionOnScreenOnly | Quartz.kCGWindowListExcludeDesktopElements
    info = Quartz.CGWindowListCopyWindowInfo(opts, Quartz.kCGNullWindowID) or []
    out = []
    for item in info:
        owner = str(item.get("kCGWindowOwnerName", ""))
        owner_pid = int(item.get("kCGWindowOwnerPID", 0) or 0)
        if pid and owner_pid != pid:
            continue
        if "Libravion" not in owner and owner_pid != pid:
            continue
        out.append({
            "owner": owner,
            "pid": owner_pid,
            "name": str(item.get("kCGWindowName", "")),
            "number": int(item.get("kCGWindowNumber", 0) or 0),
            "bounds": dict(item.get("kCGWindowBounds", {})),
            "layer": int(item.get("kCGWindowLayer", 0) or 0),
            "onscreen": bool(item.get("kCGWindowIsOnscreen", False)),
        })
    return out

def capture(window_id, dest):
    # External capture; may fail closed when TCC screen-recording is denied.
    cmd = ["/usr/sbin/screencapture", "-x", "-l", str(window_id), dest]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    return {
        "cmd": cmd,
        "exit": proc.returncode,
        "stderr": proc.stderr.strip(),
        "exists": os.path.exists(dest),
        "bytes": os.path.getsize(dest) if os.path.exists(dest) else 0,
    }

def pixel_stats(path):
    try:
        from PIL import Image
    except Exception:
        # Fall back to sips + raw sampling via Python stdlib if PNG
        try:
            import struct, zlib
        except Exception as exc:
            return {"error": str(exc)}
        return {"note": "PIL unavailable; screenshot retained for manual inspection"}
    im = Image.open(path).convert("RGB")
    w, h = im.size
    pixels = list(im.getdata())
    n = len(pixels)
    white = sum(1 for r, g, b in pixels if r >= 250 and g >= 250 and b >= 250)
    # sample center
    cx, cy = w // 2, h // 2
    center = im.getpixel((cx, cy))
    return {
        "size": [w, h],
        "white_ratio": round(white / n, 4) if n else None,
        "center_rgb": list(center),
        "near_white": white / n >= 0.98 if n else False,
    }

def main():
    pid = int(sys.argv[1])
    out = sys.argv[2]
    os.makedirs(out, exist_ok=True)
    time.sleep(1.5)
    windows = window_list(pid)
    report = {"pid": pid, "windows": windows, "captures": []}
    if isinstance(windows, list):
        for win in windows:
            dest = os.path.join(out, f"window-{win['number']}.png")
            cap = capture(win["number"], dest)
            if cap["exists"] and cap["bytes"] > 0:
                cap["pixels"] = pixel_stats(dest)
            report["captures"].append(cap)
    with open(os.path.join(out, "observe.json"), "w") as fh:
        json.dump(report, fh, indent=2)
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    main()
