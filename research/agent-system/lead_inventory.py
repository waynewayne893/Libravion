"""Count post IDs and adjacent short links in a local Markdown index. Never fetch URLs."""
import json
import re
from pathlib import Path
import sys


def inventory(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    posts = [(i, match[1]) for i, line in enumerate(lines, 1)
             for match in re.finditer(r"https://x\.com/[^/\s]+/status/(\d+)", line)]
    short = [i for i, line in enumerate(lines, 1) if "https://t.co/" in line]
    adjacent = {i+1 for i, _ in posts}
    return dict(post_links=len(posts), distinct_posts=len({key for _, key in posts}),
                short_link_lines=len(short), adjacent_lines=sum(i in adjacent for i in short),
                quote_lines=[i for i,line in enumerate(lines, 1) if "报价" in line],
                followup_lines=[i for i,line in enumerate(lines, 1) if "跟进" in line])


if __name__ == "__main__":
    print(json.dumps(inventory(Path(sys.argv[1]))))
