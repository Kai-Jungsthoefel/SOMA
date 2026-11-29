"""Build: model.py ausfuehren, dann STEP + GLB + Mapping schreiben und den Stand in .soma/build.json festhalten.

Einmal-Prozess, funktioniert ohne App (E24). Jeder Lauf schreibt build.json, auch bei Fehlern, damit App und
Agent dieselbe strukturierte Rueckmeldung bekommen (Status, Fehlerort, Warnungen).
"""
import contextlib
import json
import os
import runpy
import sys
import time
import traceback
import uuid
from pathlib import Path

import cadquery as cq

from . import components, cqcompat, measure, mesher, parmesh, params, registry

DEFAULT_ENTRY = "model.py"
# Fassung von model.glb, model.map.json und geometry/. Die App zeigt beim Oeffnen den letzten Build ohne neu zu bauen, aber
# nur, wenn build.json diese Nummer traegt (app/src/main/build.ts, OUTPUT_FORMAT). Erhoehen, sobald sich daran etwas aendert,
# das der Viewer braucht: dann baut die App jedes Projekt beim naechsten Oeffnen einmal neu.
OUTPUT_FORMAT = 1
REFERENCE_GROUP = "Reference"  # Baugruppe der Referenzteile in output/model.step
# So lange wartet ein Build auf einen anderen desselben Modells. Unter dem Zeitlimit der App (10 min, app/src/main/build.ts),
# damit sie eine verstaendliche Meldung bekommt statt eines abgebrochenen Prozesses
LOCK_WAIT_S = float(os.environ.get("SOMA_BUILD_LOCK_WAIT_S") or 540)


class BuildError(Exception):
    """Fehler mit Ort, der dem Nutzer/Agenten sinnvoll angezeigt werden kann."""

    def __init__(self, message, file=None, line=None, kind="BuildError", tb=""):
        super().__init__(message)
        self.message, self.file, self.line, self.kind, self.tb = message, file, line, kind, tb


if os.name == "nt":
    import msvcrt

    def _try_lock(f):
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False

    def _unlock(f):
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
        except OSError:
            pass
else:
    import fcntl

    def _try_lock(f):
        try:
            fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False

    def _unlock(f):
        try:
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)
        except OSError:
            pass


@contextlib.contextmanager
def build_lock(root, wait=None):
    """Nur ein Build je Modell zur selben Zeit. Die App baut nach jeder Aenderung, der Agent ruft danach `soma build` im
    Terminal: Gleichzeitig schrieben beide in dieselben Dateien, und model.map.json konnte auf ein BREP zeigen, das der
    andere Build schon geloescht hatte. Die Sperre gehoert dem Betriebssystem und endet mit dem Prozess, auch nach einem
    Absturz bleibt also nichts haengen. Laesst sich die Sperrdatei nicht anlegen, wird ohne Sperre gebaut wie bisher."""
    wait = LOCK_WAIT_S if wait is None else wait
    geo = Path(root) / ".soma" / "geometry"  # in .gitignore und nie in der ZIP
    # What the caller learns: since when (time.time()) it waited for another build, None when the lock was free
    info = {"waited_since": None}
    try:
        geo.mkdir(parents=True, exist_ok=True)
        f = open(geo / "build.lock", "a+b")
    except OSError:
        yield info
        return
    try:
        t0 = time.monotonic()
        told = False
        while not _try_lock(f):
            if info["waited_since"] is None:
                info["waited_since"] = time.time()
            if not told:
                print("Waiting for another build of this model to finish (the app or another terminal) ...", file=sys.stderr, flush=True)
                told = True
            if time.monotonic() - t0 > wait:
                raise BuildError(f"Another build of this model has been running for more than {wait:.0f} s (the app or "
                                 "soma build in a terminal). Build again once it has finished.", kind="BuildBusy")
            time.sleep(0.2)
        try:
            yield info
        finally:
            _unlock(f)
    finally:
        f.close()


def write_atomic(path, write, tmp_dir):
    """Datei ueber eine Zwischendatei ersetzen: Wer sie gerade liest (Viewer, Messdienst), sieht nie eine halbe.
    `write(tmp)` schreibt den Inhalt. Haelt jemand die Datei so offen, dass Windows das Ersetzen verweigert (Python oeffnet
    ohne FILE_SHARE_DELETE, ebenso Virenscanner), kurz nochmal versuchen, zuletzt direkt schreiben wie frueher."""
    path, tmp = Path(path), Path(tmp_dir) / f"{uuid.uuid4().hex}.{Path(path).name}.tmp"
    result = write(tmp)
    for _ in range(30):
        try:
            os.replace(tmp, path)
            return result
        except PermissionError:
            time.sleep(0.1)
    result = write(path)
    try:
        tmp.unlink()
    except OSError:
        pass
    return result


def read_project_json(root):
    p = root / ".soma" / "project.json"
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _rel(path, root):
    try:
        return Path(path).resolve().relative_to(root.resolve()).as_posix()
    except (ValueError, OSError):
        return str(path)


def _error_from_exception(exc, root):
    """Fehlerort bestimmen: SyntaxError traegt ihn selbst, sonst der letzte Traceback-Rahmen im Projektordner.
    Der Traceback wird auf Projektzeilen gekuerzt (interne soma-/cadquery-Rahmen sind fuer Agent und Nutzer Rauschen)."""
    frames = traceback.extract_tb(exc.__traceback__)
    mine = [f for f in frames if _is_inside(f.filename, root)]
    file = line = None
    if isinstance(exc, SyntaxError) and exc.filename and _is_inside(exc.filename, root):
        file, line = _rel(exc.filename, root), exc.lineno
    elif mine:
        file, line = _rel(mine[-1].filename, root), mine[-1].lineno
    if mine or isinstance(exc, SyntaxError):
        tb = "".join(traceback.StackSummary.from_list(mine).format()) + "".join(traceback.format_exception_only(type(exc), exc))
    else:
        tb = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
    msg = f"{type(exc).__name__}: {exc}"
    return BuildError(msg, file=file, line=line, kind=type(exc).__name__, tb=tb)


def _is_inside(path, root):
    if str(path).startswith("<"):  # Pseudo-Dateien wie <frozen runpy> gehoeren nie zum Projekt
        return False
    try:
        Path(path).resolve().relative_to(root.resolve())
        return True
    except (ValueError, OSError):
        return False


# Einstiegspunkt und Namensraum des letzten erfolgreichen run_model(). Animationen importieren daraus (`from model import
# ...`), statt das ganze Modell ein zweites Mal auszufuehren (animrun._run_file).
LAST_RUN = None
# Hinweis des letzten run_model(), wenn die Teile aus show_object()/result kamen (Kompatibilitaetsmodus, E100), sonst None
COMPAT_WARNING = None


@contextlib.contextmanager
def model_as_module(root):
    """For a script next to the model (an analysis, E84): `from model import ...` gets the namespace of the run that just
    happened instead of running the model again, and add_part() there adds nothing. Without this a second run would
    register every part again ("Part name ... is already taken"). Animations and drawings do the same in their runners."""
    import types
    registry.IGNORE_ADD = True
    mod_name, old_mod = None, None
    if LAST_RUN and Path(LAST_RUN[0]).resolve().parent == Path(root).resolve() and LAST_RUN[0].stem.isidentifier():
        script, ns = LAST_RUN
        mod_name, old_mod = script.stem, sys.modules.get(script.stem)
        mod = types.ModuleType(mod_name)
        mod.__dict__.update(ns)
        mod.__name__, mod.__file__ = mod_name, str(script)
        sys.modules[mod_name] = mod
    try:
        yield
    finally:
        registry.IGNORE_ADD = False
        if mod_name:
            if old_mod is None:
                sys.modules.pop(mod_name, None)
            else:
                sys.modules[mod_name] = old_mod


def run_model(root, entry=None):
    """Fuehrt den Einstiegspunkt aus und liefert die registrierten Bauteile."""
    root = Path(root).resolve()
    entry = entry or read_project_json(root).get("entry") or DEFAULT_ENTRY
    script = (root / entry)
    if not script.is_file():
        raise BuildError(
            f"Entry point {entry!r} not found. Create {DEFAULT_ENTRY} or set \"entry\" in .soma/project.json.",
            kind="EntryMissing")
    global LAST_RUN, COMPAT_WARNING
    registry.REGISTRY.clear()
    registry.IMPORT_WARNINGS.clear()
    COMPAT_WARNING = None
    params.begin(root)  # Werte des Nutzers aus parameters.json (Parameter-Panel)
    components.begin(root)  # component() looks in components/ of this model
    LAST_RUN = None
    old_cwd = os.getcwd()
    os.chdir(root)
    sys.path.insert(0, str(root))
    try:
        with cqcompat.hooks():
            LAST_RUN = (script, runpy.run_path(str(script), init_globals=cqcompat.script_globals(), run_name="__main__"))
            if not registry.REGISTRY:  # ein CadQuery-Skript ohne add_part()
                COMPAT_WARNING = cqcompat.register_shown(LAST_RUN[1], script)
    except BuildError:
        raise
    except SystemExit as e:
        if e.code not in (None, 0):
            raise BuildError(f"{entry} exited with code {e.code}", file=entry, kind="SystemExit")
    except BaseException as e:  # auch KeyboardInterrupt/Fehler im Nutzercode sauber melden
        raise _error_from_exception(e, root)
    finally:
        os.chdir(old_cwd)
        if sys.path and sys.path[0] == str(root):
            sys.path.pop(0)
    if not registry.REGISTRY:
        raise BuildError(
            "No part registered. Call add_part(name, obj) for every part "
            "(from soma import add_part). Plain CadQuery scripts work too with show_object(obj, name=...) "
            "or a variable result.", file=entry, kind="NoParts")
    return list(registry.REGISTRY)


def auto_tolerance(shapes):
    """Netztoleranz nach Bauteilgroesse (Phase 0: feste 0,05 mm ist fuer grosse Teile zu fein/langsam)."""
    diag = 0.0
    for s in shapes:
        bb = s.BoundingBox()
        diag = max(diag, (bb.xlen ** 2 + bb.ylen ** 2 + bb.zlen ** 2) ** 0.5)
    return max(0.01, min(0.2, diag * 0.0004))


TOL_PER_MM = 0.0004  # mesh deflection per mm of size, see auto_tolerance and mesh_tolerances


def _edge_diag(shape):
    """Diagonal of the bounding box of the edges. For choosing a mesh tolerance this is close enough (within 0.1 % on
    the boat from issue #13) and fast: the exact box (BoundingBox()) costs up to a second per freeform part."""
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    from OCP.TopAbs import TopAbs_EDGE
    from OCP.TopExp import TopExp_Explorer
    box = Bnd_Box()
    ex = TopExp_Explorer(shape.wrapped, TopAbs_EDGE)
    while ex.More():
        BRepBndLib.Add_s(ex.Current(), box, False)
        ex.Next()
    return 0.0 if box.IsVoid() else box.SquareExtent() ** 0.5


def mesh_tolerances(shapes):
    """Mesh tolerance of the model and of each part for the viewer. The model value is the one of auto_tolerance (at
    most 0.2 mm). A part larger than that gets its own, relative to its size: a 19 m mast at 0.2 mm took 96 s and
    390,000 triangles for one face, at 8 mm 0.3 s, and still looks round (the angle limit of 0.3 rad applies as well).
    Parts below 500 mm keep the model value, so small models are meshed exactly as before."""
    diags = [_edge_diag(s) for s in shapes]
    model = max(0.01, min(0.2, max(diags, default=0.0) * TOL_PER_MM))
    return model, [max(model, d * TOL_PER_MM) for d in diags]


def _assembly(name, items, taken):
    """Baugruppe aus Teilen mit Gruppenpfad, von unten nach oben gebaut (cq.Assembly kopiert beim Hinzufuegen).
    Gruppennamen werden ASCII und eindeutig, wie die Teilnamen (der STEP-Export verlangt beides)."""
    asm = cq.Assembly(name=name)
    for groups, p in items:
        if not groups:
            asm.add(p["shape"], name=p["step_name"], color=cq.Color(*p["color"]))
    order = []
    for groups, _ in items:
        if groups and groups[0] not in order:
            order.append(groups[0])
    for seg in order:
        sub_name = registry.ascii_name(seg)
        base, i = sub_name, 2
        while sub_name in taken:
            sub_name, i = f"{base}_{i}", i + 1
        taken.add(sub_name)
        asm.add(_assembly(sub_name, [(g[1:], p) for g, p in items if g and g[0] == seg], taken), name=sub_name)
    return asm


def step_assembly(parts, project_name):
    """The model as one STEP assembly named after the model, for output/model.step and `soma export --assembly`
    (issue #11). Groups become sub-assemblies, references go under "Reference" (E34, before E73 "Referenz")."""
    taken = {p["step_name"] for p in parts} | {REFERENCE_GROUP}
    root_name = registry.ascii_name(project_name)
    taken.add(root_name)
    asm = _assembly(root_name, [(p.get("group", ()), p) for p in parts if p["role"] != "reference"], taken)
    refs = [p for p in parts if p["role"] == "reference"]
    if refs:
        asm.add(_assembly(REFERENCE_GROUP, [(p.get("group", ()), p) for p in refs], taken), name=REFERENCE_GROUP)
    return asm


def write_outputs(root, parts, project_name):
    tol, tols = mesh_tolerances([p["shape"] for p in parts])
    timings = {}

    # Large models are meshed in worker processes (issue #16). They start first and mesh while this process writes the
    # STEP file and the geometry for measuring. Without workers the meshing happens below, after the STEP export as before
    t = time.perf_counter()
    meshing = parmesh.MeshJob([p["shape"] for p in parts], tols, 0.3).start()
    t_start = time.perf_counter() - t

    try:
        t = time.perf_counter()
        asm = step_assembly(parts, project_name)
        (root / "output").mkdir(exist_ok=True)
        asm.export(str(root / "output" / "model.step"))
        timings["step"] = time.perf_counter() - t

        t = time.perf_counter()
        (root / ".soma").mkdir(exist_ok=True)
        # Kennung dieses Builds: verbindet model.glb, model.map.json und die exakte Geometrie fuer das Messen (E9)
        build_id = uuid.uuid4().hex
        measure.write_geometry(root / ".soma", [p["shape"] for p in parts], build_id)
        done = meshing.result()
    finally:
        meshing.close()  # workers do not outlive a failed STEP export
    glb_parts, map_parts = [], []
    for i, p in enumerate(parts):
        pid = f"{i}:{p['step_name']}"
        bb = done[i]["bbox"]
        group = "/".join(p.get("group", ())) or None
        map_parts.append(dict(
            id=pid, name=p["name"], step_name=p["step_name"], role=p["role"], group=group,
            file=_rel(p["file"], root), line=p["line"], end_line=p["end_line"],
            bbox=[[round(v, 3) for v in bb[0]], [round(v, 3) for v in bb[1]]],
            volume=round(done[i]["volume"], 3)))
        if p.get("component"):  # instance of a component: the tree marks its group, the app reports its state
            map_parts[-1].update(component=p["component"]["name"], component_group=p["component"]["group"])
        # solid: geschlossener Koerper. Nur dann fuellt der Viewer die Schnittflaeche (bei offenen Flaechen waere das falsch)
        meta = dict(partId=pid, name=p["name"], role=p["role"], group=group, solid=bool(p["shape"].Solids()))
        # axis: Normteile werden in der Explosionsansicht entlang ihrer Achse herausgezogen
        if p.get("axis"):
            meta["axis"] = list(p["axis"])
        if p.get("component"):
            meta.update(component=p["component"]["name"], componentGroup=p["component"]["group"])
        glb_parts.append(dict(meta=meta, mesh=done[i]["mesh"], color=p["color"]))
    soma, geo = root / ".soma", root / ".soma" / "geometry"
    glb_size = write_atomic(soma / "model.glb", lambda p: mesher.write_glb(p, glb_parts), geo)
    text = json.dumps(dict(version=0, build=build_id, parts=map_parts), indent=1, ensure_ascii=False)
    write_atomic(soma / "model.map.json", lambda p: p.write_text(text, encoding="utf-8"), geo)
    measure.remove_old_geometry(soma, build_id)  # erst jetzt: model.map.json zeigt auf den neuen Stand
    timings["glb"] = time.perf_counter() - t + t_start
    return dict(glb_bytes=glb_size, tolerance=round(tol, 4), timings=timings, map_parts=map_parts,
                mesh_workers=meshing.n, notes=meshing.notes)


# Folders whose files are not read by a build (results, caches, Git). In .soma/ only project.json and the installed
# packages count, see _inputs_changed_since
_NOT_INPUT = {".git", ".soma", "output", "renders", "__pycache__", ".venv", "venv", "env", "node_modules"}
_MAX_INPUT_FILES = 20000


def _inputs_changed_since(root, t):
    """True when a file the build reads may have changed at or after `t` (time.time()), also when that cannot be told
    (too many files, unreadable folder): then building again is the safe answer."""
    def newer(p):
        return p.stat().st_mtime >= t
    try:
        for f in (root / ".soma" / "project.json",):
            if f.exists() and newer(f):
                return True
        # Packages installed into the model's environment (pip changes site-packages): its folders, not every file
        env = root / ".soma" / "env"
        if env.is_dir():
            for d in [env, *env.glob("Lib/site-packages"), *env.glob("lib/python*/site-packages")]:
                if newer(d):
                    return True
        n = 0
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if d not in _NOT_INPUT] if Path(dirpath) == root else                 [d for d in dirnames if d not in ("__pycache__", ".git")]
            if newer(Path(dirpath)):  # a file deleted or renamed in it
                return True
            for name in filenames:
                n += 1
                if n > _MAX_INPUT_FILES or newer(Path(dirpath) / name):
                    return True
    except OSError:
        return True
    return False


def _reuse_waited_build(root, waited_since):
    """After waiting for another build of this model (the app builds after every change, the agent runs `soma build`
    right after): its result, if nothing it read changed since it started. Building the same code again would only
    double the wait (issue #24: 2 x 110 s ran into the agent's time limit). None: build."""
    try:
        res = json.loads((root / ".soma" / "build.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    started, finished = res.get("started"), res.get("finished")
    if res.get("format") != OUTPUT_FORMAT or not isinstance(started, (int, float)) or not isinstance(finished, (int, float)):
        return None
    # The build that ended while this one waited, not an older one
    if finished < waited_since or started > finished:
        return None
    if res.get("status") == "ok" and not (root / "output" / "model.step").is_file():
        return None
    if _inputs_changed_since(root, started):
        return None
    res["reused"] = True
    return res


def run_build(project_dir, reuse=True):
    """Kompletter Build. Schreibt .soma/build.json und gibt das Ergebnis-Dict zurueck (status ok/error). Laeuft schon ein
    Build dieses Modells, wartet er darauf (build_lock) und liest den Code erst danach, baut also den neuesten Stand.
    `reuse`: Hat sich seit dem Start des abgewarteten Builds nichts geaendert, dessen Ergebnis nehmen (`reused`: True)."""
    root = Path(project_dir).resolve()
    try:
        with build_lock(root) as lock:
            if reuse and lock["waited_since"] is not None:
                res = _reuse_waited_build(root, lock["waited_since"])
                if res is not None:
                    return res
            return _run_build(root)
    except BuildError as e:  # nur die Sperre. build.json bleibt die des anderen Builds, der noch laeuft
        return dict(status="error", format=OUTPUT_FORMAT, warnings=[], timings={},
                    error=dict(kind=e.kind, message=e.message, file=None, line=None, traceback=""))


def _run_build(root):
    started = time.time()
    timings = {}
    result = dict(status="ok", format=OUTPUT_FORMAT, started=started, warnings=[])
    try:
        pj = read_project_json(root)
        t = time.perf_counter()
        parts = run_model(root, pj.get("entry"))
        timings["model"] = time.perf_counter() - t
        out = write_outputs(root, parts, pj.get("name") or root.name)
        timings.update(out["timings"])
        result.update(parts=[dict(name=p["name"], role=p["role"], file=p["file"], line=p["line"]) for p in out["map_parts"]],
                      glb_bytes=out["glb_bytes"], tolerance=out["tolerance"], mesh_workers=out["mesh_workers"])
        result["warnings"].extend(out["notes"])
        if COMPAT_WARNING:
            result["warnings"].append(COMPAT_WARNING)
        result["warnings"].extend(registry.IMPORT_WARNINGS)
        result["warnings"].extend(params.unused_warnings())
        # Zusatzpakete, die das Modell geladen hat, in requirements.txt (E67). Ein Fehler dabei kostet den Build nicht
        try:
            from . import env
            w = env.record_requirements(root)
        except Exception as e:  # noqa: BLE001
            w = f"requirements.txt could not be updated: {type(e).__name__}: {e}"
        if w:
            result["warnings"].append(w)
    except BuildError as e:
        result.update(status="error", error=dict(kind=e.kind, message=e.message, file=e.file, line=e.line, traceback=e.tb))
    except BaseException as e:  # Fehler im Ausgabeteil (Export, Mesher): melden statt abstuerzen
        err = _error_from_exception(e, root)
        result.update(status="error", error=dict(kind="OutputError", message=err.message, file=None, line=None, traceback=err.tb))
    # Parameter auch nach einem Fehler: Die App zeigt sie weiter, damit der Nutzer einen Wert zuruecknehmen kann, an dem
    # der Build scheiterte. Die Hinweise dazu (Wert ausserhalb des Bereichs) helfen beim Verstehen des Fehlers
    result["params"] = params.export(lambda f: _rel(f, root))
    result["warnings"][:0] = params.WARNINGS
    result["timings"] = {k: round(v, 3) for k, v in timings.items()}
    result["finished"] = time.time()
    try:
        geo = root / ".soma" / "geometry"
        geo.mkdir(parents=True, exist_ok=True)
        text = json.dumps(result, indent=1, ensure_ascii=False)
        write_atomic(root / ".soma" / "build.json", lambda p: p.write_text(text, encoding="utf-8"), geo)
    except OSError as e:
        result["warnings"].append(f"build.json could not be written: {e}")
    return result
