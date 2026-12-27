"""Offline advisory checks for a sanitised #55 Definition. No database or IPC."""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from planner import old, require, fields, Blocked, integer

AGENTS = ("codex","deepseek-harness","antigravity","minimax-code","cursor","grok-build")
SNAPSHOT = "1f0def67a4bcb18a814612e4665c9c057e0e041d"


def inspect(definition, blind=None, producers=None):
    require(fields(definition,"name goal nodes policy"),"DEFINITION")
    nodes, policy = definition["nodes"],definition["policy"]
    require(type(nodes) is list and 1<=len(nodes)<=32 and
            fields(policy,"parallel maxAgentTurns maxRetries ttlMinutes maxDepth"),"POLICY")
    for k,low,high in [("parallel",1,4),("maxAgentTurns",0,32),("maxRetries",0,3),
                       ("ttlMinutes",5,10080),("maxDepth",1,16)]:
        require(integer(policy[k],low) and policy[k]<=high,"LIMIT")
    known, pending, agents, issues = {},{},[],[]
    for n in nodes:
        require(fields(n,"id title kind agent dependsOn goal context acceptance priority links")
                and old.name(n["id"]) and re.fullmatch("[A-Za-z][A-Za-z0-9_-]{0,39}",n["id"])
                and n["id"] not in pending and old.names(n["dependsOn"])
                and n["kind"] in ("human","approval","checkpoint","agent")
                and (n["agent"] is None or (n["kind"]=="agent" and n["agent"] in AGENTS))
                and integer(n["priority"]) and n["priority"]<=9,"NODE")
        x = n["id"]
        pending[x] = set(n["dependsOn"])
        known[x] = n
        if n["kind"]=="agent":
            agents.append(x)
            if n["agent"] is None:
                issues.append(["UNASSIGNED",x])
    if len(agents)>policy["maxAgentTurns"]:
        issues.append(["TURN_SHORTFALL",len(agents)-policy["maxAgentTurns"]])
    done, layers, ancestors = set(),[],{}
    while pending:
        batch = sorted(x for x,d in pending.items() if d<=done)
        require(batch,"CYCLE_OR_MISSING")
        layers.append(batch)
        for x in batch:
            deps = pending.pop(x)
            ancestors[x] = deps.union(*(ancestors[d] for d in deps))
        done.update(batch)
    if len(layers)>policy["maxDepth"]:
        issues.append(["GRAPH_DEPTH",len(layers)])
    if blind is not None:
        require(old.name(blind) and blind in agents and old.names(producers) and producers
                and set(producers)<=known.keys()-{blind},"BLIND_SCOPE")
        for x in sorted(producers):
            if x in known[blind]["dependsOn"]:
                issues.append(["DIRECT_RESULT_VISIBLE",x,blind])
            elif x in ancestors[blind]:
                issues.append(["CHECK_TRANSITIVE_DISCLOSURE",x,blind])
            if known[x]["agent"] and known[x]["agent"]==known[blind]["agent"]:
                issues.append(["SAME_PROVIDER_REVIEW",x,blind])
        if not any({blind,*producers}<=ancestors[x] for x in known):
            issues.append(["NO_COMPARISON_JOIN",blind])
    return dict(snapshot=SNAPSHOT,definition_digest=old.digest(definition),dispatch=False,
                status="advisory",minimum_agent_turns=len(agents),dependency_layers=layers,
                blind_checked=blind is not None,issues=issues)


def demo(split):
    def node(x,kind,parents):
        return dict(id=x,title=x,kind=kind,agent=None,dependsOn=parents,
                    goal="Synthetic only",acceptance="Check fixture",priority=5,links=[],context="")
    return dict(name="Fixture",goal="Check one aggregate",
        policy=dict(parallel=1,maxAgentTurns=2 if split else 1,maxRetries=0,ttlMinutes=30,maxDepth=4),
        nodes=[node("input","human",[]),node("produce","agent",["input"]),
               node("check","agent",["input"] if split else ["produce"]),
               node("compare","human",["produce","check"])])


if __name__=="__main__":
    try:
        if len(sys.argv)==1:
            report=[inspect(demo(v),"check",["produce"]) for v in (False,True)]
        else:
            path=Path(sys.argv[1])
            require(len(sys.argv)>=4 and path.is_file() and path.stat().st_size<=262144,"USE_FILE_BLIND_PRODUCERS")
            report=inspect(json.loads(path.read_text(encoding="utf8"),object_pairs_hook=old.unique),
                           sys.argv[2],sys.argv[3:])
        print(json.dumps(report,indent=2))
    except (ValueError,OSError,Blocked,TypeError,RecursionError) as err:
        sys.exit(str(err) if isinstance(err,Blocked) else "INVALID_INPUT")
