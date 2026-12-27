"""Offline planner + synthetic state-machine lab. Python 3.9+. No provider adapters."""
import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
from pathlib import Path
import re
import sqlite3
import sys
import time


class Blocked(Exception):
    """A named policy refusal, distinct from infrastructure failure."""


def require(condition, reason):
    if not condition:
        raise Blocked(reason)


def digest(obj):
    return sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True,
                             separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def name(s):
    return type(s) is str and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}", s)


def names(xs):
    return type(xs) is list and all(name(x) for x in xs) and len(xs) == len(set(xs))


def unique(pairs):
    require(len({k for k, _ in pairs}) == len(pairs), "DUPLICATE_FIELD")
    return dict(pairs)


def conflict(a, b):
    return bool(set(a["writes"]) & set(b["reads"] + b["writes"]) or
                set(b["writes"]) & set(a["reads"]))


def plan(t):
    """Advisory only. A step is a logical work unit, never a launch request."""
    fields = "project task version risk data verification parallel_gain explore depth slots steps"
    require(type(t) is dict and set(t) == set(fields.split()), "TASK_SCHEMA")
    require(all(name(t[k]) for k in ("project", "task", "version")), "IDENTITY")
    require(t["risk"] in ("R1", "R2", "R3") and
            t["data"] in ("PUBLIC", "INTERNAL", "RESTRICTED"), "SCOPE")
    require(t["verification"] in ("check", "independent", "human"), "CRITERIA")
    require(type(t["explore"]) is bool and t["parallel_gain"] in ("yes","no","unknown")
            and type(t["depth"]) is int and 0 <= t["depth"] <= 1
            and type(t["slots"]) is int and 1 <= t["slots"] <= 4, "LIMIT")
    steps = t["steps"]
    require(type(steps) is list and 1 <= len(steps) <= 24, "SIZE")
    pending = {}
    for s in steps:
        require(type(s) is dict and set(s) == {"id","needs","after","reads","writes"}
                and name(s["id"]) and s["id"] not in pending
                and all(names(s[k]) for k in ("needs","after","reads","writes"))
                and s["needs"], "STEP_SCHEMA")
        require(not s["writes"] or t["risk"] != "R1", "WRITE_SCOPE")
        pending[s["id"]] = s
    parallel = t["parallel_gain"] == "yes" and t["slots"] > 1
    waves, done, notes = [], set(), set()
    while pending:
        ready = [s for s in pending.values() if set(s["after"]) <= done]
        require(ready, "CYCLE_OR_MISSING_INPUT")
        batch = []
        for s in ready:
            if any(conflict(s, p) for p in batch):
                notes.add("RESOURCE_CONFLICT")
            elif len(batch) < (t["slots"] if parallel else 1):
                batch.append(s)
        waves.append([s["id"] for s in batch])
        for s in batch:
            done.add(s["id"])
            del pending[s["id"]]
    if t["explore"]:
        require(t["depth"] == 0, "DEPTH_LIMIT")
        shape = "bounded-discovery"
        notes.add("PROPOSE_ONLY_REPLAN_CHILDREN")
    elif max(map(len, waves)) > 1:
        shape = "coordinated" if len(waves) > 1 or max(map(len, waves)) > 2 else "parallel"
    elif len(steps) > 1:
        shape = "sequence"
        notes.add("PREFER_SAME_OWNER")
    else:
        shape = "single"
    if t["verification"] == "independent":
        if shape == "single":
            shape = "single+verify"
        notes.add("SEPARATE_VERIFIER")
    if t["risk"] == "R3" or t["data"] == "RESTRICTED" or t["verification"] == "human":
        notes.add("HUMAN_GATE")
    if t["parallel_gain"] == "unknown":
        notes.add("NO_MEASURED_GAIN")
    return dict(advice=shape, waves=waves, checks=sorted(notes), binding=digest(t),
                verification=t["verification"], dispatch=False)


@dataclass(frozen=True)
class Mock:
    node: str
    skills: tuple
    quota: object = 1           # synthetic available turns, not actual vendor units
    expires: int = 100
    remote: bool = False
    approved: bool = True
    pricing: str = "fixture"
    context_bytes: int = 2048
    origin: str = "fixture-policy"


def render(ctx, selected, node, project, version, allow_remote=False):
    """Only selected, recipient-scoped, current records. No file dereferencing."""
    require(type(node) is Mock and names(selected) and selected and type(ctx) is dict, "SELECTION")
    require(not node.remote or allow_remote is True, "REMOTE")
    out = []
    for key in selected:
        r = ctx.get(key)
        require(type(r) is dict and r.get("project") == project and r.get("version") == version, "STALE")
        require(r.get("confirmed") is True and names(r.get("to")) and node.node in r["to"]
                and r.get("class") in ("PUBLIC", "INTERNAL")
                and (not node.remote or r["class"] == "PUBLIC"), "DISCLOSURE")
        require(type(r.get("body")) is str and r["body"].strip(), "EMPTY")
        out.append([key, r["class"], r["body"]])
    body = dict(project=project, version=version, to=node.node, records=out)
    require(len(json.dumps(body, ensure_ascii=False).encode()) <= node.context_bytes, "CONTEXT")
    return body


def preview(ctx, selected, node, project, version, allow_remote=False):
    payload = render(ctx, selected, node, project, version, allow_remote)
    return digest([payload, vars(node), allow_remote, [ctx[k]["to"] for k in selected]])


def eligible(s, n, now):
    require(type(n) is Mock and n.node in s["allowed"] and n.approved is True
            and n.origin=="fixture-policy" and n.pricing=="fixture" and n.remote is False, "AUTH")
    require(type(now) is int and now >= 0 and type(n.expires) is int and n.expires > now
            and type(n.quota) is int and n.quota > 0 and type(n.skills) in (list,tuple)
            and names(list(n.skills)) and set(s["need"]) <= set(n.skills)
            and type(n.context_bytes) is int and n.context_bytes > 0, "UNAVAILABLE")


def choose(s, pool, now, required_bytes, previous=None):
    """Advisory shortlist only. Never compare quota units across vendors."""
    require(s["state"] in ("ready","released") and s["budget"] > 0, "NOT_RELEASED")
    require(type(required_bytes) is int and required_bytes > 0, "CONTEXT")
    matches = []
    for n in pool:
        try:
            eligible(s,n,now)
        except Blocked:
            continue
        if n.context_bytes >= required_bytes:
            matches.append(n)
    require(matches, "NO_MATCH")
    return min(matches,key=lambda n:(n.node!=previous,len(n.skills),n.node))


class Trial:
    """One trusted, isolated synthetic ledger. All transitions serialized by SQLite."""
    def __init__(self, path=":memory:"):
        self.db = sqlite3.connect(path, timeout=4, isolation_level=None)
        self.db.execute("""CREATE TABLE IF NOT EXISTS journal(
            seq INTEGER PRIMARY KEY, req TEXT UNIQUE, fingerprint TEXT, job TEXT,
            op TEXT, snapshot TEXT, at_ns INTEGER)""")

    def get(self, task):
        v = self.db.execute("SELECT snapshot FROM journal WHERE job=? ORDER BY seq DESC LIMIT 1",
                            (task,)).fetchone()
        return json.loads(v[0]) if v else None

    def submit(self, op, req, task, rev, **kw):
        require(all(name(x) for x in [op, req, task]) and type(rev) is int, "ID")
        fp = digest([op, task, rev, kw])
        self.db.execute("BEGIN IMMEDIATE")
        try:
            repeat = self.db.execute("SELECT fingerprint FROM journal WHERE req=?", (req,)).fetchone()
            if repeat:
                require(repeat[0] == fp, "ID_CONFLICT")
                result = dict(replayed=True, current=self.get(task))
            else:
                s = self.get(task)
                require(rev == (s["rev"] if s else 0), "STALE_REV")
                if not s:
                    require(op == "register", "NO_TASK")
                    s = self.register(task, **kw)
                else:
                    require(op != "register", "REGISTERED")
                    self.change(s, op, **kw)
                s["rev"] = rev + 1
                self.db.execute("INSERT INTO journal(req,fingerprint,job,op,snapshot,at_ns) VALUES(?,?,?,?,?,?)",
                                (req, fp, task, op, json.dumps(s, sort_keys=True), time.time_ns()))
                result = dict(replayed=False, current=s)
            self.db.commit()
            return result
        except BaseException:
            self.db.rollback()
            raise

    @staticmethod
    def register(task, project, version, need, targets, allowed, budget, review, criteria):
        require(all(name(x) for x in (project,version,criteria)) and names(allowed) and allowed
                and names(need) and need and names(targets) and type(budget) is int
                and 1 <= budget <= 8 and type(review) is bool, "BAD_CONTRACT")
        return dict(task=task, project=project, version=version, need=need, targets=targets,
                    allowed=allowed, budget=budget, independent=review, criteria=criteria,
                    attempt=0, owner=None, state="ready", producers=[], review="pending",
                    acceptance="pending", checkpoint=None, output=None)

    def change(self, s, op, **p):
        state = s["state"]
        if op == "claim":
            require(state in ("ready","released"), "OWNED_OR_FINAL")
            require(s["budget"] > 0, "BUDGET")
            require(p["version"] == s["version"] and p["criteria"] == s["criteria"]
                    and p["checkpoint"] == s["checkpoint"], "INPUT_MISMATCH")
            n = Mock(**p["node"])
            eligible(s,n,p["now"])
            packet = preview(p["ctx"], p["selected"], n, s["project"], s["version"])
            require(packet == p["confirmed"], "PREVIEW_CHANGED")
            for (other,) in self.db.execute("SELECT DISTINCT job FROM journal").fetchall():
                o = self.get(other)
                if o["owner"] and set(s["targets"]) & set(o["targets"]):
                    raise Blocked("WRITE_CONFLICT")
            s.update(state="intent", owner=n.node, attempt=s["attempt"]+1, budget=s["budget"]-1,
                     packet=packet, claimed_at=p["now"], expires=n.expires, machine=digest(p["node"]))
            if n.node not in s["producers"]:
                s["producers"].append(n.node)
            return
        if op == "cancel" and state in ("ready", "released"):
            s.update(state="cancelled")
            return
        if op == "review":
            require(state == "succeeded" and s["review"] == "pending" and s["acceptance"]=="pending"
                    and p["by"] in s["allowed"] and p["by"] not in s["producers"]
                    and p["output"] == s["output"] and name(p["receipt"])
                    and type(p["ok"]) is bool, "REVIEW_SCOPE")
            s.update(review="passed" if p["ok"] else "failed", review_ref=p["receipt"])
            return
        if op == "decide":
            require(state == "succeeded" and s["acceptance"]=="pending" and p["by"]=="fixture-human"
                    and p["output"]==s["output"] and name(p["receipt"]) and type(p["ok"]) is bool, "DECISION")
            require(not p["ok"] or (s["review"] != "failed" and
                    (not s["independent"] or s["review"]=="passed")), "NEEDS_REVIEW")
            s.update(acceptance="accepted" if p["ok"] else "rejected", acceptance_ref=p["receipt"])
            return
        require(s["owner"] and s["owner"]==p["by"] and type(p["attempt"]) is int and s["attempt"]==p["attempt"], "FENCED")
        if op == "started":
            require(state=="intent" and type(p["now"]) is int and s["claimed_at"] <= p["now"] < s["expires"] and
                    digest(p["node"])==s["machine"] and name(p["run"]), "RECHECK")
            s.update(state="running", run=p["run"])
        elif op in ("quota","pause","lost","cancel","failed","revoke"):
            require(state in ("intent","running") or
                    (state in ("unknown","stop_pending") and op in ("cancel","revoke")), "STATE")
            s.update(state="unknown" if op=="lost" else "stop_pending", reason=op)
        elif op in ("settle","finish"):
            require(state in (("unknown","stop_pending") if op=="settle" else ("running",)), "STATE")
            require(all(p.get(k) is True for k in ("root_stopped","children_stopped","effects_checked"))
                    and name(p["proof"]), "UNSETTLED")
            s.update(owner=None, stop_ref=p["proof"])
            if op=="finish":
                require(name(p["output"]), "OUTPUT")
                s.update(state="succeeded", output=p["output"])
            else:
                require(name(p["checkpoint"]), "NO_CHECKPOINT")
                s.update(state="cancelled" if s["reason"] in ("cancel","revoke") else "released",
                         checkpoint=p["checkpoint"])
                s.pop("run", None)
        else:
            raise Blocked("UNKNOWN_OP")

# The rest is a simulation harness. These labels never identify actual providers.
def registration(project="example", version="v1", budget=2, targets=None):
    return dict(project=project, version=version, need=["readback"],
                targets=["copy"] if targets is None else targets, allowed=["sim-a","sim-b","sim-v"],
                budget=budget, review=True, criteria="fixture-check-v1")


def claim_args(s, node="sim-a"):
    m = Mock(node, tuple(s["need"]))
    ctx = {"next": dict(project=s["project"], version=s["version"], confirmed=True,
                        to=[node], body="Synthetic input only. Verify " + s["criteria"] + " at " + (s["checkpoint"] or "start"),
                        **{"class":"PUBLIC"}),
           "excluded": dict(**{"class":"SECRET"})}
    return dict(version=s["version"], criteria=s["criteria"], checkpoint=s["checkpoint"],
                node=vars(m), ctx=ctx, selected=["next"], now=1,
                confirmed=preview(ctx, ["next"], m, s["project"], s["version"]))


def observation():
    return dict(root_stopped=True, children_stopped=True, effects_checked=True, proof="mock-stop")


def quota_demo(t, db):
    plan(t)
    job = t["task"]
    def event(op, **kw):
        old = db.get(job)
        rev = old["rev"] if old else 0
        return db.submit(op, job+"-"+str(rev), job, rev, **kw)["current"]
    spec = registration(t["project"],t["version"],targets=[])
    spec["criteria"] = {"studio":"html-alt-count", "paper":"source-hash",
                        "venture":"source-tier", "libravion":"head-match"}[t["project"]]
    spec["need"] = t["steps"][0]["needs"] + ["readback"]
    s = event("register", **spec)
    a = claim_args(s)
    event("claim", **a)
    actor = dict(by="sim-a",attempt=1)
    event("started", **actor, run="mock-run-1", now=2, node=a["node"])
    s = event("quota", **actor)
    try:
        event("claim", **claim_args(s, "sim-b"))
    except Blocked as e:
        if str(e) != "OWNED_OR_FINAL":
            raise
    else:
        raise AssertionError("premature takeover")
    s = event("settle", **actor, **observation(), checkpoint=spec["criteria"]+"-position-1")
    pool = [Mock("sim-a",tuple(s["need"]),quota=0), Mock("sim-b",tuple(s["need"]))]
    pick = choose(s,pool,3,256,previous="sim-a")
    b = claim_args(s, pick.node)
    event("claim", **b)
    actor = dict(by="sim-b",attempt=2)
    event("started", **actor, run="mock-run-2", now=3, node=b["node"])
    event("finish", **actor, **observation(), output="fixture-result-v1")
    s = event("review", by="sim-v", receipt="mock-eval", output="fixture-result-v1", ok=True)
    return dict(task=job, simulation=True, takeover_before_stop="refused", attempt=s["attempt"],
                state=s["state"], review=s["review"], acceptance=s["acceptance"],
                events=[x[0] for x in db.db.execute("SELECT op FROM journal WHERE job=? ORDER BY seq",(job,))])


def load_cases():
    return json.loads(Path(__file__).with_name("cases.json").read_text(encoding="utf-8"),
                      object_pairs_hook=unique)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=["plan", "lab"])
    p.add_argument("file", nargs="?", help="plan only: one metadata object, no credentials")
    args = p.parse_args()
    if args.action=="plan":
        if not args.file:
            p.error("plan requires a JSON metadata file")
        with Path(args.file).open("rb") as f:
            raw = f.read(65537)
        require(len(raw) <= 65536, "SIZE")
        result = plan(json.loads(raw.decode("utf-8"), object_pairs_hook=unique))
    else:
        if args.file:
            p.error("lab takes no external input")
        db = Trial()
        try:
            result = {k: quota_demo(t,db) if k.endswith("-quota") else plan(t)
                      for k,t in load_cases().items()}
        finally:
            db.db.close()
    print(json.dumps(result,indent=2,ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Blocked as exc:
        print("BLOCKED", exc, file=sys.stderr)
        sys.exit(2)
    except (OSError,ValueError,RecursionError,sqlite3.Error) as exc:
        print("INCONCLUSIVE",type(exc).__name__,file=sys.stderr)
        sys.exit(3)
