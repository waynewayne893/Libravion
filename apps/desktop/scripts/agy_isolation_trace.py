"""Observe file-open boundaries of a child process.

Hardware breakpoints on ntdll!NtCreateFile and ntdll!NtOpenFile record the
path at syscall entry. This does not modify the user's Gemini configuration,
does not copy credentials, and does not treat an environment variable as proof.

A hit on the user-profile customization boundary terminates that child before
the syscall completes, so a failed isolation run does not get to execute the
hook command listed in the file it was about to open.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import queue
import re
import sys
import threading
import time
from ctypes import wintypes
from pathlib import Path

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
ntdll = ctypes.WinDLL("ntdll", use_last_error=True)

PROCESS_ALL = 0x1FFFFF
THREAD_ALL = 0x1FFFFF
DEBUG_PROCESS = 0x00000001
CREATE_NO_WINDOW = 0x08000000
STARTF_USESTDHANDLES = 0x00000100
EXCEPTION_DEBUG_EVENT = 1
CREATE_THREAD_DEBUG_EVENT = 2
CREATE_PROCESS_DEBUG_EVENT = 3
EXIT_PROCESS_DEBUG_EVENT = 5
LOAD_DLL_DEBUG_EVENT = 6
DBG_CONTINUE = 0x00010002
DBG_EXCEPTION_NOT_HANDLED = 0x80010001
EXCEPTION_BREAKPOINT = 0x80000003
EXCEPTION_SINGLE_STEP = 0x80000004
CONTEXT_AMD64 = 0x00100000
CONTEXT_CONTROL = CONTEXT_AMD64 | 0x1
CONTEXT_INTEGER = CONTEXT_AMD64 | 0x2
CONTEXT_DEBUG = CONTEXT_AMD64 | 0x10
CONTEXT_FLAGS = CONTEXT_CONTROL | CONTEXT_INTEGER | CONTEXT_DEBUG
INFINITE = 0xFFFFFFFF
STILL_ACTIVE = 259

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")


class STARTUPINFO(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("lpReserved", wintypes.LPWSTR),
        ("lpDesktop", wintypes.LPWSTR),
        ("lpTitle", wintypes.LPWSTR),
        ("dwX", wintypes.DWORD),
        ("dwY", wintypes.DWORD),
        ("dwXSize", wintypes.DWORD),
        ("dwYSize", wintypes.DWORD),
        ("dwXCountChars", wintypes.DWORD),
        ("dwYCountChars", wintypes.DWORD),
        ("dwFillAttribute", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.c_void_p),
        ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE),
        ("hStdError", wintypes.HANDLE),
    ]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
    ]


class EXCEPTION_RECORD(ctypes.Structure):
    pass


EXCEPTION_RECORD._fields_ = [
    ("ExceptionCode", wintypes.DWORD),
    ("ExceptionFlags", wintypes.DWORD),
    ("ExceptionRecord", ctypes.POINTER(EXCEPTION_RECORD)),
    ("ExceptionAddress", ctypes.c_void_p),
    ("NumberParameters", wintypes.DWORD),
    ("__unusedAlignment", wintypes.DWORD),
    ("ExceptionInformation", ctypes.c_ulonglong * 15),
]


class EXCEPTION_DEBUG_INFO(ctypes.Structure):
    _fields_ = [
        ("ExceptionRecord", EXCEPTION_RECORD),
        ("dwFirstChance", wintypes.DWORD),
    ]


class CREATE_THREAD_DEBUG_INFO(ctypes.Structure):
    _fields_ = [
        ("hThread", wintypes.HANDLE),
        ("lpThreadLocalBase", ctypes.c_void_p),
        ("lpStartAddress", ctypes.c_void_p),
    ]


class CREATE_PROCESS_DEBUG_INFO(ctypes.Structure):
    _fields_ = [
        ("hFile", wintypes.HANDLE),
        ("hProcess", wintypes.HANDLE),
        ("hThread", wintypes.HANDLE),
        ("lpBaseOfImage", ctypes.c_void_p),
        ("dwDebugInfoFileOffset", wintypes.DWORD),
        ("nDebugInfoSize", wintypes.DWORD),
        ("lpThreadLocalBase", ctypes.c_void_p),
        ("lpStartAddress", ctypes.c_void_p),
        ("lpImageName", ctypes.c_void_p),
        ("fUnicode", wintypes.WORD),
    ]


class EXIT_PROCESS_DEBUG_INFO(ctypes.Structure):
    _fields_ = [("dwExitCode", wintypes.DWORD)]


class LOAD_DLL_DEBUG_INFO(ctypes.Structure):
    _fields_ = [
        ("hFile", wintypes.HANDLE),
        ("lpBaseOfDll", ctypes.c_void_p),
        ("dwDebugInfoFileOffset", wintypes.DWORD),
        ("nDebugInfoSize", wintypes.DWORD),
        ("lpImageName", ctypes.c_void_p),
        ("fUnicode", wintypes.WORD),
    ]


class DEBUG_EVENT_UNION(ctypes.Union):
    _fields_ = [
        ("Exception", EXCEPTION_DEBUG_INFO),
        ("CreateThread", CREATE_THREAD_DEBUG_INFO),
        ("CreateProcessInfo", CREATE_PROCESS_DEBUG_INFO),
        ("ExitProcess", EXIT_PROCESS_DEBUG_INFO),
        ("LoadDll", LOAD_DLL_DEBUG_INFO),
        ("raw", ctypes.c_byte * 256),
    ]


class DEBUG_EVENT(ctypes.Structure):
    _fields_ = [
        ("dwDebugEventCode", wintypes.DWORD),
        ("dwProcessId", wintypes.DWORD),
        ("dwThreadId", wintypes.DWORD),
        ("_pad", wintypes.DWORD),
        ("u", DEBUG_EVENT_UNION),
    ]


class CONTEXT(ctypes.Structure):
    _fields_ = [
        ("P1Home", ctypes.c_uint64),
        ("P2Home", ctypes.c_uint64),
        ("P3Home", ctypes.c_uint64),
        ("P4Home", ctypes.c_uint64),
        ("P5Home", ctypes.c_uint64),
        ("P6Home", ctypes.c_uint64),
        ("ContextFlags", wintypes.DWORD),
        ("MxCsr", wintypes.DWORD),
        ("SegCs", wintypes.WORD),
        ("SegDs", wintypes.WORD),
        ("SegEs", wintypes.WORD),
        ("SegFs", wintypes.WORD),
        ("SegGs", wintypes.WORD),
        ("SegSs", wintypes.WORD),
        ("EFlags", wintypes.DWORD),
        ("Dr0", ctypes.c_uint64),
        ("Dr1", ctypes.c_uint64),
        ("Dr2", ctypes.c_uint64),
        ("Dr3", ctypes.c_uint64),
        ("Dr6", ctypes.c_uint64),
        ("Dr7", ctypes.c_uint64),
        ("Rax", ctypes.c_uint64),
        ("Rcx", ctypes.c_uint64),
        ("Rdx", ctypes.c_uint64),
        ("Rbx", ctypes.c_uint64),
        ("Rsp", ctypes.c_uint64),
        ("Rbp", ctypes.c_uint64),
        ("Rsi", ctypes.c_uint64),
        ("Rdi", ctypes.c_uint64),
        ("R8", ctypes.c_uint64),
        ("R9", ctypes.c_uint64),
        ("R10", ctypes.c_uint64),
        ("R11", ctypes.c_uint64),
        ("R12", ctypes.c_uint64),
        ("R13", ctypes.c_uint64),
        ("R14", ctypes.c_uint64),
        ("R15", ctypes.c_uint64),
        ("Rip", ctypes.c_uint64),
        ("rest", ctypes.c_byte * (1232 - 256)),
    ]


def _proto():
    kernel32.CreateProcessW.argtypes = [
        wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p,
        wintypes.BOOL, wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR,
        ctypes.POINTER(STARTUPINFO), ctypes.POINTER(PROCESS_INFORMATION),
    ]
    kernel32.CreateProcessW.restype = wintypes.BOOL
    kernel32.WaitForDebugEvent.argtypes = [ctypes.POINTER(DEBUG_EVENT), wintypes.DWORD]
    kernel32.WaitForDebugEvent.restype = wintypes.BOOL
    kernel32.ContinueDebugEvent.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.DWORD]
    kernel32.ContinueDebugEvent.restype = wintypes.BOOL
    kernel32.ReadProcessMemory.argtypes = [
        wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t),
    ]
    kernel32.ReadProcessMemory.restype = wintypes.BOOL
    kernel32.GetThreadContext.argtypes = [wintypes.HANDLE, ctypes.POINTER(CONTEXT)]
    kernel32.GetThreadContext.restype = wintypes.BOOL
    kernel32.SetThreadContext.argtypes = [wintypes.HANDLE, ctypes.POINTER(CONTEXT)]
    kernel32.SetThreadContext.restype = wintypes.BOOL
    kernel32.GetFinalPathNameByHandleW.argtypes = [
        wintypes.HANDLE, wintypes.LPWSTR, wintypes.DWORD, wintypes.DWORD,
    ]
    kernel32.GetFinalPathNameByHandleW.restype = wintypes.DWORD
    kernel32.DuplicateHandle.argtypes = [
        wintypes.HANDLE, wintypes.HANDLE, wintypes.HANDLE, ctypes.POINTER(wintypes.HANDLE),
        wintypes.DWORD, wintypes.BOOL, wintypes.DWORD,
    ]
    kernel32.DuplicateHandle.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    kernel32.TerminateProcess.argtypes = [wintypes.HANDLE, ctypes.c_uint]
    kernel32.TerminateProcess.restype = wintypes.BOOL
    kernel32.DebugActiveProcessStop.argtypes = [wintypes.DWORD]
    kernel32.DebugActiveProcessStop.restype = wintypes.BOOL
    kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
    kernel32.GetModuleHandleW.restype = ctypes.c_void_p
    kernel32.GetProcAddress.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    kernel32.GetProcAddress.restype = ctypes.c_void_p


_proto()


def proc_addr(name: bytes) -> int:
    base = kernel32.GetModuleHandleW("ntdll.dll")
    addr = kernel32.GetProcAddress(base, name)
    if not base or not addr:
        raise OSError(f"ntdll!{name.decode()} not found")
    return addr - base


NT_CREATE_RVA = proc_addr(b"NtCreateFile")
NT_OPEN_RVA = proc_addr(b"NtOpenFile")


def read_mem(process, addr, size):
    if not addr or size <= 0 or size > 1_000_000:
        return None
    buf = ctypes.create_string_buffer(size)
    got = ctypes.c_size_t()
    ok = kernel32.ReadProcessMemory(process, ctypes.c_void_p(addr), buf, size, ctypes.byref(got))
    if not ok or got.value == 0:
        return None
    return buf.raw[: got.value]


def nt_path_of_handle(process, handle_value: int) -> str:
    if not handle_value:
        return ""
    dup = wintypes.HANDLE()
    current = kernel32.GetCurrentProcess()
    ok = kernel32.DuplicateHandle(
        process, wintypes.HANDLE(handle_value), current, ctypes.byref(dup), 0, False, 0x2,
    )
    if not ok:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        n = kernel32.GetFinalPathNameByHandleW(dup, buf, 1024, 0)
        if n == 0 or n >= 1024:
            return ""
        return buf.value
    finally:
        kernel32.CloseHandle(dup)


def object_path(process, object_attributes: int) -> str:
    header = read_mem(process, object_attributes, 32)
    if not header or len(header) < 24:
        return ""
    root = int.from_bytes(header[8:16], "little")
    name_ptr = int.from_bytes(header[16:24], "little")
    name = ""
    if name_ptr:
        us = read_mem(process, name_ptr, 16)
        if us and len(us) >= 16:
            length = int.from_bytes(us[0:2], "little")
            buf = int.from_bytes(us[8:16], "little")
            if 0 < length <= 4096 and buf:
                raw = read_mem(process, buf, length)
                if raw:
                    name = raw.decode("utf-16-le", errors="replace")
    root_path = nt_path_of_handle(process, root) if root else ""
    if root_path and name:
        return root_path.rstrip("\\") + "\\" + name.lstrip("\\")
    return name or root_path


def normalize(path: str) -> str:
    text = path.replace("/", "\\")
    for prefix in ("\\??\\", "\\\\?\\"):
        if text.startswith(prefix):
            text = text[len(prefix):]
    return os.path.normcase(os.path.normpath(text)) if text else ""


def aligned_context() -> CONTEXT:
    raw = ctypes.create_string_buffer(ctypes.sizeof(CONTEXT) + 32)
    addr = ctypes.addressof(raw)
    aligned = (addr + 15) & ~15
    ctx = CONTEXT.from_address(aligned)
    ctx._keepalive = raw
    return ctx


class Tracer:
    def __init__(self, out_path: Path, isolated: Path | None, kill_on_customization: bool):
        self.out_path = out_path
        self.isolated = normalize(str(isolated)) if isolated else ""
        self.kill_on_customization = kill_on_customization
        self.user_gemini = normalize(str(Path.home() / ".gemini"))
        self.user_orca = normalize(str(Path.home() / ".orca"))
        self.processes = {}
        self.threads = {}
        self.interesting = []
        self.blocked = []
        self.open_count = 0
        self.unresolved = 0
        self.killed = False
        self.event_counts = {}
        self.armed_processes = 0
        self.dll_names = []
        self._fh = out_path.open("w", encoding="utf-8")

    def close(self):
        self._fh.close()

    def record(self, kind: str, path: str, pid: int, which: str):
        norm = normalize(path)
        cls = self.classify(norm)
        row = {"kind": kind, "class": cls, "pid": pid, "api": which, "path": norm}
        if cls != "other":
            self.interesting.append(row)
            self._fh.write(json.dumps(row, ensure_ascii=False) + "\n")
            self._fh.flush()
        if cls == "user-customization":
            self.blocked.append(row)
        return cls

    def classify(self, path: str) -> str:
        if not path:
            return "other"
        if self.isolated and (path == self.isolated or path.startswith(self.isolated + "\\")):
            return "isolated-home"
        markers = (
            "\\hooks.json", "\\config.json", "\\mcp_config.json", "\\plugins", "\\skills",
            "\\rules", "\\agents", "\\agents.md", "\\mcp",
        )
        in_user = path == self.user_gemini or path.startswith(self.user_gemini + "\\")
        in_orca = path == self.user_orca or path.startswith(self.user_orca + "\\")
        lower = path.lower()
        if in_user and any(mark in lower for mark in markers):
            return "user-customization"
        if in_orca and "hook" in lower:
            return "user-customization"
        if lower.endswith("\\hooks.json") or lower.endswith("\\.agents\\hooks.json"):
            if not (self.isolated and path.startswith(self.isolated + "\\")):
                return "user-customization"
        if in_user or in_orca:
            return "user-profile-other"
        return "other"

    def arm(self, process, thread, base: int):
        ctx = aligned_context()
        ctx.ContextFlags = CONTEXT_FLAGS
        if not kernel32.GetThreadContext(thread, ctypes.byref(ctx)):
            return False
        ctx.Dr0 = (base + NT_CREATE_RVA) & 0xFFFFFFFFFFFFFFFF
        ctx.Dr1 = (base + NT_OPEN_RVA) & 0xFFFFFFFFFFFFFFFF
        ctx.Dr7 = 0x5
        ctx.ContextFlags = CONTEXT_FLAGS
        return bool(kernel32.SetThreadContext(thread, ctypes.byref(ctx)))

    def arm_all(self, pid: int):
        base = self.processes[pid]["ntdll"]
        proc = self.processes[pid]["handle"]
        ok = True
        for tid, thread in list(self.threads.get(pid, {}).items()):
            if not self.arm(proc, thread, base):
                ok = False
        self.processes[pid]["armed"] = ok and bool(self.threads.get(pid))
        return ok

    def on_syscall(self, pid: int, tid: int, which: str) -> bool:
        proc = self.processes[pid]["handle"]
        thread = self.threads[pid][tid]
        ctx = aligned_context()
        ctx.ContextFlags = CONTEXT_FLAGS
        if not kernel32.GetThreadContext(thread, ctypes.byref(ctx)):
            return False
        # Hardware breakpoint fires before the stub. ObjectAttributes is arg3 (R8)
        # for both NtCreateFile and NtOpenFile.
        path = object_path(proc, ctx.R8)
        self.open_count += 1
        if not path:
            self.unresolved += 1
        cls = self.record("open", path, pid, which)
        ctx.EFlags |= 0x10000  # resume flag, so this instruction does not trap again
        ctx.Dr6 = 0
        ctx.ContextFlags = CONTEXT_FLAGS
        kernel32.SetThreadContext(thread, ctypes.byref(ctx))
        if cls == "user-customization" and self.kill_on_customization:
            self.killed = True
            kernel32.TerminateProcess(proc, 3)
            return True
        return False


def local_handle_path(handle) -> str:
    if not handle:
        return ""
    buf = ctypes.create_unicode_buffer(1024)
    n = kernel32.GetFinalPathNameByHandleW(handle, buf, 1024, 0)
    if n == 0 or n >= 1024:
        return ""
    return buf.value


def dll_name(info: LOAD_DLL_DEBUG_INFO) -> str:
    return local_handle_path(info.hFile)


def env_block(extra: dict[str, str], drop: set[str]) -> ctypes.Array:
    values = {}
    for key, value in os.environ.items():
        if key.upper() in drop or key.upper().startswith("ORCA_"):
            continue
        if any(part in key.upper() for part in ("KEY", "TOKEN", "SECRET", "PASSWORD", "CREDENTIAL")):
            continue
        values[key] = value
    values.update(extra)
    items = [f"{key}={value}" for key, value in values.items()]
    raw = ("\0".join(items) + "\0\0").encode("utf-16-le")
    buf = ctypes.create_string_buffer(raw)
    return buf


def summary(tracer: Tracer) -> dict:
    classes = {}
    for row in tracer.interesting:
        classes[row["class"]] = classes.get(row["class"], 0) + 1
    unique = {}
    for row in tracer.interesting:
        unique.setdefault(row["class"], set()).add(row["path"])
    return {
        "opensObserved": tracer.open_count,
        "unresolvedObjectNames": tracer.unresolved,
        "killedOnCustomization": tracer.killed,
        "classCounts": classes,
        "unique": {key: sorted(value) for key, value in unique.items()},
        "blockedPaths": [row["path"] for row in tracer.blocked],
        "eventCounts": tracer.event_counts,
        "armedProcesses": tracer.armed_processes,
        "dllSample": tracer.dll_names[:12],
    }


class SECURITY_ATTRIBUTES(ctypes.Structure):
    _fields_ = [
        ("nLength", wintypes.DWORD),
        ("lpSecurityDescriptor", ctypes.c_void_p),
        ("bInheritHandle", wintypes.BOOL),
    ]


kernel32.CreatePipe.argtypes = [
    ctypes.POINTER(wintypes.HANDLE), ctypes.POINTER(wintypes.HANDLE),
    ctypes.POINTER(SECURITY_ATTRIBUTES), wintypes.DWORD,
]
kernel32.CreatePipe.restype = wintypes.BOOL
kernel32.SetHandleInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD]
kernel32.SetHandleInformation.restype = wintypes.BOOL
kernel32.WriteFile.argtypes = [
    wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p,
]
kernel32.WriteFile.restype = wintypes.BOOL
kernel32.ReadFile.argtypes = [
    wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p,
]
kernel32.ReadFile.restype = wintypes.BOOL
kernel32.PeekNamedPipe.argtypes = [
    wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD),
    ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.DWORD),
]
kernel32.PeekNamedPipe.restype = wintypes.BOOL


def make_pipe():
    sa = SECURITY_ATTRIBUTES()
    sa.nLength = ctypes.sizeof(sa)
    sa.bInheritHandle = True
    read = wintypes.HANDLE()
    write = wintypes.HANDLE()
    if not kernel32.CreatePipe(ctypes.byref(read), ctypes.byref(write), ctypes.byref(sa), 0):
        raise OSError(f"CreatePipe failed: {ctypes.get_last_error()}")
    return read, write


def write_all(handle, data: bytes):
    view = ctypes.create_string_buffer(data)
    done = wintypes.DWORD()
    if not kernel32.WriteFile(handle, view, len(data), ctypes.byref(done), None):
        raise OSError(f"WriteFile failed: {ctypes.get_last_error()}")


def read_line(handle, deadline: float) -> str | None:
    buf = bytearray()
    while time.monotonic() < deadline:
        available = wintypes.DWORD()
        if not kernel32.PeekNamedPipe(handle, None, 0, None, ctypes.byref(available), None):
            return None
        if available.value == 0:
            time.sleep(0.01)
            continue
        chunk = ctypes.create_string_buffer(1)
        got = wintypes.DWORD()
        if not kernel32.ReadFile(handle, chunk, 1, ctypes.byref(got), None) or got.value == 0:
            return None
        if chunk.raw[:1] == b"\n":
            return buf.decode("utf-8", errors="replace").strip("\r")
        buf.extend(chunk.raw[:1])
        if len(buf) > 8_000_000:
            raise RuntimeError("ACP line exceeded 8MB")
    raise TimeoutError("timed out waiting for ACP output")


def run_debug(command: str, cwd: str, environment, isolated: Path | None, out_path: Path, kill: bool, timeout: float, pipes: dict | None, worker=None):
    tracer = Tracer(out_path, isolated, kill)
    si = STARTUPINFO()
    si.cb = ctypes.sizeof(si)
    flags = DEBUG_PROCESS | CREATE_NO_WINDOW
    env_ptr = None
    if environment is not None:
        flags |= 0x00000400
        env_ptr = ctypes.cast(environment, ctypes.c_void_p)
    if pipes:
        si.dwFlags = STARTF_USESTDHANDLES
        si.hStdInput = pipes["in_read"]
        si.hStdOutput = pipes["out_write"]
        si.hStdError = pipes["err_write"]
    pi = PROCESS_INFORMATION()
    cmdline = ctypes.create_unicode_buffer(command, max(len(command) + 8, 1024))
    ok = kernel32.CreateProcessW(
        None, cmdline, None, None, True, flags, env_ptr, cwd, ctypes.byref(si), ctypes.byref(pi),
    )
    if not ok:
        raise OSError(f"CreateProcess failed: {ctypes.get_last_error()}")
    if pipes:
        kernel32.CloseHandle(pipes["in_read"])
        kernel32.CloseHandle(pipes["out_write"])
        kernel32.CloseHandle(pipes["err_write"])
    alive = {pi.dwProcessId}
    deadline = time.monotonic() + timeout
    result_timeout = False
    worker_error = []
    if pipes:
        def drain_stderr(handle=pipes["err_read"]):
            total = 0
            while total < 2_000_000:
                available = wintypes.DWORD()
                if not kernel32.PeekNamedPipe(handle, None, 0, None, ctypes.byref(available), None):
                    return
                if available.value == 0:
                    time.sleep(0.05)
                    continue
                chunk = ctypes.create_string_buffer(min(4096, int(available.value)))
                got = wintypes.DWORD()
                if not kernel32.ReadFile(handle, chunk, len(chunk), ctypes.byref(got), None) or got.value == 0:
                    return
                total += int(got.value)
        threading.Thread(target=drain_stderr, daemon=True).start()
    if worker and pipes:
        def worker_main():
            try:
                worker(pipes)
            except Exception as exc:  # noqa: BLE001 - proof summary must keep the failure
                worker_error.append(EMAIL_RE.sub("[redacted-email]", f"{type(exc).__name__}: {exc}"))
        threading.Thread(target=worker_main, daemon=True).start()
    try:
        while time.monotonic() < deadline and (alive or tracer.processes):
            event = DEBUG_EVENT()
            if not kernel32.WaitForDebugEvent(ctypes.byref(event), 200):
                continue
            pid = event.dwProcessId
            tid = event.dwThreadId
            code = event.dwDebugEventCode
            tracer.event_counts[str(code)] = tracer.event_counts.get(str(code), 0) + 1
            cont = DBG_CONTINUE
            if code == CREATE_PROCESS_DEBUG_EVENT:
                info = event.u.CreateProcessInfo
                alive.add(pid)
                tracer.processes[pid] = {"handle": info.hProcess, "ntdll": 0, "armed": False}
                tracer.threads.setdefault(pid, {})[tid] = info.hThread
                if info.hFile:
                    kernel32.CloseHandle(info.hFile)
            elif code == CREATE_THREAD_DEBUG_EVENT:
                tracer.threads.setdefault(pid, {})[tid] = event.u.CreateThread.hThread
                if tracer.processes.get(pid, {}).get("ntdll"):
                    tracer.arm(
                        tracer.processes[pid]["handle"],
                        event.u.CreateThread.hThread,
                        tracer.processes[pid]["ntdll"],
                    )
            elif code == LOAD_DLL_DEBUG_EVENT:
                info = event.u.LoadDll
                name = dll_name(info).lower()
                if len(tracer.dll_names) < 12 and name:
                    tracer.dll_names.append(name)
                if name.endswith("\\ntdll.dll") and info.lpBaseOfDll:
                    tracer.processes[pid]["ntdll"] = int(info.lpBaseOfDll)
                    if tracer.arm_all(pid):
                        tracer.armed_processes += 1
                if info.hFile:
                    kernel32.CloseHandle(info.hFile)
            elif code == EXIT_PROCESS_DEBUG_EVENT:
                alive.discard(pid)
                tracer.processes.pop(pid, None)
                tracer.threads.pop(pid, None)
            elif code == EXCEPTION_DEBUG_EVENT:
                rec = event.u.Exception.ExceptionRecord
                if rec.ExceptionCode == EXCEPTION_SINGLE_STEP and pid in tracer.processes:
                    thread = tracer.threads.get(pid, {}).get(tid)
                    if thread:
                        ctx = aligned_context()
                        ctx.ContextFlags = CONTEXT_FLAGS
                        if kernel32.GetThreadContext(thread, ctypes.byref(ctx)):
                            base = tracer.processes[pid]["ntdll"]
                            which = ""
                            if ctx.Dr6 & 1 or ctx.Rip == ((base + NT_CREATE_RVA) & 0xFFFFFFFFFFFFFFFF):
                                which = "NtCreateFile"
                            elif ctx.Dr6 & 2 or ctx.Rip == ((base + NT_OPEN_RVA) & 0xFFFFFFFFFFFFFFFF):
                                which = "NtOpenFile"
                            if which:
                                tracer.on_syscall(pid, tid, which)
                            else:
                                cont = DBG_EXCEPTION_NOT_HANDLED
                        else:
                            cont = DBG_EXCEPTION_NOT_HANDLED
                    else:
                        cont = DBG_EXCEPTION_NOT_HANDLED
                elif rec.ExceptionCode != EXCEPTION_BREAKPOINT:
                    cont = DBG_EXCEPTION_NOT_HANDLED
            if not kernel32.ContinueDebugEvent(pid, tid, cont):
                break
            if tracer.killed or not alive:
                break
        if alive and not tracer.killed:
            kernel32.TerminateProcess(pi.hProcess, 4)
            result_timeout = True
        elif alive and tracer.killed:
            kernel32.TerminateProcess(pi.hProcess, 4)
    finally:
        kernel32.DebugActiveProcessStop(pi.dwProcessId)
        kernel32.CloseHandle(pi.hProcess)
        kernel32.CloseHandle(pi.hThread)
        tracer.close()
    result = summary(tracer)
    result["timedOut"] = result_timeout
    result["rootPid"] = pi.dwProcessId
    result["workerError"] = worker_error
    return result


def product_args(agy: Path, gemini: Path, log_file: Path) -> str:
    args = [
        str(agy), "acp", "--stdio", "--disable-telemetry",
        "--gemini-dir", str(gemini),
        "--app-data-dir", "antigravity-acp",
        "--include-default-customizations=false",
        "--log-file", str(log_file),
    ]
    return subprocess_command(args)


def subprocess_command(args: list[str]) -> str:
    def quote(part: str) -> str:
        if part == "":
            return '""'
        if any(ch in part for ch in ' \t"'):
            return '"' + part.replace('"', '\\"') + '"'
        return part
    return " ".join(quote(part) for part in args)


ALLOW = {
    "SYSTEMROOT", "WINDIR", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH", "APPDATA",
    "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "COMMONPROGRAMFILES",
    "COMMONPROGRAMFILES(X86)", "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "OS",
    "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "LANG", "LC_ALL", "USERNAME",
    "DSH_HOME", "DSH_AGENTS_HOME", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY",
    "SSL_CERT_FILE", "SSL_CERT_DIR",
}


def product_environment(gemini_home: str | None):
    values = {}
    for key, value in os.environ.items():
        if key.upper() in ALLOW:
            values[key] = value
    values["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true"
    if gemini_home:
        values["GEMINI_HOME"] = gemini_home
    items = [f"{key}={value}" for key, value in values.items()]
    raw = ("\0".join(items) + "\0\0").encode("utf-16-le")
    return ctypes.create_string_buffer(raw)


def text_bits(value, found: list[str]):
    if isinstance(value, dict):
        for key, item in value.items():
            if key in {"text", "content"} and isinstance(item, str):
                found.append(EMAIL_RE.sub("[redacted-email]", item)[:180])
            else:
                text_bits(item, found)
    elif isinstance(value, list):
        for item in value:
            text_bits(item, found)


def option_summary(options) -> list[dict]:
    out = []
    if not isinstance(options, list):
        return out
    for opt in options:
        if not isinstance(opt, dict):
            continue
        ident = str(opt.get("id") or "")
        category = str(opt.get("category") or "")
        if ident not in {"model", "thought_level", "reasoning_effort", "mode", "effort"} and category not in {"model", "thought_level", "mode"}:
            out.append({"id": ident, "category": category, "valuesOmitted": True})
            continue
        values = []
        for item in opt.get("options") or []:
            if isinstance(item, dict) and "value" in item:
                values.append({"value": item.get("value"), "name": item.get("name")})
        out.append({
            "id": ident,
            "category": category,
            "currentValue": opt.get("currentValue"),
            "optionCount": len(values),
            "options": values[:40],
        })
    return out


def acp_worker(pipes, workspace: str, notes: dict, prompt: bool):
    deadline = time.monotonic() + 170

    def send(obj):
        write_all(pipes["in_write"], (json.dumps(obj, separators=(",", ":")) + "\n").encode("utf-8"))

    def recv_result():
        while True:
            line = read_line(pipes["out_read"], deadline)
            if line is None:
                raise RuntimeError("ACP stdout closed")
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            method = msg.get("method")
            if method and msg.get("id") is not None:
                if method == "session/request_permission":
                    send({"jsonrpc": "2.0", "id": msg["id"], "result": {"outcome": {"outcome": "cancelled"}}})
                    notes["permissionCancelled"] = notes.get("permissionCancelled", 0) + 1
                else:
                    send({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "not accepted"}})
                    notes.setdefault("rejectedMethods", []).append(str(method))
                continue
            if method == "session/update":
                notes["updates"] = notes.get("updates", 0) + 1
                bits = []
                text_bits(msg.get("params"), bits)
                if bits:
                    notes.setdefault("texts", []).extend(bits[:4])
                continue
            if msg.get("id") is None:
                continue
            return msg

    send({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {
            "protocolVersion": 1,
            "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False},
            "clientInfo": {"name": "libravion-agy-isolation", "version": "0.1"},
        },
    })
    init = recv_result()
    if init.get("error"):
        notes["initialize"] = "error"
        notes["errorCode"] = init["error"].get("code")
        return
    notes["initialize"] = "ok"
    notes["agent"] = ((init.get("result") or {}).get("agentInfo") or {}).get("name")
    notes["agentVersion"] = ((init.get("result") or {}).get("agentInfo") or {}).get("version")
    send({
        "jsonrpc": "2.0", "id": 2, "method": "session/new",
        "params": {"cwd": workspace, "mcpServers": []},
    })
    created = recv_result()
    if created.get("error"):
        notes["sessionNew"] = "error"
        notes["errorCode"] = created["error"].get("code")
        return
    result = created.get("result") or {}
    notes["sessionNew"] = "ok"
    notes["configOptions"] = option_summary(result.get("configOptions"))
    session_id = result.get("sessionId")
    if not prompt or not isinstance(session_id, str):
        return
    send({
        "jsonrpc": "2.0", "id": 3, "method": "session/prompt",
        "params": {"sessionId": session_id, "prompt": [{"type": "text", "text": "Reply with exactly OK"}]},
    })
    prompted = recv_result()
    if prompted.get("error"):
        notes["prompt"] = "error"
        notes["errorCode"] = prompted["error"].get("code")
        return
    stop = (prompted.get("result") or {}).get("stopReason")
    notes["prompt"] = "ok"
    notes["stopReason"] = stop
    bits = []
    text_bits(prompted.get("result"), bits)
    if bits:
        notes.setdefault("texts", []).extend(bits[:4])


def open_pipes():
    in_read, in_write = make_pipe()
    out_read, out_write = make_pipe()
    err_read, err_write = make_pipe()
    kernel32.SetHandleInformation(in_write, 1, 0)
    kernel32.SetHandleInformation(out_read, 1, 0)
    kernel32.SetHandleInformation(err_read, 1, 0)
    return {
        "in_read": in_read, "in_write": in_write,
        "out_read": out_read, "out_write": out_write,
        "err_read": err_read, "err_write": err_write,
    }


def print_result(result: dict):
    public = {key: value for key, value in result.items() if key != "unique"}
    print(json.dumps(public, ensure_ascii=False))
    unique = result.get("unique") or {}
    for cls in ("user-customization", "user-profile-other", "isolated-home"):
        paths = unique.get(cls) or []
        print(f"CLASS {cls} {len(paths)}")
        for path in paths[:30]:
            print("PATH", cls, path)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["self-test", "agy-prompt", "agy-usage"], required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--gemini-dir")
    parser.add_argument("--workspace")
    parser.add_argument("--timeout", type=float, default=180)
    parser.add_argument("--gemini-home", action="store_true")
    args = parser.parse_args()
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    if args.mode == "self-test":
        target = str(Path.home() / ".gemini" / "config" / "hooks.json")
        script = out.with_suffix(".self.py")
        script.write_text("import pathlib\npathlib.Path(%r).read_bytes()[:4]\n" % target, encoding="utf-8")
        command = subprocess_command([sys.executable, str(script)])
        result = run_debug(command, str(out.parent), None, None, out, kill=False, timeout=args.timeout, pipes=None)
        hit = any(path.lower().endswith("\\config\\hooks.json") for path in result.get("blockedPaths", []))
        result["selfTestHitHooks"] = hit
        print_result(result)
        print("SELF_TEST", "PASS" if hit else "FAIL")
        return 0 if hit else 1

    agy = Path(os.environ["LOCALAPPDATA"]) / "agy" / "bin" / "agy.exe"
    gemini = Path(args.gemini_dir)
    workspace = Path(args.workspace)
    gemini.mkdir(parents=True, exist_ok=True)
    workspace.mkdir(parents=True, exist_ok=True)
    env = product_environment(str(gemini) if args.gemini_home else None)
    pipes = open_pipes()
    notes = {}
    if args.mode == "agy-usage":
        command = subprocess_command([str(agy), "usage", "--json"])
        def worker(pipe_set, notes=notes):
            raw = bytearray()
            while len(raw) < 200_000:
                available = wintypes.DWORD()
                if not kernel32.PeekNamedPipe(pipe_set["out_read"], None, 0, None, ctypes.byref(available), None):
                    break
                if available.value == 0:
                    time.sleep(0.05)
                    continue
                chunk = ctypes.create_string_buffer(min(4096, available.value))
                got = wintypes.DWORD()
                if not kernel32.ReadFile(pipe_set["out_read"], chunk, len(chunk), ctypes.byref(got), None):
                    break
                raw.extend(chunk.raw[:got.value])
            text = EMAIL_RE.sub("[redacted-email]", raw.decode("utf-8", errors="replace"))
            notes["usageBytes"] = len(raw)
            notes["usageLooksJson"] = text.lstrip().startswith("{") or text.lstrip().startswith("[")
            notes["usageHasQuotaWord"] = "quota" in text.lower() or "usage" in text.lower()
    else:
        log_file = gemini / "antigravity-acp" / "isolation-trace.log"
        log_file.parent.mkdir(parents=True, exist_ok=True)
        command = product_args(agy, gemini, log_file)
        def worker(pipe_set, notes=notes):
            acp_worker(pipe_set, str(workspace), notes, prompt=True)
    result = run_debug(
        command, str(workspace), env, gemini, out, kill=True, timeout=args.timeout, pipes=pipes, worker=worker,
    )
    result["notes"] = notes
    result["geminiHomeSet"] = bool(args.gemini_home)
    print_result(result)
    blocked = bool(result["blockedPaths"])
    print("ISOLATION", "FAIL" if blocked or result.get("workerError") else "PASS")
    return 2 if blocked else (1 if result.get("workerError") or result.get("timedOut") else 0)


if __name__ == "__main__":
    sys.exit(main())
