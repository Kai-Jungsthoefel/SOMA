"""Connection to running SOMA windows, for `soma mcp` (external agents, E113) and `soma render`.

Every SOMA window is a process of its own. Each one writes `bridges/<pid>.json` into the app data: the address of its
local service, its keys and the model it has open (app/src/main/bridge.ts). `launch.json` next to it says how to start
SOMA when no window runs. A file can outlive its process (crash): a window only counts when it answers.

Headless (E113): a window started with `--soma-headless` works without showing itself, the same app with the same code,
until `show`, a question to the user, or the user opening the same model. Unused for a while, it ends by itself.
"""
import http.client
import json
import os
import subprocess
import sys
import time
from pathlib import Path


class BridgeError(Exception):
    pass


def _same(a, b):
    try:
        return os.path.normcase(str(Path(a).resolve())) == os.path.normcase(str(Path(b).resolve()))
    except OSError:
        return False


_near = []


def near(folder):
    """A model folder this process works on: a working folder of the app (<app data>/workspaces/<id>) names the app data
    it belongs to, also when that is not the usual place (a profile of its own, the tests)."""
    try:
        p = Path(folder).resolve()
    except OSError:
        return
    if p.parent.name == "workspaces" and p.parent.parent not in _near:
        _near.append(p.parent.parent)


def data_dirs():
    """App data folders where SOMA may live, the likely one first. SOMA_USER_DATA wins (tests, a moved profile)."""
    env = os.environ.get("SOMA_USER_DATA")
    if env:
        return [Path(env)]
    known = list(_near)
    home = Path.home()
    if sys.platform == "win32":
        base = [Path(os.environ["LOCALAPPDATA"])] if os.environ.get("LOCALAPPDATA") else []
        names = ["soma"]
    elif sys.platform == "darwin":
        base = [home / "Library" / "Application Support"]
        names = ["SOMA", "soma-app"]
    else:
        base = [Path(os.environ["XDG_CONFIG_HOME"])] if os.environ.get("XDG_CONFIG_HOME") else [home / ".config"]
        names = ["SOMA", "soma-app"]
    return known + [d for d in (b / n for b in base for n in names) if d not in known]


def _alive(pid):
    """Whether a process with this id runs. A file of a crashed window would otherwise cost a connection attempt, and on
    Windows a refused connection to 127.0.0.1 takes about two seconds. Not os.kill(pid, 0): on Windows that ends the
    process. Unsure counts as alive, the request then decides."""
    if not isinstance(pid, int) or pid <= 0:
        return True
    if sys.platform == "win32":
        try:
            import ctypes
            k = ctypes.windll.kernel32
            h = k.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
            if not h:
                return k.GetLastError() == 5  # access denied: it exists
            try:
                code = ctypes.c_ulong()
                return not k.GetExitCodeProcess(h, ctypes.byref(code)) or code.value == 259  # STILL_ACTIVE
            finally:
                k.CloseHandle(h)
        except Exception:
            return True
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except OSError:
        return True


def _entries():
    for d in data_dirs():
        folder = d / "bridges"
        try:
            files = sorted(folder.glob("*.json"), key=lambda f: f.stat().st_mtime, reverse=True)
        except OSError:
            continue
        for f in files:
            try:
                e = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if isinstance(e, dict) and e.get("app") and e.get("token") and _alive(e.get("pid")):
                e["_file"] = str(f)
                yield e


def request(entry, route, body=None, timeout=30, external=True):
    """POST to a window. `external`: with the key for external agents (missing when the user switched them off)."""
    key = entry.get("external") if external else entry.get("token")
    if not key:
        raise BridgeError(OFF)
    host, _, port = str(entry["app"]).rpartition(":")
    try:
        conn = http.client.HTTPConnection(host or "127.0.0.1", int(port), timeout=timeout)
        conn.request("POST", f"/v1/{route}", json.dumps(body or {}).encode("utf-8"),
                     {"Content-Type": "application/json", "X-Soma-Token": key})
        resp = conn.getresponse()
        data = json.loads(resp.read().decode("utf-8") or "{}")
    except (OSError, ValueError) as e:
        raise BridgeError(f"The SOMA window (process {entry.get('pid')}) does not answer: {e}") from None
    if not isinstance(data, dict):
        raise BridgeError("The SOMA window sent an unexpected answer.")
    return data


def windows(external=True):
    """The running SOMA windows: their file entry plus `status` (window and model) as they answer right now."""
    out, seen = [], set()
    for e in _entries():
        if e.get("pid") in seen:
            continue
        try:
            st = request(e, "status", timeout=3, external=external)
        except BridgeError as err:
            if "switched off" in str(err):
                e["status"] = {"ok": False, "error": str(err)}
                out.append(e)
            continue
        seen.add(e.get("pid"))
        e["status"] = st
        out.append(e)
    return out


def model_of(e):
    st = e.get("status") or {}
    return st.get("model") if st.get("ok") else None


def window_for(folder, external=True):
    """The window that has the model in `folder` open (its folder, or its .soma file), or None."""
    for e in windows(external):
        m = model_of(e)
        if m and (_same(m.get("dir", ""), folder) or (m.get("file") and _same(m["file"], folder))):
            return e
    return None


def internal_connection(folder):
    """Address and internal key of the window with this model, for `soma render` from a shell without the app's
    environment. Several windows each have their own service: the one with this model counts, not the newest one."""
    near(folder)
    e = window_for(folder, external=False)
    return (str(e["app"]), str(e["token"])) if e else None


OFF = ("External agents are switched off in SOMA (Settings > General > External agents). "
       "Ask the user to switch them on.")


def external_allowed():
    """The setting in settings.json, for when no window runs to ask. Unreadable counts as the default (on)."""
    for d in data_dirs():
        try:
            s = json.loads((d / "settings.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        ext = s.get("external") if isinstance(s, dict) else None
        if isinstance(ext, dict) and ext.get("allow") is False:
            return False
        return True
    return True


def launch_info():
    for d in data_dirs():
        try:
            info = json.loads((d / "launch.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(info, dict) and info.get("exe") and Path(info["exe"]).exists():
            return info
    return None


def start_window(flag, headless=False):
    """Starts a SOMA window of its own, with `--soma-open=<path>` or `--soma-new=<name>`. Returns its process id."""
    if not external_allowed():
        raise BridgeError(OFF)
    info = launch_info()
    if not info:
        raise BridgeError("SOMA is not running, and it was never started on this computer (or it was moved). "
                          "Ask the user to start SOMA once, then try again.")
    args = [info["exe"], *[str(a) for a in info.get("args") or []], "--soma-window", *(["--soma-headless"] if headless else []), flag]
    # Never on the pipes of the caller: `soma mcp` talks JSON on its stdout, and SOMA outlives this process
    kw = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    if sys.platform == "win32":
        kw["creationflags"] = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kw["start_new_session"] = True
    env = {k: v for k, v in os.environ.items() if k not in ("SOMA_APP", "SOMA_APP_TOKEN", "SOMA_PROJECT", "ELECTRON_RUN_AS_NODE")}
    try:
        return subprocess.Popen(args, env=env, **kw).pid
    except OSError as e:
        raise BridgeError(f"SOMA could not be started ({info['exe']}): {e}") from None


def wait_for_model(pid, timeout=180, match=None):
    """Waits until the window with this process id has a model open. `match(model)` may require a particular one."""
    end = time.monotonic() + timeout
    answered = False
    while time.monotonic() < end:
        for e in _entries():
            if e.get("pid") != pid:
                continue
            try:
                st = request(e, "status", timeout=3)
            except BridgeError as err:
                if "switched off" in str(err):
                    raise
                continue
            answered = True
            m = st.get("model") if st.get("ok") else None
            if m and (match is None or match(m)):
                e["status"] = st
                return e
            # The window could not open its model (a broken file, the user cancelled a question): say why right away
            if not m and st.get("openError"):
                raise BridgeError(f"SOMA could not open the model: {st['openError']}")
        time.sleep(0.5)
    if answered:
        raise BridgeError("SOMA is open but has not opened the model yet. It may be waiting for the user to answer a "
                          "question in its window. Ask the user, then call status.")
    raise BridgeError("SOMA did not start in time. Ask the user to look whether a SOMA window opened.")


def any_window(external=True):
    """A running window that answers, to start others through it (same app, same settings). None if there is none."""
    wins = windows(external)
    for e in wins:
        if (e.get("status") or {}).get("ok"):
            return e
    if any((e.get("status") or {}).get("error") == OFF for e in wins):
        raise BridgeError(OFF)
    return None


def new_window(route, body, flag, headless):
    """A new SOMA window (`open` a model or a `new` one) through a running window, else by starting SOMA."""
    e = any_window()
    if e:
        r = request(e, route, {**body, "headless": bool(headless)})
        if not r.get("ok"):
            raise BridgeError(r.get("error") or "SOMA could not open a new window.")
        return int(r["pid"])
    return start_window(flag, headless)


def ensure_window(folder, headless=True):
    """The window with the model in `folder`; without one, SOMA opens it (headless: without showing a window)."""
    near(folder)
    e = window_for(folder)
    if e:
        return e, False
    folder = Path(folder).resolve()
    pid = new_window("open", {"target": str(folder)}, f"--soma-open={folder}", headless)
    return wait_for_model(pid, match=lambda m: _same(m.get("dir", ""), folder)), True
