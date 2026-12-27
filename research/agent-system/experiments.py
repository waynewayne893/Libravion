"""Deterministic synthetic fixtures and policy comparisons. No live model costs."""
import json
import sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from planner import solve, old, packed
from resume import demonstration

# primary timings, specialist timings, merge, verification. All invented test inputs.
CASES = {
    "software": ("contract","regression", 8, 9, 12, 5, 4, 5),
    "math": ("premises","boundary", 9, 12, 13, 8, 5, 9),
    "economics": ("units","deduplicate", 6, 6, 7, 5, 3, 6),
    "market": ("demand","counterexample", 11, 12, 14, 9, 6, 6),
    "website": ("copy","links", 3, 3, 5, 3, 2, 3),
    "personal": ("deadlines","capacity", 4, 2, 5, 3, 2, 2),
}


def fixture(case="software", review=False, one=False):
    u,v,au,av,bu,bv,m,r = CASES[case]
    def step(x, need, deps):
        return dict(id=x,needs=[need],after=deps,reads=["snapshot"],writes=[])
    stages = [step(u,u,[])]
    if not one:
        stages.extend([step(v,v,[]),step("merge","merge",[u,v])])
    if review:
        stages.append(step("audit","verify",["merge"]))
    task = dict(project=case, task=case+"-trial", version="fixture-v1", risk="R1",
                data="INTERNAL",verification="independent" if review else "check",
                parallel_gain="yes",explore=False,depth=0,slots=2,steps=stages)
    ids = [s["id"] for s in stages]
    def node(index, costs, method):
        return dict(domain="origin-"+index,skills=["verify"] if index=="v" else [u,v,"merge"],
            pool=index,until=100,bytes=255,approved=True,pricing="fixture",
            bids={k:dict(time=t,units=1,method=method) for k,t in costs.items() if k in ids})
    nodes = {"sim-a":node("a",{u:au,v:av,"merge":m},"primary"),
             "sim-b":node("b",{u:bu,v:bv,"merge":m+2},"secondary"),
             "sim-v":node("v",{"audit":r},"recompute")}
    def card(body,blind=True):
        return dict(project=case,version=task["version"],confirmed=True,to=list(nodes),
                    body=body,blind_safe=blind,**{"class":"INTERNAL"})
    board = dict(goal=card("Check fixture"),limits=card("Read only"),
                 source=card("snapshot-004"),prior=card("Previous opinion",False),
                 history=card("Previous transcript. "*40,False))
    return dict(mode="synthetic",task=task,now=0,deadline=80,work_limit=80,setup=2,transfer=2,
                nodes=nodes,pools=dict(a=4,b=4,v=1),board=board,review="audit" if review else None,
                cards={x:dict(required=["goal","limits"],values=dict(source=6,prior=2,history=1)) for x in ids})


def brief(p, policy="minimum"):
    result = solve(p,policy)
    if not result["plan"]:
        return dict(blocked=result["rejected"])
    plan = result["plan"]
    return {k:plan[k] for k in ("team","finish","work","units","total_bytes","links")}


def run():
    matrix = {}
    for case in CASES:
        p = fixture(case)
        row = {k:brief(p,k) for k in ("single","sequence","parallel","minimum")}
        row["review"] = brief(fixture(case,True))
        matrix[case] = row
    sweep = []
    for cost in range(0,13):
        p = fixture()
        p["transfer"] = cost
        sweep.append([cost,brief(p,"parallel")["finish"],brief(p,"parallel")["work"],brief(p,"fastest")["team"]])
    p = fixture()
    p["deadline"] = 16
    tight = brief(p)
    p["deadline"] = 80
    p["pools"].update(a=1,b=2)
    # sim-b is faster on the second step but cannot merge in this variant.
    del p["nodes"]["sim-b"]["bids"]["merge"]
    scarce = solve(p)
    p = fixture()
    full = packed(p["board"],old.Mock("sim-a",(),context_bytes=4096),p["task"],**p["cards"]["contract"])
    trimmed = solve(p)["plan"]["context"]["contract"]
    return dict(kind="SYNTHETIC_ONLY",matrix=matrix,transfer_sweep=sweep,deadline16=tight,
        scarce=scarce,context=dict(full=full,trimmed=trimmed),
        interruption=[demonstration(fixture(one=True),a) for a in ("quota","lost","pause","cancel","revoke")],
        ledger=old.quota_demo(old.load_cases()["studio-small"],old.Trial()))


if __name__=="__main__":
    print(json.dumps(fixture() if sys.argv[1:]==["--example"] else run(),ensure_ascii=False,indent=2,sort_keys=True))
