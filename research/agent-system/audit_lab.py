"""Synthetic error injection. A second implementation checks a frozen metric."""
import sqlite3
import json

ROWS = [("A","passed",3), ("B","failed",5), ("A","passed",3), ("C","passed",2)]


def analyse(rows, mode):
    chosen = rows
    if mode == "dedup":
        chosen = list(dict.fromkeys(rows))
    if mode == "passed-only":
        chosen = [r for r in rows if r[1]=="passed"]
    if mode == "drop-last":
        chosen = rows[:-1]
    if mode == "repeat-first":
        chosen = rows + rows[:1]
    return len(chosen),sum(x[2] for x in chosen)


def verify(rows, target):
    # Separate implementation for the two valid interpretations of the source.
    db = sqlite3.connect(":memory:")
    try:
        db.execute("CREATE TABLE sample(k TEXT, state TEXT, amount INTEGER)")
        db.executemany("INSERT INTO sample VALUES (?,?,?)",rows)
        source = {"raw":"sample","dedup":"(SELECT DISTINCT k,state,amount FROM sample)"}[target]
        return db.execute("SELECT COUNT(*), SUM(amount) FROM "+source).fetchone()
    finally:
        db.close()


def run():
    trials = []
    for target in ["raw","dedup"]:
        oracle = {"raw":(4,13),"dedup":(3,10)}[target]
        for mode in ("raw","dedup","passed-only","drop-last","repeat-first"):
            answer = analyse(ROWS, mode)
            trials.append(dict(target=target,producer=mode,answer=answer,wrong=answer!=oracle,
                repeat_flags=answer!=analyse(ROWS,mode),
                separate_flags=answer!=verify(ROWS,target)))
    # Shared upstream corruption defeats both algorithms unless the input is anchored.
    partial = ROWS[:-1]
    return dict(simulation=True,trials=trials,shared_omission=dict(
        agreed=analyse(partial,"raw")==verify(partial,"raw"),
        correct=analyse(partial,"raw")== (4,13),frozen_input_matches=partial==ROWS))


if __name__ == "__main__":
    print(json.dumps(run(),indent=2,sort_keys=True))
