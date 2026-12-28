"""Read-only task briefs and synthetic scheduling. No providers or dispatch."""
import argparse
import itertools
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from baseline import relay as old

require, Blocked = old.require, old.Blocked


def integer(x, low=0):
    return type(x) is int and low <= x <= 10**8


def fields(x, keys):
    return type(x) is dict and set(x) == set(keys.split())


def packed(board, node, task, required, values, blind=False):
    """Maximise optional utility over <=10 allowed cards using exact wire bytes."""
    require(old.names(required) and {"goal", "limits"} <= set(required)
            and type(values) is dict and len(values) <= 10
            and all(old.name(k) and integer(v, 1) for k, v in values.items())
            and not set(required).intersection(values), "CARD_SPEC")
    def encode(keys):
        require(all(type(board.get(k)) is dict and
                    (not blind or board[k].get("blind_safe") is True) for k in keys),
                "CARD_MISSING_OR_BIASED")
        return old.render(board, keys, node, task["project"], task["version"])
    encode(required)
    best = None
    for n in range(len(values)+1):
        for extra in itertools.combinations(sorted(values), n):
            keys = required + list(extra)
            try:
                body = encode(keys)
            except Blocked:
                continue
            size = len(json.dumps(body, ensure_ascii=False).encode("utf-8"))
            key = (-sum(values[k] for k in extra), size, extra)
            if best is None or key < best[0]:
                best = key, dict(ids=keys, bytes=size, utility=-key[0],
                                 preview=old.preview(board, keys, node, task["project"], task["version"]))
    return best[1]


def validate(p):
    require(fields(p, "mode task now deadline work_limit setup transfer board cards nodes pools review"),
            "PLAN_FIELDS")
    require(p["mode"] == "synthetic", "NO_LIVE_ADAPTER")
    t = p["task"]
    base = old.plan(t)
    require("HUMAN_GATE" not in base["checks"] and not t["explore"], "HUMAN_OR_REPLAN")
    require(all(integer(p[k]) for k in ("now","setup","transfer"))
            and integer(p["deadline"], 1) and integer(p["work_limit"], 1), "BOUNDS")
    steps = {s["id"]: s for s in t["steps"]}
    require(len(steps) <= 12 and type(p["board"]) is dict and type(p["cards"]) is dict and
            set(p["cards"]) == set(steps), "SIZE_OR_CONTEXT")
    for spec in p["cards"].values():
        require(fields(spec, "required values"), "CARD_FIELDS")
    r = p["review"]
    if t["verification"] == "independent":
        require(old.name(r) and r in steps and not steps[r]["writes"] and
                "verify" in steps[r]["needs"] and len(steps) >= 2, "REVIEW")
        ancestors = set(steps[r]["after"])
        for _ in steps:
            ancestors |= {d for x in ancestors for d in steps[x]["after"]}
        require(ancestors == set(steps)-{r}, "REVIEW_COVERAGE")
    else:
        require(r is None, "REVIEW")
    require(type(p["nodes"]) is dict and 1 <= len(p["nodes"]) <= 6
            and type(p["pools"]) is dict and all(old.name(k) and (v is None or integer(v))
                                                for k,v in p["pools"].items()), "POOL")
    for a,n in p["nodes"].items():
        require(old.name(a) and a.startswith("sim-") and fields(n,
                "domain skills pool until bytes approved pricing bids") and old.name(n["domain"])
                and old.names(n["skills"]) and old.name(n["pool"]) and n["pool"] in p["pools"]
                and type(n["bids"]) is dict and set(n["bids"]) <= set(steps), "NODE")
        for b in n["bids"].values():
            require(fields(b, "time units method") and integer(b["time"],1)
                    and integer(b["units"],1) and old.name(b["method"]), "BID")
    return steps


def candidates(p, steps):
    offers, excluded = {}, {}
    for x,s in steps.items():
        offers[x], excluded[x] = {}, {}
        for a,n in sorted(p["nodes"].items()):
            try:
                q = p["pools"][n["pool"]]
                require(n["approved"] is True and n["pricing"] == "fixture", "NOT_APPROVED")
                require(integer(q,1) and integer(n["until"],1) and n["until"] > p["now"]
                        and integer(n["bytes"],1), "UNKNOWN_EMPTY_OR_STALE")
                require(x in n["bids"] and set(s["needs"]) <= set(n["skills"]), "NO_MATCH")
                node = old.Mock(a,tuple(n["skills"]),context_bytes=n["bytes"])
                offers[x][a] = packed(p["board"], node, p["task"], **p["cards"][x], blind=x==p["review"])
            except Blocked as e:
                excluded[x][a] = str(e)
    return offers, excluded


def timeline(p, steps, owners, slots):
    """Non-preemptive critical-path list schedule. Times relative to now."""
    nodes = p["nodes"]
    bids = {x:nodes[a]["bids"][x] for x,a in owners.items()}
    units = Counter()
    for x,a in owners.items():
        units[nodes[a]["pool"]] += bids[x]["units"]
    if any(v > p["pools"][k] for k,v in units.items()):
        return "POOL_LIMIT"
    r = p["review"]
    if r and any(nodes[owners[r]]["domain"] == nodes[a]["domain"] or
                 bids[x]["method"] == bids[r]["method"] for x,a in owners.items() if x != r):
        return "NOT_INDEPENDENT"
    rank = {}
    def priority(x):
        if x not in rank:
            rank[x] = bids[x]["time"] + max((priority(y) + p["transfer"]*(owners[x]!=owners[y])
                                              for y in steps if x in steps[y]["after"]), default=0)
        return rank[x]
    order = sorted(steps, key=lambda x:(-priority(x),x))
    links = [(d,x) for x in steps for d in steps[x]["after"] if owners[d]!=owners[x]]
    setup = (len(set(owners.values()))-1)*p["setup"]
    work = sum(b["time"] for b in bids.values()) + setup + len(links)*p["transfer"]
    if work > p["work_limit"]:
        return "WORK_LIMIT"
    now = setup
    ends, rows = {}, []
    while len(ends) < len(steps):
        running = [x for x in ends if ends[x] > now]
        future = [ends[x] for x in running]
        for x in order:
            if x in ends or not set(steps[x]["after"]) <= ends.keys():
                continue
            ready = max((ends[d] + p["transfer"]*(owners[d]!=owners[x])
                         for d in steps[x]["after"]), default=0)
            if ready > now:
                future.append(ready)
                continue
            if len(running) >= slots or any(owners[x]==owners[y] or old.conflict(steps[x],steps[y])
                                             for y in running):
                continue
            ends[x] = now + bids[x]["time"]
            if ends[x]+p["now"] > nodes[owners[x]]["until"]:
                return "EXPIRED_AT_FINISH"
            rows.append(dict(step=x,owner=owners[x],start=now,end=ends[x]))
            running.append(x)
            future.append(ends[x])
        now = min(future)
    finish = max(ends.values())
    if finish > p["deadline"]:
        return "DEADLINE"
    return dict(team=sorted(set(owners.values())),finish=finish,work=work,
                units=dict(units),links=links,timeline=rows)


def solve(p, policy="minimum"):
    steps = validate(p)
    require(policy in ("minimum","single","sequence","parallel","fastest"),"POLICY")
    offers, excluded = candidates(p,steps)
    slots = p["task"]["slots"] if p["task"]["parallel_gain"]=="yes" else 1
    if policy in ("single","sequence"):
        slots = 1
    count = 1
    for pool in offers.values():
        count *= len(pool)
    require(count <= 50000, "SEARCH_LIMIT_SPLIT_TASK")
    best, rejected, feasible = None, Counter(), 0
    for team in itertools.product(*offers.values()):
        size = len(set(team))
        if (policy=="single" and size!=1) or (policy in ("sequence","parallel") and size<2):
            rejected["SHAPE"] += 1
            continue
        owner = dict(zip(steps,team))
        result = timeline(p,steps,owner,slots)
        if type(result) is str:
            rejected[result] += 1
            continue
        rows = result["timeline"]
        if policy=="parallel" and not any(a["start"] < b["end"] and b["start"] < a["end"]
                                          for i,a in enumerate(rows) for b in rows[i+1:]):
            rejected["NO_OVERLAP"] += 1
            continue
        feasible += 1
        context = {x:offers[x][a] for x,a in owner.items()}
        size_bytes = sum(c["bytes"] for c in context.values())
        key = ((size,result["work"],result["finish"]) if policy=="minimum" else
               (result["finish"],result["work"],size)) + (size_bytes,tuple(sorted(owner.items())))
        if best is None or key < best[0]:
            best = key, dict(result,context=context,total_bytes=size_bytes)
    return dict(simulation=True,dispatch=False,policy=policy,binding=old.digest([p,policy]),
                evaluated=count,feasible=feasible,excluded=excluded,rejected=dict(rejected),
                status="proposal" if best else "blocked",plan=best[1] if best else None)


def advise(brief):
    """Translate a reviewed, read-only brief to a proposal. No capability claims."""
    require(fields(brief, "task revision version goal sources deliverable criteria review slots limits"),
            "BRIEF_FIELDS")
    require(old.name(brief["task"]) and old.name(brief["version"])
            and integer(brief["revision"], 1) and old.names(brief["sources"])
            and 1 <= len(brief["sources"]) <= 8, "PIN_INPUTS")
    criteria = brief["criteria"]
    require(type(criteria) is list and 1 <= len(criteria) <= 8
            and all(type(x) is str and x.strip() and len(x) <= 110 for x in criteria)
            and len(set(criteria)) == len(criteria), "CRITERIA")
    for key in ("goal", "deliverable", "limits"):
        require(type(brief[key]) is str and brief[key].strip() and len(brief[key]) <= 500, "TEXT")
    blind = brief["review"] == "blind"
    require(brief["review"] in ("blind", "objective") and integer(brief["slots"], 1)
            and brief["slots"] <= 4, "MODE")
    workers = ["produce", "check"] if blind else ["produce"]
    waves = [["freeze"]]
    if brief["slots"] == 1:
        waves.extend([w] for w in workers)
    else:
        waves.append(workers)
    if blind:
        waves.append(["compare"])
    waves.append(["accept"])
    binding = old.digest(brief)
    return dict(dispatch=False, binding=binding, workers=workers, minimum_workers=len(workers),
                waves=waves, resource_status="unverified", acceptance="pending",
                reason="separate recomputation required" if blind else "one owner and objective checks",
                gates=["confirm source scope and permission", "check quota before each handoff",
                       "freeze evidence before comparison", "human decision"])


def packet(brief, role):
    advice = advise(brief)
    require(role in advice["workers"], "NO_SUCH_ROLE")
    return dict(**brief, role="independent" if brief["review"] == "blind" else role,
                binding=advice["binding"], dispatch=False,
                instruction=("Recompute independently from approved inputs only. Seal evidence first."
                             if brief["review"] == "blind" else "Return evidence for each criterion and gaps."),
                stop="Missing, stale or shared answer context, changed authority or uncertain quota")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixture",type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--policy",default="minimum")
    mode.add_argument("--brief", action="store_true")
    mode.add_argument("--packet", choices=["produce", "check"])
    mode.add_argument("--definition", action="store_true")
    args = parser.parse_args()
    try:
        require(args.fixture.is_file() and args.fixture.stat().st_size <= 262144, "INPUT")
        p = json.loads(args.fixture.read_text(encoding="utf8"),object_pairs_hook=old.unique)
        if args.packet:
            result = packet(p, args.packet)
        elif args.definition:
            from bridge import proposal
            result = proposal(p)
        elif args.brief:
            result = advise(p)
        else:
            result = solve(p,args.policy)
    except (Blocked, ValueError, TypeError, OSError, RecursionError) as err:
        result = dict(dispatch=False,status="blocked",error=str(err) if isinstance(err,Blocked) else "INVALID_INPUT")
    print(json.dumps(result,indent=2,ensure_ascii=False))
    return int(result.get("status")=="blocked")*2


if __name__=="__main__":
    sys.exit(main())
