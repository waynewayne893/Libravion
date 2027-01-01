"""P3 reuses the frozen P1 pair and the P2 checks, including both cohorts."""
import hashlib
import json
from math import isfinite
from pathlib import Path
import plistlib
from statistics import median
import subprocess
import sys

import attempts
from p3pair import BASE, HERE, ID, P2, verify

sys.path.insert(0, str(P2))  # P1 and P2 both have a report.py.
import detail
import history
import idle
import overlap
import repeat
import report
import rich
import viewport

PRIMARY = "p3"
EXTRAS = {
    "idle": (idle, 3), "control": (idle, 3), "history": (history, 8),
    "repeat": (repeat, 3), "rich": (rich, 3), "overlap": (overlap, 3),
    **{key: (viewport, 3) for key in viewport.PANELS},
}


def check_bundles(folder, candidate):
    assert len(candidate) == 40 and candidate != BASE
    assert all(c in "0123456789abcdef" for c in candidate)
    subprocess.run(["git", "merge-base", "--is-ancestor", BASE, candidate], cwd=HERE, check=True)
    for role, sha in (("before", BASE), ("after", candidate)):
        bundle = folder/role/"Libravion.app"
        meta = plistlib.loads((bundle/"Contents/Info.plist").read_bytes())
        assert meta["OfflineBenchmarkOnly"] is True and meta["CFBundleIdentifier"] == ID + role
        assert meta["LibravionSourceCommit"] == sha and meta["CFBundleVersion"] == "686"
        verify.signed_program(bundle)


def record(path, data):
    if path.exists():
        assert json.loads(path.read_text()) == data, path.name
    else:
        with path.open("x") as f:
            json.dump(data, f, indent=2, allow_nan=False)
            f.write("\n")


def supplement(folder, key, resume):
    module, count = EXTRAS[key]
    if module is viewport:
        script = module.scenario(key)
    else:
        script = module.control_scenario() if key == "control" else module.scenario()
    idle.capture(folder, count, key, script, resume)
    options = dict(baseline=BASE) if key == "rich" else dict(primary=PRIMARY)
    if key == "control":
        options["control"] = True
    if module is viewport:
        options["key"] = key
    result = module.summarize(folder, count, **options)
    record(folder/(key+"-mac-686.json"), result)
    print(key, result.get("stats", result.get("medians")))


def stability(data):
    # Use per-trial unrounded gate values from the raw process counters.
    groups = [data["trials"], data["replica"]["trials"]]
    groups.append(groups[0] + groups[1])
    assert [len(rows) for rows in groups] == [8, 8, 16]
    def cell(rows, version):
        values = [r[version] for r in rows]
        assert all(t["verified"] == {"chunks": 1360, "turns": 512} for t in values)
        return dict(pairs=len(values),
                    passed=1 + sum(median(r[k] for r in values) <= cap for k, cap in verify.LIMIT.items()),
                    hits={k: sum(r[k] <= cap for r in values) for k, cap in verify.LIMIT.items()},
                    together=sum(all(r[k] <= cap for k, cap in verify.LIMIT.items()) for r in values),
                    load=median(r["hostOneMinuteLoad"] for r in values))
    return [{v: cell(rows, v) for v in ("before", "after")} for rows in groups]


def reliability_panel(data):
    def column(version, row):
        info = row[version]
        return (f'<td>{info["together"]}/{info["pairs"]}</td>'
                f'<td>{info["hits"]["idleCpuPct"]}/{info["pairs"]}</td>'
                f'<td>{info["load"]:.1f}</td>')
    rows = "".join(f'<tr><td>{label}</td>{column("before",r)}{column("after",r)}</tr>'
                   for label, r in zip(("首测", "复测", "合看"), stability(data)))
    manual = data["overlap"]["stats"]
    both = data["trials"] + data["replica"]["trials"]
    def paired(field, title, unit, digits):
        a, b = ([t[v][field] for t in both] for v in ("before", "after"))
        return (f"<tr><td>{title}（{unit}）</td>"
                f"<td>{median(a):.{digits}f}</td><td>{median(b):.{digits}f}</td>"
                f"<td>{max(a):.{digits}f}</td><td>{max(b):.{digits}f}</td>"
                f"<td>{sum(y < x for x, y in zip(a, b))}/{len(both)}</td></tr>")
    priorities = "".join(paired(*args) for args in (
        ("idleCpuPct", "空闲 CPU", "%", 3),
        ("historyPeakMiB", "完整回看峰值", "MiB", 2),
        ("burstPeakMiB", "密集输出峰值", "MiB", 2),
        ("historyCheckedMs", "查找和完整核验", "ms", 1),
        ("activeMs", "操作合计", "ms", 1),
    ))
    return f"""<section class="card" id="reliability"><h2>每组同时达标情况</h2>
<div class="scroll"><table><thead><tr><th>轮次</th>
<th>P2 六项</th><th>P2 空闲</th><th>P2 系统负载</th>
<th>P3 六项</th><th>P3 空闲</th><th>P3 系统负载</th>
</tr></thead><tbody>{rows}</tbody></table></div>
<p>六项列统计同一次完整测试中全部达标的组数。空闲列单看 6.2 秒内 CPU 不超过 0.70% 的组数。
系统负载取带历史进程启动前整机 1 分钟负载的中位数。两轮都保留所有有效样本。</p>
<p>单独安排翻页与正常状态轮询重叠，每版各三次。需要手动重试的次数为 P2 的 {manual["before"]} 次和 P3 的 {manual["after"]} 次。这项补测不计入上表。</p>
<h2>两轮合计 16 对的波动</h2>
<div class="scroll"><table><thead><tr><th>指标</th><th>P2 中位数</th><th>P3 中位数</th>
<th>P2 最大值</th><th>P3 最大值</th><th>P3 更低</th></tr></thead><tbody>{priorities}</tbody></table></div>
<p>最后一列只计同一对中 P3 严格降低的次数。400 MiB 是主场景的门槛，完整回看在主场景结束后单列。</p></section>"""


def viewport_panel(data):
    rows = []
    for key, title in (("bare", "页面根部"), ("hosted", "桌面宿主")):
        info = data[key]["stats"]
        for phase, name in (("paced", "定速"), ("burst", "密集")):
            a, b = [info[v][phase] for v in ("before", "after")]
            def visible(x):
                return f'{x["tails"]}/{x["panes"]}，{x["inputs"]}/{x["panes"]}'
            rows.append(f'<tr><td>{title} · {name}</td><td>{visible(a)}</td><td>{visible(b)}</td>'
                        f'<td>{a["peakMiB"]:.2f} → {b["peakMiB"]:.2f}</td>'
                        f'<td>{a["frameMs"]:.1f} → {b["frameMs"]:.1f}</td></tr>')
    return f"""<section class="card" id="panes"><h2>四路输出的实际可见范围</h2>
<div class="scroll"><table><thead><tr><th>独立补测</th><th>P2 末行，输入框</th><th>P3 末行，输入框</th>
<th>峰值（MiB）</th><th>完成（ms）</th></tr></thead><tbody>{"".join(rows)}</tbody></table></div>
<p>每种布局各三对，每次四窗格。页面根部沿用原测试位置，桌面宿主将同一面板置于实际工作台内。
在每段正文摘要核对后读取末行和输入框的几何范围。表中分别计入可见次数，不代表人工目视验收。
末两列是三对中位数，按 P2 → P3 排列。补测不改变原场景和六项门槛。</p></section>"""


def check_workload(raw, seen=None):
    """Additional consistency checks for the frozen P1 scenario, including warm-ups."""
    events = raw["loaded"]["events"]
    # Window and PID observations recur at the initial shell and at ready.
    stages = [e["stage"] for e in events if e["stage"] not in ("window", "pids")]
    assert stages == [
        "shell", "ready", "idleBegin", "idleEnd", "openBegin", "openEnd",
        "switchBegin", "switchEnd", "pacedBegin", "pacedEnd", "pacedCheck",
        "burstBegin", "burstEnd", "burstCheck", "measured", "oldest",
        "historyCheck", "done", "starts",
    ], stages
    by = {e["stage"]: e for e in events}
    samples = raw["loaded"]["samples"]
    if seen is not None:
        counters = json.dumps(samples, sort_keys=True, separators=(",", ":"), allow_nan=False)
        digest = hashlib.sha256(counters.encode()).digest()
        assert digest not in seen, "Repeated process samples"
        seen.add(digest)
    for left, right in zip(stages, stages[1:]):
        assert 0 <= by[left]["idx"] <= by[right]["idx"] < len(samples)
        assert by[left]["wallMs"] <= by[right]["wallMs"]
    # The original script still waits 6200 ms. Browser timestamps can
    # round at each end. Long scheduling delays remain in the cohort.
    assert by["idleEnd"]["at"] - by["idleBegin"]["at"] >= 6199
    assert by["idleBegin"]["idx"] < by["idleEnd"]["idx"]
    # Extend the original counter checks through the history peak too.
    previous = None
    for sample in samples[by["ready"]["idx"]:by["historyCheck"]["idx"] + 1]:
        at, counters = sample
        assert isfinite(at) and set(counters) == set(verify.ROLES)
        assert previous is None or previous[0] <= at
        for role, values in counters.items():
            assert len(values) == 3 and all(isfinite(v) and v >= 0 for v in values)
            assert values[2] > 0
            assert previous is None or values[0] >= previous[1][role][0] - 0.05
        previous = sample
    assert by["historyCheck"]["stats"] == [
        dict(index=i, turns=128, maxRows=16, moves=60) for i in (1, 0, 2, 3)
    ]
    # One frozen Rust payload has 62 UTF-16 code units in every lane.
    for phase, n in (("paced", 100), ("burst", 240)):
        lanes = by[phase + "End"]["lanes"]
        assert len(lanes) == 4 and all(
            lane["chunks"] == n and lane["chars"] == 62 * n and lane["batches"] > 0
            for lane in lanes
        )


def check_series(folder, data, seen):
    for name in ("captures", "confirm-captures"):
        for version in ("before", "after"):
            for pair in range(9):
                raw = json.loads((folder/name/f"{version}-{pair}.json").read_text())
                assert raw["version"] == version and raw["pair"] == pair
                assert raw["binarySHA256"] == data["ids"][version+"Exe"]
                assert raw["build"] == data["ids"][version+"Source"]
                assert raw["ledgerSHA256"] == data["ids"]["ledger"]
                check_workload(raw, seen)
    return attempts.interrupted(folder, data["ids"])


def replication(folder, primary, seen):
    """Two new cohorts use the exact same programs. Keep the original gates separate."""
    check_bundles(folder, primary["ids"]["afterSource"])
    path = PRIMARY+"-mac-686.json"
    verify.check(folder, path)
    data = json.loads((folder/path).read_text())
    assert data["ids"] == primary["ids"]
    phases = detail.calculate(folder)
    assert phases == json.loads((folder/"phases-mac-686.json").read_text())
    report.annotate(folder, "captures", data, phases)
    _, data["replica"] = report.confirmation(folder, data, include_trials=True)
    interruptions = check_series(folder, data, seen)
    assert len(seen) == 72  # 4 cohorts × 9 pairs including warm-ups × 2 versions
    first, second = data["trials"], data["replica"]["trials"]
    all_rows = primary["trials"] + primary["replica"]["trials"] + first + second

    fields = [*verify.LIMIT, "historyPeakMiB", "burstPeakMiB", "historyCheckedMs",
              "activeMs", "loadedReadyMs", "emptyReadyMs", "totalCpuMs"]
    def overview(rows):
        def metrics(v):
            values = [r[v] for r in rows]
            return dict(medians={k: median(r[k] for r in values) for k in fields},
                        hits={k: sum(r[k] <= cap for r in values) for k, cap in verify.LIMIT.items()},
                        together=sum(all(r[k] <= cap for k, cap in verify.LIMIT.items()) for r in values))
        return dict(pairs=len(rows), before=metrics("before"), after=metrics("after"),
                    lower={k: sum(r["after"][k] < r["before"][k] for r in rows) for k in fields})
    return dict(ids=data["ids"], interruptions=interruptions, gates=stability(data),
                groups=[overview(rows) for rows in (first, second, first + second, all_rows)])


def replication_panel(data):
    if "replication" not in data:
        return ""
    follow = data["replication"]
    body = ""
    for label, group in zip(("追加一", "追加二", "追加合计", "四轮合计"), follow["groups"]):
        def pair(k, digits):
            return " → ".join(f'{group[v]["medians"][k]:.{digits}f}' for v in ("before", "after"))
        counts = " → ".join(f'{group[v]["together"]}/{group["pairs"]}' for v in ("before", "after"))
        body += (f'<tr><td>{label}</td><td>{pair("idleCpuPct", 4)}</td><td>{counts}</td>'
                 f'<td>{pair("historyPeakMiB", 2)}</td><td>{pair("burstPeakMiB", 2)}</td></tr>')
    notice = attempts.notice(follow["interruptions"], followup=True)
    return notice + f"""<section class="card" id="replication"><h2>追加两轮稳定性验证</h2>
<p>按 P2 → P3 排列。两轮各 8 对，使用相同的程序与主测场景。以下结果单列，原有图表和门槛仍按首测与复测统计。</p>
<div class="scroll"><table><thead><tr><th>轮次</th><th>空闲 CPU（%）</th><th>六项同时通过</th>
<th>回看峰值（MiB）</th><th>密集输出峰值（MiB）</th></tr></thead><tbody>{body}</tbody></table></div>
</section>"""


def validate(folder, candidate):
    check_bundles(folder, candidate)
    data = report.validate(folder, candidate, primary=PRIMARY, baseline=BASE)
    assert "repeat" in data and "confirmation" in data and "lookup" not in data
    data["overlap"] = overlap.summarize(folder, 3, primary=PRIMARY)
    assert data["overlap"] == json.loads((folder/"overlap-mac-686.json").read_text())
    for key in viewport.PANELS:
        data[key] = viewport.summarize(folder, EXTRAS[key][1], primary=PRIMARY, key=key)
        assert data[key] == json.loads((folder/(key+"-mac-686.json")).read_text())
    assert data["ids"]["html"] == json.loads((P2/"p2-mac-686.json").read_text())["ids"]["html"]
    seen = set()
    data["interruptions"] = check_series(folder, data, seen)
    if (folder/"replication").exists():
        data["replication"] = replication(folder/"replication", data, seen)
    for name, group in zip(("primary", "confirmation", "combined"), stability(data)):
        print(name, group)
    return data


def render(data):
    template = (P2/"view.html.in").read_text()
    # The optional three-way P0 lookup uses different versions and is out of scope here.
    template = template[:template.index('<section class="card" id="lookup"')] + template[template.index('<details class="card" id="repeat"'):]
    template = template[:template.index("if(d.lookup){")] + template[template.index("if(d.repeat){"):]
    template = template.replace("P2", "P3").replace("P1", "P2")
    start = template.index('<nav>')
    template = template[:start] + attempts.notice(data["interruptions"]) + template[start:]
    # The P2 time and replication charts still need their original rows.
    assert template.count("topRows.map(") == 1
    template = template.replace("topRows.map(",
        "[gates[3],['historyPeakMiB','完整回看峰值','MiB'],['burstPeakMiB','密集输出峰值','MiB']].map(")
    start = template.index('<div class="grid">')
    template = template[:start] + reliability_panel(data) + replication_panel(data) + template[start:]
    start = template.index('<details class="card" id="repeat"')
    template = template[:start] + viewport_panel(data) + template[start:]
    return report.render(data, template=template)


if __name__ == "__main__":
    command, location, candidate, *options = sys.argv[1:]
    folder = Path(location).resolve()
    assert (command in EXTRAS and options == ["--resume"]) or not options
    if command == "verify":
        checked = validate(folder, candidate)
        record(folder/"stability-mac-686.json", stability(checked))
        if "replication" in checked:
            record(folder/"replication-mac-686.json", checked["replication"])
        text = render(checked)
        output = folder/"Mac-P3-686.html"
        if output.exists():
            assert text == output.read_text()
        else:
            with output.open("x") as f:
                f.write(text)
    else:
        check_bundles(folder, candidate)
        if command == "phases":
            verify.check(folder, PRIMARY+"-mac-686.json")
            record(folder/"phases-mac-686.json", detail.calculate(folder))
        elif command in EXTRAS:
            supplement(folder, command, bool(options))
        else:
            raise ValueError("phases | " + " | ".join(EXTRAS) + " | verify")
