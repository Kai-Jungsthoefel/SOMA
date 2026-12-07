import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { affectsAnimation, affectsBuild } from '../shared/editable';

/** Ordner, die nie einen Build oder eine Neuanzeige der Dateiliste ausloesen (Ausgaben wuerden sich sonst selbst anstossen). */
export const IGNORED_TOP = new Set(['.git', '.soma', 'output', 'exports', '__pycache__', 'node_modules', '.venv', 'venv', 'env']);

const topSegment = (rel: string) => rel.split(/[\\/]/)[0] ?? '';
/** Markierungen (E16) und Kopien der Skills stehen im Dateibaum: Änderungen dort frischen die Liste auf, bauen aber nie. */
const isShown = (rel: string) => /^\.soma[\\/](feedback|skills)([\\/]|$)/i.test(rel);
const isIgnored = (rel: string) => IGNORED_TOP.has(topSegment(rel)) || rel.split(/[\\/]/).includes('__pycache__');
/** `soma build` schreibt build.json als Letztes, auch wenn der Agent im Terminal baut statt die App. */
const isBuildResult = (rel: string) => /^\.soma[\\/]build\.json$/i.test(rel);
/** Zeichnungen (E76): neuer Index von `soma drawing build` (auch aus dem Terminal) oder eine geänderte Zeichnungsdatei. */
const isDrawing = (rel: string) => /^\.soma[\\/]drawings[\\/]index\.json$/i.test(rel) || /^drawings[\\/][^\\/]+\.py$/i.test(rel);
/** Quelltext-Aenderung: dieselbe Regel wie beim Speichern im Editor (src/shared/editable.ts). */
const isSource = affectsBuild;

/**
 * Beobachtet den Projektordner. `onSource` bei relevanten Aenderungen (fuer Auto-Build), `onFiles` fuer die Dateiliste,
 * `onAnim` bei Aenderungen an animations/*.py (E58), `onBuilt` bei einem neuen Build-Ergebnis, `onDrawings` bei neuen
 * Zeichnungen (entprellt). Gibt eine Funktion zum Beenden zurueck. Fehler des Watchers werden verschluckt: ohne Watcher bleibt der Knopf.
 */
export function watchProject(dir: string, onSource: (rel: string | null) => void, onFiles: () => void, onAnim: (rel: string) => void = () => {},
  onBuilt: () => void = () => {}, onDrawings: () => void = () => {}): () => void {
  let filesTimer: NodeJS.Timeout | null = null;
  let drawTimer: NodeJS.Timeout | null = null;
  let watcher: fs.FSWatcher | null = null;
  try {
    watcher = watchTree(dir, (_evt, filename) => {
      const rel = filename ? String(filename) : '';
      if (rel && isBuildResult(rel)) { onBuilt(); return; }
      if (rel && isDrawing(rel)) {
        if (drawTimer) clearTimeout(drawTimer);
        drawTimer = setTimeout(onDrawings, 300);
      }
      if (rel && isIgnored(rel) && !isShown(rel)) return;
      if (rel && affectsAnimation(rel)) onAnim(rel.replace(/\\/g, '/'));
      else if (!rel || (isSource(rel) && !isShown(rel))) onSource(rel || null);
      if (filesTimer) clearTimeout(filesTimer);
      filesTimer = setTimeout(onFiles, 250);
    });
    watcher.on('error', () => { /* Projektordner weg oder gesperrt: nichts zu tun */ });
  } catch { /* Watcher nicht verfuegbar */ }
  return () => { if (filesTimer) clearTimeout(filesTimer); if (drawTimer) clearTimeout(drawTimer); watcher?.close(); };
}

/**
 * Folders not worth watching on Linux (many files, never shown or built): at the top like IGNORED_TOP, deeper down only
 * __pycache__ (isIgnored skips it at any depth). A venv or node_modules under inputs/ or components/ counts for the
 * build on every system, so it is watched there.
 */
const UNWATCHED_TOP = new Set(['.git', 'node_modules', '.venv', 'venv', 'env']);
const unwatched = (rel: string) => UNWATCHED_TOP.has(rel) || /^\.soma[\\/]env$/.test(rel) || path.basename(rel) === '__pycache__';

/**
 * What tells a folder from one made again in its place. The inode alone does not: ext4 gives a folder deleted and made
 * again at once the same inode. Creation time where the file system has one (statx), otherwise the inode only.
 */
const identity = (abs: string): string | null => {
  try {
    const s = fs.lstatSync(abs);
    return s.isDirectory() ? `${s.ino}:${s.birthtimeMs}` : null;
  } catch { return null; }
};

/**
 * fs.watch for a whole folder. Windows and macOS watch recursively by themselves. Node does it on Linux file by file,
 * and a file replaced by renaming (the editor saves that way, files.ts) is not watched any more: a later change by the
 * agent went unnoticed (no build, editor not updated). On Linux therefore one watcher per folder, which sees every
 * file in it, also new and replaced ones; new folders get their own.
 */
function watchTree(root: string, cb: (evt: string, rel: string) => void): fs.FSWatcher {
  if (process.platform !== 'linux') return fs.watch(root, { recursive: true }, (evt, f) => cb(evt, f ? String(f) : ''));
  const watchers = new Map<string, { w: fs.FSWatcher; id: string }>();
  // Report the first folder that cannot be watched (soma.log), not every one: when the inotify limit is reached it is
  // every folder after it
  let failed = false;
  const fail = (abs: string, e: unknown) => {
    if (failed) return;
    failed = true;
    const code = (e as NodeJS.ErrnoException)?.code ?? String(e);
    console.error(`Watching ${abs} failed (${code}): changes there do not start a build`
      + (code === 'ENOSPC' ? '. The limit of inotify watches is reached (sysctl fs.inotify.max_user_watches).' : ''));
  };
  const drop = (rel: string) => {
    for (const [k, x] of watchers) if (k === rel || (rel ? k.startsWith(rel + path.sep) : true)) { x.w.close(); watchers.delete(k); }
  };
  const add = (rel: string, announce: boolean) => {
    if (watchers.has(rel) || (rel && unwatched(rel))) return;
    const abs = path.join(root, rel);
    const id = identity(abs);
    if (!id) return;
    let w: fs.FSWatcher;
    try {
      w = fs.watch(abs, (evt, name) => {
        if (!name) { cb(evt, rel); return; }
        const n = String(name);
        // An event about the watched folder itself (deleted, moved, touched) comes with the folder's own name. Not a
        // file in it: nothing to report here, the folder above reports it. Gone or made again: watch the new one
        if (n === path.basename(abs) && !fs.existsSync(path.join(abs, n))) {
          if (rel && watchers.get(rel)?.w === w && identity(abs) !== id) { drop(rel); add(rel, true); }
          return;
        }
        const r = rel ? path.join(rel, n) : n;
        cb(evt, r);
        if (evt !== 'rename') return;
        // A new folder: watch it too. Gone or replaced (deleted and made again at once): the old watchers end, a folder
        // there now gets new ones. The same folder (touch, chmod, a copy keeping attributes): nothing changed in it.
        // lstat: links are not followed, as when the watchers were set up
        const now = identity(path.join(root, r));
        if (now && watchers.get(r)?.id === now) return;
        drop(r);
        if (now) add(r, true);
      });
    } catch (e) { fail(abs, e); return; }
    w.on('error', (e) => { fail(abs, e); w.close(); if (watchers.get(rel)?.w === w) watchers.delete(rel); });
    watchers.set(rel, { w, id });
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { /* gone again */ }
    for (const e of entries) {
      const r = rel ? path.join(rel, e.name) : e.name;
      // Written into a new folder before its watcher stood: report it, so nothing in it is missed
      if (announce) cb('rename', r);
      if (e.isDirectory()) add(r, announce);
    }
  };
  add('', false);
  // What watchProject needs of an FSWatcher: close() and on('error')
  return Object.assign(new EventEmitter(), { close: () => drop('') }) as unknown as fs.FSWatcher;
}
