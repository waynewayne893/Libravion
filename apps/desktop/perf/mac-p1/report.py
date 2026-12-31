"""Create a self-contained local report from validated paired measurements."""
import json
from pathlib import Path
import sys

base = Path(__file__).parent
output = Path(sys.argv[1]).resolve()
report = json.loads((output/"p1-mac-686.json").read_text())
template = (base/"view.html.in").read_text()
assert report["nPairs"] == 8 and report["ids"]["beforeSource"].startswith("eec6827")
data = json.dumps(report, separators=(",",":"), allow_nan=False).replace("<", "\\u003c")
with (output/"Mac-P1-686.html").open("x") as file:
    file.write(template.replace("@@SHA@@",report["ids"]["afterSource"][:7]).replace("@@DATA@@",data))
