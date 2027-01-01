"""Rejected samples must remain visible, separate and bound to the right application."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from attempts import interrupted, notice


def check():
    identities = {v + key: digit * length for v, digit in (("before", "a"), ("after", "b"))
                  for key, length in (("Source", 40), ("Exe", 64))}
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        first = folder / "captures"
        second = folder / "confirm-captures"
        first.mkdir()
        second.mkdir()
        assert notice(interrupted(folder, identities)) == ""
        hidden = [{"stage": "fail", "error": "Error: visibility changed during run"},
                  {"stage": "starts", "counts": {"codex": 0}}]
        exit_record = dict(pair=1, version="after", accepted=False,
                           programSHA256=identities["afterExe"], source=identities["afterSource"],
                           ipsSHA256="c" * 64, launchLogSHA256="d" * 64, signal="SIGSEGV",
                           frames=[{"image": "WebCore", "symbol": "WebCore::ScrollingTree::takePendingScrollUpdates()"}],
                           observed=[dict(stage=k) for k in ("historyCheck", "done", "starts")])
        (first/"exit-after-1-0.json").write_text(json.dumps(exit_record))
        (second/"invalid-before-8-0.json").write_text(json.dumps(hidden))
        counts = interrupted(folder, identities)
        assert counts[0]["after"]["exit"] == counts[1]["before"]["visibility"] == 1
        assert counts[0]["before"]["visibility"] == counts[1]["after"]["exit"] == 0
        assert counts[0]["after"]["scrolling"] == 1
        assert "SIGSEGV" in notice(counts) and "WebCore" in notice(counts)
        followup = notice(counts, followup=True)
        assert 'id="followup-interruptions"' in followup and 'id="interruptions"' not in followup
        assert "追加一" in followup and "追加二" in followup and "SIGSEGV" in followup
        rejected = {**exit_record, "observed": [
            {"stage": "fail", "error": "Error: page rejected", "hidden": False}, hidden[-1]]}
        for key in ("ipsSHA256", "signal", "frames"):
            del rejected[key]
        (second/"failed-after-1-0.json").write_text(json.dumps(rejected))
        counts = interrupted(folder, identities)
        assert counts[1]["after"]["failed"] == counts[1]["after"]["page"] == 1
        assert counts[1]["after"]["visibility"] == 0 and "分页" in notice(counts)
        for key, bad in (("source", identities["beforeSource"]), ("programSHA256", identities["beforeExe"]),
                         ("pair", 2), ("accepted", True), ("ipsSHA256", "missing")):
            (first/"exit-after-1-0.json").write_text(json.dumps({**exit_record, key: bad}))
            try:
                interrupted(folder, identities)
            except AssertionError:
                continue
            raise AssertionError(key)
        (first/"exit-after-1-0.json").write_text(json.dumps(exit_record))
        hidden[0]["error"] = "Error: page rejected"
        (second/"invalid-before-8-0.json").write_text(json.dumps(hidden))
        try:
            interrupted(folder, identities)
        except AssertionError:
            return
        raise AssertionError("A functional failure was reported as a visibility interruption")


if __name__ == "__main__":
    check()
    print("Rejected attempts isolated, checked and visible")
