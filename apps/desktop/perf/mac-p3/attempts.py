"""Count interrupted attempts without changing either valid cohort's statistics."""
import json
import re


def interrupted(folder, ids):
    result = []
    for stage in ("captures", "confirm-captures"):
        row = {v: dict(visibility=0, exit=0, scrolling=0, failed=0, page=0) for v in ("before", "after")}
        for kind in ("invalid", "exit", "failed"):
            for path in sorted((folder/stage).glob(kind + "-*.json")):
                match = re.fullmatch(kind + r"-(before|after)-([0-8])-\d+\.json", path.name)
                assert match, path.name
                v, n = match.groups()
                data = json.loads(path.read_text())
                if kind == "invalid":
                    # Same conditions as the P1 runner. Never count a rejected
                    # page, missing text or digest failure as lost visibility.
                    by = {e["stage"]: e for e in data}
                    fail = by.get("fail", {})
                    error = fail.get("error")
                    assert not any(by["starts"]["counts"].values())
                    assert (error in ("Error: visibility changed during run", "Error: hidden after frames")
                            or (error == "Error: history layout" and fail.get("hidden") is True)
                            or (not error and any(e.get("hidden") for e in data if e["stage"] != "shell")))
                    row[v]["visibility"] += 1
                else:
                    # Sanitized failed attempt or OS report, bound to the
                    # program and original log. Never a primary sample.
                    assert data["version"] == v and data["pair"] == int(n) and data["accepted"] is False
                    assert data["programSHA256"] == ids[v+"Exe"] and data["source"] == ids[v+"Source"]
                    assert re.fullmatch("[0-9a-f]{64}", data["launchLogSHA256"])
                    if kind == "failed":
                        fail, starts = data["observed"][-2:]
                        assert starts["stage"] == "starts" and not any(starts["counts"].values())
                        assert fail["stage"] == "fail" and fail["error"]
                        row[v]["failed"] += 1
                        if fail["error"] == "Error: page rejected":
                            row[v]["page"] += 1
                        continue
                    assert re.fullmatch("[0-9a-f]{64}", data["ipsSHA256"])
                    row[v]["exit"] += 1
                    top = data["frames"][0]
                    if (data["signal"] == "SIGSEGV" and top["image"] == "WebCore"
                            and top["symbol"] == "WebCore::ScrollingTree::takePendingScrollUpdates()"
                            and [e["stage"] for e in data["observed"][-3:]] == ["historyCheck", "done", "starts"]):
                        row[v]["scrolling"] += 1
        result.append(row)
    return result


def notice(rounds, *, followup=False):
    if not any(any(x.values()) for row in rounds for x in row.values()):
        return ""
    lines = []
    names = ("追加一", "追加二") if followup else ("首测", "复测")
    for name, row in zip(names, rounds):
        a, b = row["before"], row["after"]
        lines.append(f"<p>{name}　可见性中断 P2 {a['visibility']} 次、P3 {b['visibility']} 次。"
                     f"场景失败 P2 {a['failed']} 次、P3 {b['failed']} 次。"
                     f"异常退出 P2 {a['exit']} 次、P3 {b['exit']} 次。</p>")
        if a["page"] or b["page"]:
            lines.append(f"<p>本轮场景失败中，历史分页被拒 P2 {a['page']} 次、P3 {b['page']} 次。</p>")
    total = sum(v["scrolling"] for row in rounds for v in row.values())
    if total:
        lines.append(f"<p>{total} 次在完整回看核验结束、探针请求关窗时收到 SIGSEGV。"
                     "系统报告栈顶位于 WebCore 的滚动更新，根因待查。</p>")
    key, heading = ("followup-interruptions", "追加验证中未计分的尝试") if followup else ("interruptions", "未计入成绩的尝试")
    return (f'<section class="card" id="{key}"><h2>{heading}</h2>'
            + "".join(lines) + "<p>含预跑。中断或异常退出后保留记录，只补缺失位置。"
              "下表只统计完成核验且正常退出的有效样本。</p></section>")
