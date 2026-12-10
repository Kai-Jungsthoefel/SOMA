"""`soma mcp`: SOMA as an MCP server for agents outside the app (E113).

Claude Code, Codex, Cursor and other agents start it over stdio (Settings > General > External agents shows the
command). The agent edits the model's files with its own tools; this server adds what it cannot do by itself: open and
create models in SOMA, build, look at the model (render, screenshot of the window), show it to the user and save it.

The protocol is JSON-RPC 2.0, one message per line (MCP stdio transport). Written by hand instead of with the `mcp`
package: four methods do not justify a dozen more packages in the bundled Python. Requests run in threads, so a ping
is answered while a build runs.
"""
import base64
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

from . import __version__, bridge

PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
MAX_TEXT = 30000

INSTRUCTIONS = """\
SOMA is a CAD app. A model is Python code (CadQuery and the `soma` library) in a model folder, SOMA shows it in 3D.

How to work:
1. new_model (or open_model for an existing .soma file or folder). It starts SOMA if needed and returns the model folder.
   SOMA works on it without a window (headless) until you call show, so you can build and look first.
2. Read AGENTS.md in the model folder first: it explains the library, the commands and the rules, including the git
   commits after each step. Its skills are in .soma/skills/.
3. Edit model.py (and other files) in the folder with your own file tools.
4. build, then render and look at the picture. Fix and repeat.
5. show opens the SOMA window for the user (or brings it to the front), save writes the .soma file.
   A model the user should watch while you work: new_model or open_model with show: true.

The user may be working in the same window: say what you are doing, and never close or replace their work.

AGENTS.md is written for the agent in SOMA's own terminal, where `soma`, `python` and `pip` are on the PATH. You work
from outside, so where it says:
- `soma build` or `soma render`: use the build and render tools.
- another `soma …` command (export, analyze, drawing, anim, component …): use the soma tool.
- `pip install`: use install_packages, it installs into the model's own environment.
"""

# In a terminal of SOMA (its agent, E113): that agent has the soma commands of AGENTS.md and works in its own window.
# These tools would let it save the user's model under another name or open hidden windows, so it gets none of them
INSIDE = ("You run inside a terminal of SOMA, as the agent of the model that is open there. This server is for agents "
          "outside SOMA and offers you nothing: use the soma commands as AGENTS.md describes them.")


def inside_soma():
    return bool(os.environ.get("SOMA_APP") and os.environ.get("SOMA_APP_TOKEN"))


def _schema(props=None, required=()):
    return {"type": "object", "properties": props or {}, "required": list(required), "additionalProperties": False}


FOLDER = {"type": "string", "description": "The model folder (as new_model, open_model or status return it)."}
SHOW = {"type": "boolean", "description": "Show the SOMA window to the user right away (default: no window until show)."}
NAMES = {"type": "array", "items": {"type": "string"}}

TOOLS = [
    dict(name="status", description="The running SOMA windows and their open models (folder, .soma file, unsaved "
         "changes, build state). Call it first to find the model the user is working on.", inputSchema=_schema()),
    dict(name="new_model", description="Creates a new model in SOMA (starts SOMA if it is not running) and returns its "
         "folder. SOMA works on it without a window until show. Read AGENTS.md there before you write code.",
         inputSchema=_schema({"name": {"type": "string", "description": "Name of the model, e.g. \"Wall bracket\"."}, "show": SHOW})),
    dict(name="open_model", description="Opens a .soma file or a folder as a model in SOMA (starts SOMA if needed) and "
         "returns the model folder. SOMA works on it without a window until show. A model that is already open is not "
         "opened twice. A folder of your own becomes a model in place: SOMA shows its window and asks the user before "
         "it adds its files.",
         inputSchema=_schema({"path": {"type": "string", "description": "Full path of a .soma file or a folder."}, "show": SHOW}, ["path"])),
    dict(name="build", description="Builds the model (runs its code, writes STEP and the 3D view). Returns the parts, "
         "warnings or the error with its line. Works without SOMA running.",
         inputSchema=_schema({"folder": FOLDER, "force": {"type": "boolean", "description": "Build even if nothing changed."}}, ["folder"])),
    dict(name="render", description="A picture of the model as SOMA draws it, returned as an image to look at. Opens "
         "the model in SOMA without a window if no window has it. Use it after every change to check your work, also "
         "inside: hide what is in the way.",
         inputSchema=_schema({
             "folder": FOLDER,
             "view": {"type": "string", "description": "iso (default), front, back, left, right, top, bottom, or a "
                      "direction x,y,z from the model to the camera, e.g. 1,-2,1."},
             "hide": {**NAMES, "description": "Parts or groups to hide (\"Housing\", \"Housing/Lid\")."},
             "only": {**NAMES, "description": "Show only these parts or groups."},
             "fit": {**NAMES, "description": "Frame these parts or groups."},
             "zoom": {"type": "number", "description": "Closer than framed, e.g. 2."},
             "size": {"type": "string", "description": "Width x height in pixels, default 1280x800."},
             "anim": {"type": "string", "description": "Name of an animation: a still of it (with at) or a contact sheet."},
             "at": {"type": "number", "description": "Moment in the animation in seconds."},
             "sheet": {"type": "boolean", "description": "Contact sheet of the animation (stills with time)."},
             "result": {"type": "string", "description": "Show the result of an analysis (soma analyze) in color."},
             "video": {"type": "boolean", "description": "Video (MP4) of the animation (anim). You get its contact "
                       "sheet to look at."},
             "fps": {"type": "integer", "description": "Frames per second of the video, default 30."},
             "out": {"type": "string", "description": "Target file in the model folder (default: renders/...)."},
         }, ["folder"])),
    dict(name="screenshot", description="A picture of the SOMA window as the user sees it right now (3D view, code, "
         "panels). Only for a window that is shown. For the model itself render is better.", inputSchema=_schema({"folder": FOLDER}, ["folder"])),
    dict(name="show", description="Shows the user your work: opens the SOMA window with this model, or brings it to "
         "the front. Opens the model in SOMA first if no window has it.", inputSchema=_schema({"folder": FOLDER}, ["folder"])),
    dict(name="save", description="Saves the model as a .soma file (the file the user keeps and shares). The first "
         "time, give a path, or SOMA shows its window and asks the user where. A path later renames or moves the "
         "model's file: it is the same model, and its previous file goes into SOMA's backups. Models opened as a "
         "folder are saved in place already.",
         inputSchema=_schema({"folder": FOLDER, "path": {"type": "string", "description": "Full path of the .soma file, "
                              "only needed the first time or to rename or move the file."}}, ["folder"])),
    dict(name="install_packages", description="Installs extra Python packages for this model into its own "
         "environment (what AGENTS.md calls pip install). soma build records them in requirements.txt.",
         inputSchema=_schema({"folder": FOLDER, "packages": {**NAMES, "description": "Package names, optionally with a "
                              "version, e.g. [\"trimesh\", \"shapely>=2\"]."}}, ["folder", "packages"])),
    dict(name="soma", description="Runs another soma command in the model folder, as AGENTS.md describes them: export, "
         "analyze, drawing, anim, component, cadquery, fcstd, glb. Example: [\"export\", \"--all\", \"--format\", \"stl\"]. Returns its output.",
         inputSchema=_schema({"folder": FOLDER, "args": {**NAMES, "description": "Arguments after `soma`."}}, ["folder", "args"])),
]

# Only for the app itself, or with a tool of their own here
BLOCKED = {"mcp", "app", "serve", "warm", "env", "dxfview"}


class ToolError(Exception):
    pass


def _text(t, error=False):
    return {"content": [{"type": "text", "text": t}], "isError": error}


def _clip(t):
    return t if len(t) <= MAX_TEXT else f"[… {len(t) - MAX_TEXT} characters cut]\n" + t[-MAX_TEXT:]


def _folder(args, model=True):
    """The model folder of a tool call. `model`: it must be a SOMA model (.soma/project.json), not just any folder: a
    working folder SOMA discarded, or a folder of the user, would otherwise become half a model without a word."""
    f = args.get("folder")
    if not isinstance(f, str) or not f.strip():
        raise ToolError("folder is missing: the model folder as new_model, open_model or status return it.")
    p = Path(f).expanduser()
    if not p.is_absolute():
        raise ToolError(f"folder must be a full path: {f}")
    if not p.is_dir():
        raise ToolError(f"The folder does not exist: {f}")
    bridge.near(p)
    if model and not (p / ".soma" / "project.json").is_file():
        raise ToolError(f"This is not a SOMA model folder (no .soma/project.json): {f}. Use the folder that new_model, "
                        "open_model or status return; a folder of your own becomes a model with open_model.")
    return p.resolve()


def _run_soma(folder, argv, timeout=3600, window=None):
    """`soma` as a process of its own in the model folder: a build loads CadQuery and the model's packages (E67),
    neither belongs into this long-running server. `window`: the SOMA window to talk to, with the key for external
    agents, so the window tells the user and the switch in the settings applies."""
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1", "SOMA_PROJECT": str(folder)}
    for k in ("SOMA_APP", "SOMA_APP_TOKEN"):
        env.pop(k, None)
    if window and window.get("external"):
        env["SOMA_APP"], env["SOMA_APP_TOKEN"] = str(window["app"]), str(window["external"])
    try:
        r = subprocess.run([sys.executable, "-B", "-m", "soma", *argv], cwd=str(folder), env=env, stdin=subprocess.DEVNULL,
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)
    except subprocess.TimeoutExpired:
        raise ToolError(f"soma {' '.join(argv)} did not finish within {timeout // 60} minutes.") from None
    return r.returncode, (r.stdout or "") + (("\n" + r.stderr) if r.stderr.strip() else "")


def _model_text(m):
    lines = [f"Model \"{m.get('name')}\"", f"folder: {m.get('dir')}"]
    if m.get("folder"):
        lines.append("opened as a folder: its files are the model, saved in place")
    else:
        lines.append(f".soma file: {m.get('file') or 'not saved yet'}")
        if m.get("unsaved") is not None:
            lines.append(f"unsaved changes: {'yes' if m['unsaved'] else 'no'}")
    b = m.get("build")
    if b:
        lines.append(f"build: {b.get('state')}{' (code changed since)' if b.get('stale') else ''}")
    return "\n".join(lines)


def _switched_off(wins):
    return any(bridge.OFF == (w.get("status") or {}).get("error") for w in wins)


def _opened(m, shown):
    return (f"{_model_text(m)}\n\n" + ("The model is open in a SOMA window." if shown else
            "SOMA works on it without a window; show opens the window for the user."))


def tool_status(args):
    wins = bridge.windows()
    if not wins:
        if not bridge.external_allowed():
            return _text("No SOMA window is running. " + bridge.OFF)
        launch = bridge.launch_info()
        return _text("No SOMA window is running. " + ("new_model or open_model starts SOMA." if launch else
                     "SOMA was never started on this computer: ask the user to start it once."))
    parts = []
    for e in wins:
        st = e.get("status") or {}
        if not st.get("ok"):
            parts.append(f"SOMA window (process {e.get('pid')}): {st.get('error')}")
            continue
        w = st.get("window") or {}
        how = ", without a window (headless) until show" if w.get("headless") else ", minimized" if w.get("minimized") else ""
        head = f"SOMA window (process {st.get('pid')}, version {st.get('version')}{how})"
        m = st.get("model")
        parts.append(head + ":\n" + (_model_text(m) if m else "start page, no model open"))
    return _text("\n\n".join(parts))


def tool_new_model(args):
    name = args.get("name") or "New model"
    if not isinstance(name, str):
        raise ToolError("name must be text.")
    name = " ".join(name.split())[:80] or "New model"
    shown = bool(args.get("show"))
    pid = bridge.new_window("new", {"name": name}, f"--soma-new={name}", headless=not shown)
    m = bridge.wait_for_model(pid)["status"]["model"]
    return _text(f"{_opened(m, shown)}\nRead {Path(m['dir']) / 'AGENTS.md'} before you write code.")


def tool_open_model(args):
    p = args.get("path")
    if not isinstance(p, str) or not p.strip():
        raise ToolError("path is missing: the full path of a .soma file or a folder.")
    path = Path(p).expanduser()
    if not path.is_absolute():
        raise ToolError(f"path must be a full path: {p}")
    if not path.exists():
        raise ToolError(f"Not found: {p}")
    path = path.resolve()
    if path.is_file() and path.suffix.lower() not in (".soma", ".zip"):
        raise ToolError("Only .soma files (or older .zip models) and folders can be opened.")
    shown = bool(args.get("show"))
    open_now = bridge.window_for(path)
    if open_now:
        if shown:
            bridge.request(open_now, "show", {})
        return _text(f"{_model_text(bridge.model_of(open_now))}\n\nThis model is already open in SOMA.")
    pid = bridge.new_window("open", {"target": str(path)}, f"--soma-open={path}", headless=not shown)
    m = bridge.wait_for_model(pid)["status"]["model"]
    return _text(f"{_opened(m, shown)}\nWork in its folder; read AGENTS.md there first.")


def tool_build(args):
    folder = _folder(args)
    code, out = _run_soma(folder, ["build", *(["--force"] if args.get("force") else [])], timeout=1800)
    return _text(_clip(out.strip() or f"soma build ended with code {code}"), error=code != 0)


def _window(folder, open_it=False):
    """The window with this model. `open_it`: without one, SOMA opens the model without a window (headless)."""
    e = bridge.window_for(folder)
    if e:
        return e
    if _switched_off(bridge.windows()):
        raise ToolError(bridge.OFF)
    if open_it:
        return bridge.ensure_window(folder, headless=True)[0]
    raise ToolError("This model is not open in SOMA. Open it with open_model (or show) first.")


def tool_render(args):
    folder = _folder(args)
    argv = ["render", "--json"]
    for key in ("view", "size", "anim", "result"):
        v = args.get(key)
        if v not in (None, ""):
            argv.append(f"--{key}={v}")  # with = : a direction like -1,0,0 must not look like an option
    for key in ("hide", "only", "fit"):
        for n in args.get(key) or []:
            argv.append(f"--{key}={n}")
    if args.get("zoom") is not None:
        argv.append(f"--zoom={args['zoom']}")
    if args.get("at") is not None:
        argv.append(f"--at={args['at']}")
    if args.get("sheet"):
        argv.append("--sheet")
    if args.get("video"):
        argv.append("--video")
    if args.get("fps") is not None:
        argv.append(f"--fps={int(args['fps'])}")
    if args.get("out"):
        argv.append(f"--out={args['out']}")
    try:
        win = _window(folder, open_it=True)
    except (ToolError, bridge.BridgeError) as e:
        raise ToolError(f"render draws with SOMA's viewer. {e}") from None
    code, out = _run_soma(folder, argv, timeout=900, window=win)
    res = None
    for line in reversed(out.strip().splitlines()):
        try:
            res = json.loads(line)
            break
        except ValueError:
            continue
    if code != 0 or not isinstance(res, dict):
        return _text(_clip(out.strip() or "soma render failed"), error=True)
    content = []
    notes = [f"Note: {w}" for w in res.get("warnings", [])]
    for f in res.get("files", []):
        p = folder / f
        notes.append(f"written: {f}")
        if p.suffix.lower() == ".png" and p.is_file():
            content.append({"type": "image", "data": base64.b64encode(p.read_bytes()).decode("ascii"), "mimeType": "image/png"})
    return {"content": [{"type": "text", "text": "\n".join(notes) or "rendered"}, *content], "isError": False}


def tool_screenshot(args):
    folder = _folder(args)
    r = bridge.request(_window(folder), "screenshot", {"project": str(folder)})
    if not r.get("ok"):
        raise ToolError(r.get("error") or "No screenshot.")
    note = "" if r.get("visible", True) else " It is hidden right now, so the user does not see it and the picture may be old."
    return {"content": [{"type": "text", "text": f"The SOMA window, {r.get('width')} x {r.get('height')} pixels.{note}"},
                        {"type": "image", "data": r["png"], "mimeType": "image/png"}], "isError": False}


def tool_show(args):
    folder = _folder(args)
    if not bridge.window_for(folder) and _switched_off(bridge.windows()):
        raise ToolError(bridge.OFF)
    e, opened = bridge.ensure_window(folder, headless=False)
    r = bridge.request(e, "show", {"project": str(folder)})
    if not r.get("ok"):
        raise ToolError(r.get("error") or "SOMA could not show the window.")
    w = r.get("window") or {}
    text = ("Opened in SOMA and brought to the front." if opened else "The SOMA window with the model is in front.")
    if w and not w.get("focused"):
        text += " (The system kept the focus on another program: the window flashes in the taskbar.)"
    return _text(text)


def tool_save(args):
    folder = _folder(args)
    target = args.get("path")
    body = {"project": str(folder)}
    if target:
        t = Path(str(target)).expanduser()
        if not t.is_absolute():
            raise ToolError(f"path must be a full path: {target}")
        if t.suffix.lower() != ".soma":
            raise ToolError(f"A SOMA model is saved as a .soma file: {target}")
        body["target"] = str(t)
    # The user may have to answer a question in SOMA (where to save, replace a file): wait for them
    r = bridge.request(_window(folder, open_it=True), "save", body, timeout=900)
    if r.get("cancelled"):
        return _text("The user cancelled saving.", error=True)
    if r.get("copied"):
        return _text("The model file was saved elsewhere in the meantime, so the user made a copy instead: a new model, "
                     "now open in SOMA in a folder of its own. This model was not saved.", error=True)
    if not r.get("ok"):
        raise ToolError(r.get("error") or "Saving failed.")
    lines = [f"Saved: {r.get('zipPath')}"] + [f"Note: {w}" for w in r.get("warnings", [])]
    prev = r.get("previous") or {}
    if prev.get("backup"):
        lines.append(f"The previous file {prev.get('path')} is in SOMA's backups now: {prev['backup']}")
    elif prev.get("kept"):
        lines.append(f"Note: {prev['kept']}")
    return _text("\n".join(lines))


def tool_soma(args):
    folder = _folder(args)
    argv = args.get("args")
    if not isinstance(argv, list) or not argv or not all(isinstance(a, str) for a in argv):
        raise ToolError("args must be a list of words, e.g. [\"export\", \"--all\", \"--format\", \"stl\"].")
    if argv[0] in BLOCKED:
        raise ToolError(f"soma {argv[0]} is not available here.")
    if argv[0] == "build":
        return tool_build({"folder": str(folder), "force": "--force" in argv})
    if argv[0] == "render":
        raise ToolError("Use the render tool: it returns the picture, also for videos (video: true).")
    if argv[0] in ("pip", "install"):
        raise ToolError("Use install_packages: it installs into the model's own environment.")
    code, out = _run_soma(folder, argv)
    return _text(_clip(out.strip() or f"soma {argv[0]} ended with code {code}"), error=code != 0)


def tool_install_packages(args):
    folder = _folder(args)
    pkgs = args.get("packages")
    if not isinstance(pkgs, list) or not pkgs or not all(isinstance(x, str) and x.strip() for x in pkgs):
        raise ToolError("packages must be a list of package names, e.g. [\"trimesh\"].")
    # Names only: an option (--index-url, -r file, -e path) would let a call install from anywhere or change pip itself
    bad = [x for x in pkgs if x.strip().startswith("-") or any(c in x for c in "/\\")]
    if bad:
        raise ToolError(f"Only package names (with an optional version) are allowed: {', '.join(bad)}")
    from . import env as penv
    res = penv.ensure(folder)
    if not res.get("ok"):
        raise ToolError(res.get("error") or "The model's environment could not be set up.")
    envdir = penv.env_dir(folder)
    py = envdir / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    # As in SOMA's terminals: the base's pip works on the model's environment (PIP_PYTHON) and reads its pip.ini there,
    # which pins the packages of the base, so nothing replaces e.g. the numpy CadQuery needs
    run_env = {**os.environ, "PIP_PYTHON": str(py), "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    for k in ("SOMA_APP", "SOMA_APP_TOKEN"):
        run_env.pop(k, None)
    try:
        r = subprocess.run([sys.executable, "-B", "-m", "pip", "install", *[x.strip() for x in pkgs]], cwd=str(folder),
                           env=run_env, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=1800)
    except subprocess.TimeoutExpired:
        raise ToolError("pip install did not finish within 30 minutes.") from None
    out = (r.stdout or "") + (("\n" + r.stderr) if r.stderr.strip() else "")
    return _text(_clip(out.strip() or f"pip ended with code {r.returncode}"), error=r.returncode != 0)


HANDLERS = {
    "status": tool_status, "new_model": tool_new_model, "open_model": tool_open_model, "build": tool_build,
    "render": tool_render, "screenshot": tool_screenshot, "show": tool_show, "save": tool_save,
    "install_packages": tool_install_packages, "soma": tool_soma,
}


def call_tool(name, args):
    """One tool call, as MCP's tools/call and `soma app` (cli.py) make it. Errors come back as text, never raised."""
    if inside_soma():
        return _text(INSIDE, error=True)
    fn = HANDLERS.get(name)
    if not fn:
        return _text(f"Unknown tool: {name}", error=True)
    if not isinstance(args, dict):
        return _text("arguments must be an object.", error=True)
    try:
        return fn(args)
    except (ToolError, bridge.BridgeError) as e:
        return _text(str(e), error=True)
    except Exception as e:  # never end the server over one tool call
        return _text(f"{name} failed: {type(e).__name__}: {e}", error=True)


class Server:
    def __init__(self, out):
        self.out = out
        self.lock = threading.Lock()
        self.running = []

    def send(self, msg):
        data = (json.dumps(msg, ensure_ascii=False) + "\n").encode("utf-8")
        with self.lock:
            self.out.write(data)
            self.out.flush()

    def reply(self, mid, result=None, error=None):
        msg = {"jsonrpc": "2.0", "id": mid}
        if error is not None:
            msg["error"] = error
        else:
            msg["result"] = result
        self.send(msg)


    def handle(self, msg):
        method, mid, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
        if mid is None:
            return  # notifications (initialized, cancelled): nothing to answer
        if method == "initialize":
            asked = params.get("protocolVersion")
            self.reply(mid, {
                "protocolVersion": asked if asked in PROTOCOLS else PROTOCOLS[0],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "soma", "title": "SOMA", "version": __version__},
                "instructions": INSIDE if inside_soma() else INSTRUCTIONS,
            })
        elif method == "ping":
            self.reply(mid, {})
        elif method == "tools/list":
            self.reply(mid, {"tools": [] if inside_soma() else TOOLS})
        elif method == "tools/call":
            self.reply(mid, call_tool(params.get("name"), params.get("arguments") or {}))
        else:
            self.reply(mid, error={"code": -32601, "message": f"Method not found: {method}"})

    def run(self, stdin):
        for raw in stdin:
            line = raw.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except ValueError:
                self.reply(None, error={"code": -32700, "message": "Parse error"})
                continue
            for m in (msg if isinstance(msg, list) else [msg]):
                if not isinstance(m, dict) or "method" not in m:
                    continue  # answers to requests of ours: there are none
                t = threading.Thread(target=self._safe, args=(m,), daemon=True)
                t.start()
                self.running = [x for x in self.running if x.is_alive()] + [t]
        # The client closed stdin: answer what is still running (a script piping requests in), then end
        for t in self.running:
            t.join()

    def _safe(self, m):
        try:
            self.handle(m)
        except Exception as e:
            if m.get("id") is not None:
                self.reply(m["id"], error={"code": -32603, "message": f"{type(e).__name__}: {e}"})


def main():
    # stdout belongs to the protocol: anything else printed by mistake goes to stderr, where clients log it
    out = sys.stdout.buffer
    sys.stdout = sys.stderr
    Server(out).run(sys.stdin.buffer)
    return 0
