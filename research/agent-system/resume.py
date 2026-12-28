"""Re-plan one interrupted read-only stage. Never replay a full DAG or dispatch."""
import copy
import sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from planner import old, solve, validate, require, integer, Blocked


def propose(db, p, rev, elapsed, spent, balances):
    steps = validate(p)
    t = p["task"]
    s = db.get(t["task"])
    require(s and s["rev"] == rev and s["state"] == "released" and s["budget"] > 0
            and s["checkpoint"] and s["stop_ref"], "RECONCILE")
    require(len(steps)==1 and t["risk"]=="R1" and s["project"]==t["project"]
            and s["version"]==t["version"] and s["criteria"]==old.digest(p)
            and not s["targets"] and not s["independent"], "CONTRACT_CHANGED")
    require(integer(elapsed,1) and integer(spent,1) and type(balances) is dict
            and set(balances)==set(p["pools"]) and all(
                q is None or (integer(q) and integer(p["pools"][k]) and q<=p["pools"][k])
                for k,q in balances.items()), "BALANCES")
    q = copy.deepcopy(p)
    q["now"] += elapsed
    q["deadline"] -= elapsed + q["transfer"]
    q["now"] += q["transfer"]
    q["work_limit"] -= spent + q["transfer"]
    q["pools"] = balances
    if s["reason"] == "quota":
        q["pools"][q["nodes"][s["producers"][-1]]["pool"]] = 0
    for a,n in q["nodes"].items():
        if a not in s["allowed"] or a in s["producers"]:
            n["approved"] = False
    step = next(iter(steps))
    require(s["need"]==steps[step]["needs"] and "checkpoint" not in q["board"], "INPUT")
    q["board"]["checkpoint"] = dict(project=s["project"],version=s["version"],
        to=s["allowed"],confirmed=True,body=s["checkpoint"],**{"class":"INTERNAL"})
    q["cards"][step]["required"].append("checkpoint")
    result = solve(q)
    result.update(prior_rev=rev, next_attempt=s["attempt"]+1, checkpoint=s["checkpoint"],
                  start_offset=q["now"]-p["now"])
    result["binding"] = old.digest([result["binding"],s,elapsed,spent])
    require(db.get(t["task"])["rev"]==rev, "STALE_REV")
    return result


def demonstration(p, action="quota"):
    db = old.Trial()
    t = p["task"]
    job = t["task"]
    def event(op, **params):
        rev = (db.get(job) or {}).get("rev",0)
        return db.submit(op,"req-"+str(rev),job,rev,**params)["current"]
    spec = old.registration(t["project"],t["version"],targets=[])
    spec.update(review=False,criteria=old.digest(p),need=t["steps"][0]["needs"],allowed=list(p["nodes"]))
    s = event("register",**spec)
    pick = solve(p)["plan"]["team"][0]
    packet = old.claim_args(s,pick)
    event("claim",**packet)
    actor = dict(by=pick,attempt=1)
    event("started",**actor,run="mock-first",node=packet["node"],now=2)
    s = event(action,**actor)
    remaining = {k:max(0,v-1) for k,v in p["pools"].items()}
    def retry():
        try:
            return propose(db,p,s["rev"],3,3,remaining)
        except Blocked as err:
            return dict(status="blocked",reason=str(err),dispatch=False)
    early = retry()
    s = event("settle",**actor,**old.observation(),checkpoint="checked-item-1")
    return dict(action=action,before=early,settled=s["state"],after=retry(),prior=pick)


def reassess(brief, receipt, now):
    """Read-only single-stage advice. Caller supplies observed facts, never a launch."""
    from planner import advise, fields
    plan = advise(brief)
    require(fields(receipt, "binding role attempt request revision state reason checkpoint "
                            "owner recipient worker_stop downstream_stop effects scope_confirmed "
                            "quota_confirmed expires remaining_attempts"), "RECEIPT_FIELDS")
    require(plan["binding"] == receipt["binding"] and integer(receipt["revision"], 1)
            and receipt["revision"] == brief["revision"], "REPLAN")
    def reference(key):
        value = receipt[key]
        return old.name(value) and value.lower() not in {
            "unknown", "pending", "none", "requested", "null", "false", "unconfirmed",
            "unverified", "missing", "na", "n.a.", "unavailable", "cancelled", "revoked"
        }

    require(receipt["role"] in plan["workers"] and integer(receipt["attempt"], 1)
            and all(reference(k) for k in ("owner", "recipient", "request")), "IDENTITY")
    require(receipt["state"] == "released" and receipt["reason"] in ("quota", "lost", "pause")
            and all(reference(k) for k in ("worker_stop", "downstream_stop", "checkpoint"))
            and receipt["effects"] == "read_only_confirmed", "RECONCILE")
    require(receipt["scope_confirmed"] is True and receipt["quota_confirmed"] is True
            and type(receipt["expires"]) is int and receipt["expires"] > now
            and integer(receipt["remaining_attempts"], 1), "RECONFIRM")
    # A replacement for a blinded worker cannot safely inherit an intermediate conclusion.
    require(brief["review"] != "blind", "REVALIDATE_ISOLATION")
    return dict(status="advisory", dispatch=False, prior_request=receipt["request"],
                next_attempt=receipt["attempt"]+1, checkpoint_ref=receipt["checkpoint"],
                recipient=receipt["recipient"], binding=old.digest([brief, receipt]),
                expires=receipt["expires"], next_action="Review checkpoint and re-preview manually")


if __name__ == "__main__":
    import argparse
    import json
    import time
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("brief", type=Path)
    cli.add_argument("receipt", type=Path)
    args = cli.parse_args()

    def read(path):
        require(path.is_file() and path.stat().st_size <= 262144, "INPUT")
        return json.loads(path.read_text(encoding="utf8"), object_pairs_hook=old.unique)

    try:
        print(json.dumps(reassess(read(args.brief), read(args.receipt), int(time.time())), indent=2))
    except (Blocked, ValueError, TypeError, OSError, RecursionError) as err:
        print(json.dumps(dict(status="blocked", dispatch=False,
                              reason=str(err) if isinstance(err, Blocked) else "INVALID_INPUT")))
        sys.exit(2)
