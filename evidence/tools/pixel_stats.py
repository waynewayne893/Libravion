#!/usr/bin/env python3
"""Pixel statistics for a window capture. Read-only.

Reports image size, the share of pure-white pixels (a blank WKWebView is white),
the most common colour and its share, the centre pixel and the number of
distinct colours after quantisation. A hydrated dark-theme UI has a low white
ratio and many colours; a blank window is almost entirely white.

Usage: python3 -I pixel_stats.py <image.png> [--json out.json]
"""
import argparse
import json
import sys
from collections import Counter

from PIL import Image


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--json")
    args = ap.parse_args()
    im = Image.open(args.image).convert("RGB")
    w, h = im.size
    px = list(im.getdata())
    total = len(px)
    white = sum(1 for r, g, b in px if r >= 250 and g >= 250 and b >= 250)
    near_white = sum(1 for r, g, b in px if r >= 240 and g >= 240 and b >= 240)
    quant = Counter((r // 16, g // 16, b // 16) for r, g, b in px)
    top_colour, top_count = quant.most_common(1)[0]
    centre = px[(h // 2) * w + (w // 2)]
    result = {
        "image": args.image.split("/")[-1], "width": w, "height": h, "pixels": total,
        "white_ratio": round(white / total, 4), "near_white_ratio": round(near_white / total, 4),
        "distinct_colours_quantised": len(quant),
        "most_common_colour_quantised": [c * 16 for c in top_colour],
        "most_common_colour_share": round(top_count / total, 4),
        "centre_pixel_rgb": list(centre),
    }
    text = json.dumps(result)
    print(text)
    if args.json:
        with open(args.json, "w") as fh:
            fh.write(text + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
