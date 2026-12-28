"""Read-only static build check. Outputs counts, never page content."""
import argparse
import json
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, unquote
from xml.etree import ElementTree


class Page(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.images, self.links, self.canonical, self.ids = [], [], [], set()
        self.feed(path.read_text(encoding="utf8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        row = dict(attrs)
        if row.get("id"):
            self.ids.add(row["id"])
        if tag == "img":
            self.images.append(row)
        if tag == "a" and row.get("href"):
            self.links.append(row["href"])
        if tag == "link" and row.get("rel") == "canonical":
            self.canonical.append(row.get("href"))


def check(root, origin, page="/en/projects/"):
    origin = origin.rstrip("/")
    root = root.resolve()
    files = {"/" + f.relative_to(root).as_posix(): f for f in root.rglob("*")
             if f.is_file() and f.resolve().is_relative_to(root)}
    routes = {p[:-10]: Page(f) for p, f in files.items()
              if p.startswith(("/en/", "/zh/")) and p.endswith("/index.html")}
    urls = [n.text for n in ElementTree.parse(files["/sitemap.xml"]).findall("{*}url/{*}loc")]
    doc = routes[page]

    def broken(href):
        if not href:
            return True
        u = urlsplit(urljoin(origin + page, href))
        if (u.scheme, u.netloc) != urlsplit(origin)[:2]:
            return False
        p = unquote(u.path) or "/"
        file = files.get(p + "index.html" if p.endswith("/") else p)
        if not file:
            return True
        return bool(u.fragment and unquote(u.fragment) not in Page(file).ids)

    return dict(routes=len(routes), loc=len(urls), distinct=len(set(urls)),
                sitemap_delta=len(set(urls) ^ {origin + p for p in routes}),
                canonical_mismatch=sum(d.canonical != [origin + p] for p, d in routes.items()),
                images=len(doc.images), blank_alt=sum(not (r.get("alt") or "").strip() for r in doc.images),
                missing_src=sum(broken(r.get("src")) for r in doc.images),
                anchors=len(doc.links), broken_links=sum(map(broken, doc.links)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("dist", type=Path)
    p.add_argument("origin")
    p.add_argument("--expected", type=int, required=True)
    args = p.parse_args()
    result = check(args.dist, args.origin)
    print(json.dumps(result, sort_keys=True))
    raise SystemExit(int(result["routes"] != args.expected or result["loc"] != args.expected or
                         any(result[k] for k in ("sitemap_delta", "canonical_mismatch",
                                                 "blank_alt", "missing_src", "broken_links"))))
