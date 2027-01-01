"""Run a private pair serially. Measure only the PIDs reported by this app."""
import ctypes as C
import hashlib
import json
import os
from pathlib import Path
import plistlib
import selectors
import sqlite3
import subprocess as sp
import sys
import tempfile
import time

lib = C.CDLL("/usr/lib/libproc.dylib")
mach = C.CDLL("/usr/lib/libSystem.B.dylib")
scale = (C.c_uint32 * 2)()
assert mach.mach_timebase_info(scale) == 0
ticks_ms = scale[0] / scale[1] / 1e6
MAGIC = "com.libravion.desktop.personal"


class VisibilityChanged(RuntimeError):
    pass


def usage(pid):
    # Darwin rusage_info_v2. CPU counters are in Mach timebase units.
    a = (C.c_uint64 * 40)()
    if lib.proc_pid_rusage(pid, 2, C.byref(a)):
        return None
    return [round((a[2]+a[3]) * ticks_ms, 3), a[8], a[9]]  # CPU ms, RSS, footprint


def ledger():
    sessions = []
    agents = ["dsh", "antigravity", "minimax-code", "dsh"]
    body = "## 离线性能回放\n\n这是 **合成内容**，用于比较会话打开与渲染。 " + ("中英文混排 synthetic note 与历史消息展示。 " * 45)
    for i in range(100):
        sid = "ab-s-" + str(i)
        history = []
        for j in range(128 if i < 4 else 20):
            rid = f"r{i}-{j}"
            end = f"\n\n- 已处理\n- 测试内容\n\nEND{i}Z{j}"
            text = body[:1024-len(end)] + end
            assert len(text) == 1024
            history.append(dict(request=rid, prompt=f"合成请求 {i} / {j}", state="completed",
                                cancelRegistered=False, reconciled=False,
                                outcome=dict(runtimeId="synthetic", sessionId=sid, requestId=rid, jsonRpcId=j,
                                             text=text, messageId=None, stopReason="end_turn", businessResult="text",
                                             usageUpdates=[], textChunks=16, permissionRequested=False, stopConfirmed=False)))
        sessions.append(dict(id=f"local-{i}", agent=agents[i%4], title=f"AB-{i}", nativeSessionId=sid,
                             createdAt=1700000000-i, cwd="synthetic", turns=history))
    return json.dumps(dict(schema=1, sessions=sessions), ensure_ascii=False, separators=(",",":")).encode()


def launch(binary, folder, init):
    profile = folder / MAGIC
    env = dict(LIBRAVION_GUI_NO_PROVIDER="1", LIBRAVION_DATA_ROOT=str(profile), LV_AB_INIT=str(int(init)),
               HOME=str(folder/"home"), CFFIXED_USER_HOME=str(folder/"home"), TMPDIR=str(folder/"temp"),
               PATH="/usr/bin:/bin", LANG="en_US.UTF-8")
    records, points, ids = [], [], {}
    log = folder / ("init.err" if init else "run.err")
    start = time.monotonic()
    def sample():
        tick = round(1000 * (time.monotonic()-start), 3)
        metrics = {key: usage(pid) for key,pid in ids.items()}
        points.append([tick,metrics])
        return tick
    with log.open("xb") as err:
        p = sp.Popen([binary], cwd=folder, env=env, stdout=sp.PIPE, stderr=err, bufsize=0)
    ids["app"] = p.pid
    sel = selectors.DefaultSelector()
    sel.register(p.stdout, selectors.EVENT_READ)
    buf = b""
    try:
        while True:
            if time.monotonic()-start > 52:
                raise TimeoutError(str([x["stage"] for x in records]))
            sample()
            if not sel.select(0.02):
                continue
            chunk = os.read(p.stdout.fileno(), 65536)
            if not chunk:
                break
            buf += chunk
            while b"\n" in buf:
                line,buf = buf.split(b"\n",1)
                if not line.startswith(b"LVAB "):
                    continue
                row = json.loads(line[5:])
                stage = row["stage"]
                if stage == "pids":
                    for key in ("web","gpu","net"):
                        pid = row.pop(key)
                        if pid > 1 and pid not in ids.values():
                            name = C.create_string_buffer(256)
                            n = lib.proc_name(pid, name, 256)
                            if n > 0 and b"WebKit" in name.value and usage(pid):
                                ids[key] = pid
                            else:
                                print("unavailable WebKit counter", key, n, bool(usage(pid)), flush=True)
                    row["roles"] = list(ids)
                row["wallMs"] = sample()
                row["idx"] = len(points)-1
                records.append(row)
                print(stage, row["wallMs"], row.get("roles", ""), "hidden" if row.get("hidden") else "",
                      row if stage in ("fail","window") else "", flush=True)
        assert p.wait(timeout=8) == 0
    finally:
        sel.close()
        if p.poll() is None:
            p.terminate()  # Only the specific app started here, no pattern-based cleanup.
            p.wait(timeout=10)
    index = {x["stage"]:x for x in records}
    error = index.get("fail",{}).get("error","")
    if error in ("Error: visibility changed during run","Error: hidden after frames") or (
        error == "Error: history layout" and index["fail"].get("hidden") is True) or (
        not error and any(x.get("hidden") for x in records if x["stage"] != "shell")):
        assert "starts" in index and not any(index["starts"]["counts"].values())
        raise VisibilityChanged(records)
    assert "done" in index and "fail" not in index, (records, folder)
    assert "starts" in index and not any(index["starts"]["counts"].values())
    assert "pids" in index and "ready" in index
    assert set(index["pids"]["roles"]) == {"app","web","gpu","net"}
    assert not any(x["key"] for x in records if x["stage"]=="window")
    assert index["window"]["visible"]
    assert index["ready"]["rows"] == (0 if init else 100)
    assert not any(x.get("hidden") for x in records if x["stage"] != "shell")
    assert not any(f.is_file() for f in (profile/"providers").rglob("*"))
    with sqlite3.connect((profile/"workspace-v1/workspace.sqlite3").as_uri()+"?mode=ro",uri=True) as conn:
        assert conn.execute("PRAGMA quick_check").fetchone()[0]=="ok"
        assert conn.execute("PRAGMA user_version").fetchone()[0]==14
    return {"events": records, "samples": points}


def run(bundle, fixture, out, version, pair):
    meta = plistlib.loads((bundle/"Contents/Info.plist").read_bytes())
    assert meta["CFBundleIdentifier"] in ("org.libravion.lab.p686." + version,
                                         "org.libravion.lab.p686.p2." + version,
                                         "org.libravion.lab.p686.p3." + version) and meta["OfflineBenchmarkOnly"]
    binary = bundle/"Contents/MacOS/Libravion"
    assert binary.resolve() == binary
    sp.run(["codesign","--verify","--deep","--strict",bundle],check=True)
    folder = Path(tempfile.mkdtemp(prefix="lv686-ab-", dir="/private/tmp"))
    print("Pair",pair,version,folder, flush=True)
    assert folder.resolve()==folder and folder.stat().st_mode & 0o777==0o700
    for d in ("home","temp"):
        (folder/d).mkdir(mode=0o700)
    (folder/"benchmark-only").touch(exist_ok=False)
    empty = launch(binary,folder,True)
    dest = folder/MAGIC/"workspace-v1/native-preview/preview.json"
    dest.parent.mkdir(exist_ok=True)
    with dest.open("xb") as stream:
        stream.write(fixture)
    time.sleep(.45)
    load = os.getloadavg()
    loaded = launch(binary,folder,False)
    assert dest.read_bytes()==fixture
    record = dict(version=version,pair=pair,build=meta["LibravionSourceCommit"],timebase=list(scale),
                  loadBeforeHistory=load, loadAfterHistory=os.getloadavg(),
                  binarySHA256=hashlib.sha256(binary.read_bytes()).hexdigest(),
                  ledgerBytes=len(fixture),ledgerSHA256=hashlib.sha256(fixture).hexdigest(),
                  empty=empty,loaded=loaded)
    with (out/f"{version}-{pair}.json").open("x") as f:
        json.dump(record,f,separators=(",",":"))
    time.sleep(.45)


def visible_run(bundle, inputs, output, version, pair):
    first = len(list(output.glob(f"invalid-{version}-{pair}-*.json")))
    for attempt in range(first,first+8):
        try:
            return run(bundle, inputs, output, version, pair)
        except VisibilityChanged as interrupted:
            with (output/f"invalid-{version}-{pair}-{attempt}.json").open("x") as f:
                json.dump(interrupted.args[0],f)
            print("visibility interruption",pair,version,attempt,flush=True)
            if attempt == first+7:
                raise
            time.sleep(3)


if __name__ == "__main__":
    source, output = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    resume = sys.argv[4:] == ["--resume"]
    output.mkdir(exist_ok=resume)
    inputs = ledger()
    # Pair 0 checks both bundles. It is retained but never included in the timed cohorts.
    for n in range(0,int(sys.argv[3])+1):
        for v in (["before","after"] if n%2 else ["after","before"]):
            bundle = source/v/"Libravion.app"
            capture = output/f"{v}-{n}.json"
            if resume and capture.exists():
                prior = json.loads(capture.read_text())
                assert prior["version"] == v and prior["pair"] == n
                assert prior["ledgerSHA256"] == hashlib.sha256(inputs).hexdigest()
                assert prior["binarySHA256"] == hashlib.sha256((bundle/"Contents/MacOS/Libravion").read_bytes()).hexdigest()
                assert (bundle/"Contents/Resources/Scenario.js").read_bytes() == Path(__file__).with_name("Scenario.js").read_bytes()
                print("kept valid capture",v,n,flush=True)
            else:
                visible_run(bundle,inputs,output,v,n)
        trials = [json.loads((output/f"{v}-{n}.json").read_text()) for v in ("before","after")]
        for group in ("burstCheck","pacedCheck","historyCheck"):
            digests = [next(e["digest"] for e in t["loaded"]["events"] if e["stage"]==group) for t in trials]
            assert len(set(digests)) == 1
        print("valid pair", n, flush=True)
