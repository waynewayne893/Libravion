"""Offline advisory checks for a sanitised #55 Definition. No database or IPC."""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parent))
from planner import old, require, fields, Blocked, integer

AGENTS = ("codex","deepseek-harness","antigravity","minimax-code","cursor","grok-build")
SNAPSHOT = "809119f54be969c062ff0468ef1bc8d3052a5e39"


def optional_fields(obj, required, extras):
    return (isinstance(obj, dict) and set(required.split()) <= obj.keys()
            and obj.keys() <= set((required + " " + extras).split()))


def check_roles(known, ancestors, issues):
    """Static subset of Build 320 routing. History and actual sessions remain host-only."""
    pairs = {}
    for key, node in known.items():
        role, peer, fallback = (node.get(k) for k in ("role", "blindPeer", "fallback"))
        require(role in (None, "planner", "coordinator", "executor", "auditor", "integrator")
                and (fallback is None or (fallback in AGENTS and fallback != node["agent"]))
                and (node["kind"] == "agent" or not any((role, peer, fallback)))
                and (peer is None or (role == "auditor" and old.name(peer))), "ROLE")
        if role != "auditor":
            continue
        upstream = set(ancestors[key])
        if peer is not None:
            require(peer in known and known[peer]["kind"] == "agent"
                    and known[peer].get("role") in (None, "executor")
                    and peer not in pairs, "BLIND_PEER")
            pairs[peer] = key
            upstream.add(peer)
            for field in ("goal", "acceptance", "context", "links", "dependsOn"):
                if node[field] != known[peer][field]:
                    issues.append(["PAIR_INPUT_MISMATCH", key, field])
            readers = [set(n["dependsOn"]) for n in known.values()
                       if {key, peer}.intersection(n["dependsOn"])]
            if not readers or any(not {key, peer} <= deps for deps in readers):
                issues.append(["PAIR_EARLY_OR_MISSING_JOIN", key])
        participants = [known[k] for k in upstream if known[k]["kind"] == "agent"]
        if not participants:
            issues.append(["MISSING_AUDIT_SOURCE", key])
        for member in participants:
            if node["agent"] and node["agent"] == member["agent"]:
                issues.append(["SAME_PROVIDER_REVIEW", member["id"], key])
    return pairs


def inspect(definition, blind=None, producers=None):
    require(fields(definition,"name goal nodes policy"),"DEFINITION")
    nodes, policy = definition["nodes"],definition["policy"]
    require(type(nodes) is list and 1<=len(nodes)<=32 and
            optional_fields(policy,"parallel maxAgentTurns maxRetries ttlMinutes maxDepth","delegation")
            and type(policy.get("delegation",False)) is bool,"POLICY")
    for k,low,high in [("parallel",1,4),("maxAgentTurns",0,32),("maxRetries",0,3),
                       ("ttlMinutes",5,10080),("maxDepth",1,16)]:
        require(integer(policy[k],low) and policy[k]<=high,"LIMIT")
    known, pending, agents, issues = {},{},[],[]
    for n in nodes:
        require(optional_fields(n,"id title kind agent dependsOn goal context acceptance priority links",
                                "role fallback blindPeer")
                and all(type(n[k]) is str for k in ("title","goal","context","acceptance"))
                and type(n["links"]) is list and all(type(link) is str for link in n["links"])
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
    pairs = check_roles(known, ancestors, issues)
    if blind is not None:
        require(old.name(blind) and blind in agents and old.names(producers) and producers
                and set(producers)<=known.keys()-{blind},"BLIND_SCOPE")
        for x in sorted(producers):
            if x in known[blind]["dependsOn"]:
                issues.append(["DIRECT_RESULT_VISIBLE",x,blind])
            elif x in ancestors[blind]:
                issues.append(["CHECK_TRANSITIVE_DISCLOSURE",x,blind])
            if (known[x]["agent"] and known[x]["agent"]==known[blind]["agent"]
                    and ["SAME_PROVIDER_REVIEW",x,blind] not in issues):
                issues.append(["SAME_PROVIDER_REVIEW",x,blind])
        if blind in set().union(*(ancestors[x] for x in producers)):
            issues.append(["REVERSE_DISCLOSURE",blind])
        if not any({blind,*producers} <= set(known[x]["dependsOn"]) for x in known):
            issues.append(["NO_COMPARISON_JOIN",blind])
    return dict(snapshot=SNAPSHOT,definition_digest=old.digest(definition),dispatch=False,
                status="advisory",minimum_agent_turns=len(agents),dependency_layers=layers,
                blind_checked=blind is not None or bool(pairs),declared_pairs=pairs,issues=issues)


def proposal(brief):
    """Generate a #55-shaped, unassigned draft. No implicit authority or turn budget."""
    from planner import advise
    advice = advise(brief)
    workers = advice["workers"]

    def step(key, kind, deps, goal, acceptance):
        return dict(id=key, title=key, kind=kind, agent=None, dependsOn=deps, goal=goal,
                    context="", acceptance=acceptance, priority=5, links=[])

    source = brief["version"] + " / " + ", ".join(brief["sources"])
    nodes = [step("freeze", "human", [], "Confirm input scope and references: " + source,
                  "Only approved raw references. No conclusions, scores or previous attempts.")]
    for worker in workers:
        goal = brief["goal"] + "\n" + brief["deliverable"] + "\n" + brief["limits"]
        nodes.append(step(worker, "agent", ["freeze"], goal, "\n".join(brief["criteria"])))
    nodes[1]["role"] = "executor"
    if len(workers) == 2:
        nodes[2].update(role="auditor", blindPeer="produce")
        nodes.append(step("compare", "human", workers, "Compare both sealed results per criterion",
                          "Record unresolved conflicts and shared source risks."))
    nodes.append(step("accept", "approval", [nodes[-1]["id"]], "Human acceptance",
                      "Verify evidence and resolve conflicts first."))
    definition = dict(name=brief["task"], goal=brief["goal"], nodes=nodes,
                      policy=dict(parallel=min(len(workers), brief["slots"]), maxAgentTurns=0,
                                  maxRetries=0, ttlMinutes=30, maxDepth=4, delegation=False))
    return dict(definition=definition, reasons=[advice["reason"], "brief " + advice["binding"],
                "Unassigned, zero turns. Confirm permissions, budget and fresh sessions separately."])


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
            require((len(sys.argv)==2 or len(sys.argv)>=4) and path.is_file() and path.stat().st_size<=262144,"USE_FILE_BLIND_PRODUCERS")
            data = json.loads(path.read_text(encoding="utf8"),object_pairs_hook=old.unique)
            if fields(data, "definition reasons"):
                data = data["definition"]
            report = inspect(data) if len(sys.argv)==2 else inspect(data,sys.argv[2],sys.argv[3:])
        print(json.dumps(report,indent=2))
    except (ValueError,OSError,Blocked,TypeError,RecursionError) as err:
        sys.exit(str(err) if isinstance(err,Blocked) else "INVALID_INPUT")
