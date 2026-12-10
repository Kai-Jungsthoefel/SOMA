import { app, BrowserWindow, dialog, ipcMain, nativeTheme, type WebContents } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { osName } from './about';
import { setBridgeModel } from './bridge';
import { registerCommands, logFailures, type Handler } from './commands';
import { componentSource } from './components';
import { startCore, stopCore } from './core';
import { setBeforeDialog, setDialogHost, type ChooseOptions } from './dialogs';
import { allowMicrophone, electronPlatform, fakeMicrophone } from './electron-platform';
import { bridgeModel, handleExternal } from './external';
import { openElsewhereShown, OPEN_ELSEWHERE } from './openlock';
import { readZipTexts, ZIP_INFO_PATH } from './zip';
import { ProjectController } from './projects';
import { initLog } from './log';
import { appIcon, logsDir, pythonExe, userDataDir, workspacesDir } from './paths';
import { setPlatform } from './platform';
import { samePath } from './animations';
import { SOMA_VERSION } from '../shared/version';
import type { OpenResult } from '../shared/types';
import { createProject, getLastProject, isProjectId } from './workspace';

// App-Daten (Arbeitsordner, Caches) gehören auf die lokale Platte. Das Roaming-Profil (%APPDATA%) kann in Firmennetzen
// umgeleitet oder synchronisiert sein, das ist für Arbeitsordner und GPU-Cache ungeeignet. Tests leiten alles um.
if (process.env.SOMA_USER_DATA) app.setPath('userData', process.env.SOMA_USER_DATA);
else if (process.platform === 'win32' && process.env.LOCALAPPDATA) app.setPath('userData', path.join(process.env.LOCALAPPDATA, 'soma'));

// Everything outside this file reaches Electron only through the platform (platform.ts)
setPlatform(electronPlatform(() => win));
fakeMicrophone();

// Protokoll (log.ts) so früh wie möglich: Auch Fehler beim Start sollen drinstehen
initLog(logsDir(), {
  version: SOMA_VERSION, system: `${osName()} ${process.arch}`, electron: process.versions.electron,
  packaged: app.isPackaged ? 'yes' : 'no (development)', python: pythonExe(), appData: userDataDir(),
});

/**
 * Linux ohne nutzbaren Grafiktreiber (VM, Remote-Desktop, xvfb): Chromium sperrt WebGL auf dem Software-Renderer llvmpipe,
 * ohne WebGL gibt es keinen Viewer. Bekommt der Viewer keinen Kontext, meldet das Fenster es (gpu:webglFailed), die App
 * merkt es sich in den App-Daten und übergeht ab dann bei jedem Start die Sperrliste. Der Merker statt einer Prüfung beim
 * Start: Der Status von Electron ist vor dem ersten Fenster nicht verlässlich (auf einem Rechner mit Grafikkarte meldete er
 * alles als aus). Ein Rechner, der den Merker zu Unrecht hat, verliert nichts: Ohne Sperre rendert die Grafikkarte weiter.
 */
const softwareGlFlag = () => path.join(app.getPath('userData'), 'software-gl');
if (process.platform === 'linux' && fs.existsSync(softwareGlFlag())) app.commandLine.appendSwitch('ignore-gpu-blocklist');

// ---- .soma files from the system: double-click, "Open with", the Dock icon (macOS) ---------------------------------
// The installation registers .soma for SOMA (electron-builder.config.cjs, fileAssociations). The file comes as an
// argument (Windows, Linux) or as the event open-file (macOS). Every file opens in a SOMA window of its own (wish of the
// user): the work of the user and the agent in an open window is never interrupted.

/** The .soma file among the arguments of a start, or null. */
function fileFromArgv(argv: string[], cwd = process.cwd()): string | null {
  for (const a of argv.slice(1)) {
    if (a.startsWith('-') || !/\.soma$/i.test(a)) continue;
    const f = path.resolve(cwd, a);
    if (fs.existsSync(f)) return f;
  }
  return null;
}
/**
 * A window of its own for a model ("Open the original" of a component, a file from the Dock on macOS): SOMA starts
 * itself again with --soma-window and the model (.soma file or folder).
 */
const WINDOW_FLAG = '--soma-window';
const OPEN_FLAG = '--soma-open=';
/** A new model in a window of its own, for an external agent (E113): the name follows the flag. */
const NEW_FLAG = '--soma-new=';
const ownWindow = process.argv.includes(WINDOW_FLAG);
const argOpen = process.argv.find((a) => a.startsWith(OPEN_FLAG))?.slice(OPEN_FLAG.length) || null;
const argNew = ownWindow ? process.argv.find((a) => a.startsWith(NEW_FLAG))?.slice(NEW_FLAG.length) || null : null;
/**
 * Headless (E113): a window an external agent works in without showing it, until it calls show, the app has to ask the
 * user something (dialogs.ts), or the user opens the same model. Unused for a while, it ends by itself.
 */
const HEADLESS_FLAG = '--soma-headless';
let headless = ownWindow && process.argv.includes(HEADLESS_FLAG);
const HEADLESS_IDLE_MS = (Number(process.env.SOMA_HEADLESS_IDLE_S) || 15 * 60) * 1000;
let idleTimer: NodeJS.Timeout | null = null;
/**
 * Why the model this window was started for (--soma-open, --soma-new) did not open: a broken file, a question the user
 * cancelled. The status of the window tells an external agent at once (instead of waiting for a model that never comes),
 * the log keeps it. A headless window that has nothing to show then ends after a while.
 */
let openError: string | null = null;
let startTarget: string | null = argOpen;
function startFailed(why: string): void {
  openError = why;
  console.error(`[soma] The model this window was started for did not open: ${why}`);
  if (headless) setTimeout(() => { if (headless && win && !win.isDestroyed() && !controller?.session) win.close(); }, 20_000);
}
/** A file (or for --soma-window a folder) that came before the window could take it: opened once the window has loaded. */
let pendingFile: string | null = argOpen ?? fileFromArgv(process.argv);
/**
 * The app started with a command of the `soma` tool (`render`, `build` …): a link or alias named `soma` that points to the
 * app instead of the tool (issue #24, an AppImage linked as ~/.local/bin/soma). It would open another window and the
 * command would wait for nothing. Say so and end, before any window or lock.
 */
const SOMA_COMMANDS = new Set(['build', 'render', 'export', 'anim', 'drawing', 'analyze', 'component', 'cadquery', 'fcstd', 'glb', 'mcp', 'app', 'env', 'serve']);
{
  const first = process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-'));
  if (first && SOMA_COMMANDS.has(first) && !fs.existsSync(path.resolve(first))) {
    // Written synchronously: process.exit right after would cut a pending write to a pipe
    try {
      fs.writeSync(2, `This is the SOMA app, not the soma command line tool, so "${first}" does nothing here.\n`
        + 'A command or link named soma points to the app. The tool is in SOMA\'s Python environment; SOMA\'s terminals have it '
        + 'on the PATH (remove the link or alias, or put it after SOMA on the PATH). Agents outside SOMA use soma mcp, see Settings > General > External agents.\n');
    } catch { /* no console */ }
    process.exit(2);
  }
}
// The lock only tells whether another SOMA runs with the same app data. Then Chromium's own storage (local storage,
// caches) stays with the first one, this window gets its own, removed when it ends. Models and settings are shared, a
// model is open in one window only (openlock.ts)
const firstInstance = app.requestSingleInstanceLock();
const sessionDir = !firstInstance ? path.join(app.getPath('userData'), 'window-sessions', String(process.pid)) : null;
if (sessionDir) app.setPath('sessionData', sessionDir);

/** Starts another SOMA window for a model (.soma file or folder), or for a new model. Returns its process id. */
function openInNewWindow(target: string, create = false, hidden = false): number | null {
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), WINDOW_FLAG, ...(hidden ? [HEADLESS_FLAG] : []), create ? `${NEW_FLAG}${target}` : `${OPEN_FLAG}${target}`];
  console.log(`[soma] new${hidden ? ' headless' : ''} window for ${create ? `a new model “${target}”` : target}`);
  const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', env: { ...process.env, SOMA_TEST_START: undefined } });
  // Without a listener a failed start would end this process as an uncaught error
  child.on('error', (e) => console.error(`[soma] Could not start a new window for ${target}:`, e));
  child.unref();
  return child.pid ?? null;
}

/** Window sessions of SOMA windows that are gone (crash, or the folder was still busy when they ended). */
function sweepWindowSessions(): void {
  const base = path.join(app.getPath('userData'), 'window-sessions');
  let names: string[] = [];
  try { names = fs.readdirSync(base); } catch { return; }
  for (const n of names) {
    const pid = Number(n);
    let running = false;
    try { process.kill(pid, 0); running = true; } catch (e) { running = (e as NodeJS.ErrnoException).code === 'EPERM'; }
    if (!running) void fs.promises.rm(path.join(base, n), { recursive: true, force: true }).catch(() => {});
  }
}
// macOS hands files to the running app: before its window is there it opens the file itself, later a new window does
app.on('open-file', (e, f) => { e.preventDefault(); if (rendererReady) openInNewWindow(f); else deliverFile(f); });

/** Shows the window and lets the renderer open the file (it asks about unsaved text in the editor first). */
function deliverFile(f: string): void {
  console.log(`[soma] open file from the system: ${f}`);
  if (!win || win.isDestroyed() || !rendererReady) { pendingFile = f; return; }
  if (headless) { win.webContents.send('app:openFile', f); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send('app:openFile', f);
}

/**
 * Brings the window to the front, a headless one becomes a normal window for good. Windows may only flash it in the
 * taskbar when another program has the focus. Invisible test windows stay invisible.
 */
function revealWindow(): void {
  const was = headless;
  headless = false;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  if (was) {
    console.log('[soma] headless window shown');
    if (process.platform === 'darwin') void app.dock?.show();
    // The renderer opens the tabs of Settings > General now (an agent CLI must not start in a window nobody sees)
    if (win && !win.isDestroyed()) win.webContents.send('external:shown');
  }
  if (!win || win.isDestroyed() || testWindowMode === '1' || testWindowMode === 'offscreen') return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.moveTop();
  win.focus();
  if (!win.isFocused()) win.flashFrame(true);
}

/**
 * A headless window nobody asked anything of for a while ends: its model stays among the recent ones (leave). Never while
 * a request runs (a video can take longer than the limit): the limit counts from the end of the last one.
 */
let busyRequests = 0;
function touchHeadless(): void {
  if (!headless) return;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!headless || !win || win.isDestroyed() || busyRequests > 0) return;
    console.log('[soma] headless window unused, closing');
    win.close();
  }, HEADLESS_IDLE_MS);
}

/** The window has loaded (did-finish-load): it can take files. isLoading() can still be true then (frames). */
let rendererReady = false;

/** Opens a model file the system named (or, in a window of its own, a model folder). Only existing .soma or .zip files. */
async function openModelFile(ctl: ProjectController, file: string): Promise<OpenResult> {
  if (ownWindow && file === argOpen && fs.existsSync(file) && fs.statSync(file).isDirectory()) {
    // A working folder of the app itself (an external agent shows a model it worked on, E113): open it as that model
    const id = path.basename(file);
    if (isProjectId(id) && samePath(path.dirname(path.resolve(file)), workspacesDir())) return ctl.openKnown(id);
    return ctl.openFolder(file);
  }
  if (!file || !path.isAbsolute(file) || !/\.(soma|zip)$/i.test(file)) return { cancelled: false, error: `Not a SOMA model file: ${file}` };
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { cancelled: false, error: `The file was not found: ${file}` };
  return ctl.openZipFile(file);
}

let win: BrowserWindow | null = null;
/** Für Anfragen aus den Terminals (bridge.ts): das Projekt des Fensters. */
let controller: ProjectController | null = null;

/** Registers the commands (commands.ts) on ipcMain, plus what only the desktop can do. */
function registerIpc(ctl: ProjectController): void {
  const handle = (channel: string, fn: Handler) => ipcMain.handle(channel, logFailures(channel, (_e, ...args) => fn(...args)) as never);
  registerCommands(ctl, handle, (channel, fn) => ipcMain.on(channel, (_e, ...args) => fn(...args)));

  handle('project:openFile', async (file: unknown) => {
    const f = String(file ?? '');
    // The model of the start (E113): whether it opened is the window's answer to the external agent that started it
    const atStart = f === startTarget;
    if (atStart) startTarget = null;
    let r: OpenResult;
    try { r = await openModelFile(ctl, f); } catch (e) { if (atStart) startFailed(e instanceof Error ? e.message : String(e)); throw e; }
    if (atStart && (r.error || r.cancelled) && !ctl.session) startFailed(r.error ?? 'Opening was cancelled in SOMA.');
    return r;
  });
  // In a SOMA window of its own: the work here goes on, and the Update note shows when the original was saved there
  handle('components:openOriginal', async (name: unknown): Promise<OpenResult> => {
    const src = await componentSource(ctl.need().dir, String(name ?? ''));
    if ('error' in src) return { cancelled: false, error: src.error };
    // Already open in a window: say so here instead of starting a window that only shows the same message
    if (!src.folder) {
      try {
        const t = (await readZipTexts(src.path, [ZIP_INFO_PATH]))[ZIP_INFO_PATH];
        const id = t ? (JSON.parse(t) as { id?: unknown }).id : null;
        if (typeof id === 'string' && openElsewhereShown(id)) return { cancelled: false, error: OPEN_ELSEWHERE };
      } catch { /* the new window reads the file and says what is wrong */ }
    }
    openInNewWindow(src.path);
    return { cancelled: false, opened: true };
  });
  handle('external:headless', () => headless);

  // Antwort true: Die App startet mit Software-Rendering neu. false: Das hilft hier nicht (anderes System, schon versucht).
  ipcMain.handle('gpu:webglFailed', () => {
    if (process.platform !== 'linux' || app.commandLine.hasSwitch('ignore-gpu-blocklist')) return false;
    try { fs.writeFileSync(softwareGlFlag(), 'WebGL was unavailable, SOMA starts with --ignore-gpu-blocklist.\n'); } catch { return false; }
    console.log('[gpu] no WebGL context, restarting with --ignore-gpu-blocklist (software rendering)');
    setTimeout(() => { app.relaunch(); app.exit(0); }, 1500); // Zeit, die Meldung im Fenster zu lesen
    return true;
  });

  if (process.env.SOMA_TEST === '1') {
    // Fenster schließen wie mit dem Kreuz (mit Rückfrage und Verlassen des Modells). window.close() der Seite umgeht das
    ipcMain.handle('test:close', (e) => { BrowserWindow.fromWebContents(e.sender)?.close(); });
    // Size of the page, for the layout of narrow windows (phones, test/compact.mjs)
    ipcMain.handle('test:size', (e, w: number, h: number) => { BrowserWindow.fromWebContents(e.sender)?.setContentSize(Math.round(w), Math.round(h)); });
    // Screenshot auch aus unsichtbaren Fenstern (CDP liefert dort kein Bild)
    // `rect` (in CSS-Pixeln): nur dieser Ausschnitt, etwa für die Bilder der Hilfe (test/helpshots.mjs)
    // capturePage(rect) liefert bei Fenstern außerhalb des Bildschirms das ganze Bild, deshalb danach zuschneiden
    ipcMain.handle('test:screenshot', async (e, file: string, rect?: Electron.Rectangle) => {
      let img = await e.sender.capturePage();
      const css = BrowserWindow.fromWebContents(e.sender)?.getContentBounds().width;
      if (rect && css) {
        const f = img.getSize().width / css;
        img = img.crop({ x: Math.round(rect.x * f), y: Math.round(rect.y * f), width: Math.round(rect.width * f), height: Math.round(rect.height * f) });
      }
      fs.writeFileSync(file, img.toPNG());
      return img.getSize();
    });
  }
}

function onRendererGone(wc: WebContents, reason: string, exitCode: number): void {
  console.error(`[soma] Renderer process ended: reason=${reason} code=${exitCode}`);
  if (reason === 'launch-failed' && process.env.SOMA_HIDDEN !== '1') {
    // Häufigste Ursache unter Windows: das Programm liegt auf einem Netzlaufwerk. Die sandboxed Prozesse laufen mit
    // eingeschränktem Token, verlieren dort den Zugriff und starten nicht. Ohne Meldung bliebe nur ein schwarzes Fenster.
    dialog.showErrorBox('SOMA cannot start its user interface',
      `The display process could not be started (code ${exitCode}).\n\nA common cause: the program is on a network drive. ` +
      'Install or start it from a local disk (for example C:).');
    app.quit();
  }
  void wc;
}

let editorReq = 0;
/**
 * Fragt den Editor im Renderer: `status` (welche Dateien ungespeichert sind), `save` (speichern), `discard` (verwerfen,
 * vorher sichern). Antwortet er nicht in 5 s, gilt `fallback`.
 */
function askEditor<T>(wc: WebContents, action: 'status' | 'save' | 'discard', fallback: T): Promise<T> {
  return new Promise((resolve) => {
    if (wc.isDestroyed()) { resolve(fallback); return; }
    const id = ++editorReq;
    const done = (_e: unknown, rid: number, result: unknown) => {
      if (rid !== id) return;
      clearTimeout(timer);
      ipcMain.removeListener('editor:res', done);
      resolve((result ?? fallback) as T);
    };
    const timer = setTimeout(() => { ipcMain.removeListener('editor:res', done); resolve(fallback); }, 5000);
    ipcMain.on('editor:res', done);
    wc.send('editor:req', id, action);
  });
}

/** The window as external agents see it (external.ts). */
function externalWindow() {
  const w = win;
  if (!w || w.isDestroyed()) return null;
  return {
    visible: w.isVisible(), minimized: w.isMinimized(), focused: w.isFocused(),
    async capture() {
      let img = await w.webContents.capturePage();
      // A high-resolution screen gives three times the pixels: more than an agent needs to see, and slow to send
      if (img.getSize().width > 1600) img = img.resize({ width: 1600, quality: 'good' });
      const size = img.getSize();
      return { png: img.toPNG(), width: size.width, height: size.height };
    },
  };
}

/** Tests: SOMA_HIDDEN=1 unsichtbar (zeichnet nicht neu), =offscreen angezeigt, aber weit außerhalb des Bildschirms und ohne Fokus. */
const testWindowMode = process.env.SOMA_HIDDEN;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1600, height: 950, title: 'SOMA', icon: appIcon(), backgroundColor: '#121417', show: !headless && testWindowMode !== '1' && testWindowMode !== 'offscreen',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: !testWindowMode || testWindowMode === '0', // Testfenster sollen trotzdem zeichnen
    },
  });
  win.setMenuBarVisibility(false);
  allowMicrophone(win);
  if (testWindowMode === 'offscreen') { win.setBounds({ x: -20000, y: -20000, width: 1600, height: 950 }); if (!headless) win.showInactive(); }
  if (headless) {
    if (process.platform === 'darwin') app.dock?.hide();
    touchHeadless();
    // The app has to ask the user (where to save, replace a file, set up a folder): the window comes up for it
    setBeforeDialog(() => { if (headless) revealWindow(); });
  }
  const wc = win.webContents;
  const ctl = new ProjectController();
  controller = ctl;
  ctl.onModel = () => setBridgeModel(bridgeModel(ctl));
  registerIpc(ctl);
  // Stürzt der Anzeigeprozess ab, steht der Grund im Protokoll (sonst bliebe nur ein schwarzes Fenster).
  wc.on('render-process-gone', (_e, d) => onRendererGone(wc, d.reason, d.exitCode));
  wc.on('unresponsive', () => console.error('[soma] Renderer is not responding'));
  wc.on('console-message', (_e, level, message, line, source) => { if (level >= 2) console.error(`[renderer] ${message} (${source}:${line})`); });
  wc.once('did-finish-load', () => {
    rendererReady = true;
    // Started by a double-click on a .soma file: open it right away
    if (pendingFile) { const f = pendingFile; pendingFile = null; deliverFile(f); return; }
    // Started by an external agent for a new model (E113)
    if (argNew) {
      void ctl.create(argNew).catch((e) => startFailed(`The new model could not be created: ${e instanceof Error ? e.message : String(e)}`));
      return;
    }
    // Die App beginnt auf der Startseite, dort stehen die zuletzt geöffneten Modelle (E69). Ein Arbeitsstand von vor einem
    // Absturz ist dort zu finden. Nur die Tests öffnen gleich das letzte Modell, sonst ein neues (SOMA_TEST_START=home nicht).
    if (process.env.SOMA_TEST !== '1' || process.env.SOMA_TEST_START === 'home') return;
    void (async () => {
      try { await ctl.open(getLastProject() ?? (await createProject()).id); }
      catch (e) { console.error('[soma] Could not open the project:', e); }
    })();
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Schließen: bei ungespeicherten Änderungen (im Modell oder im Editor) nachfragen. Der Arbeitsstand bleibt in jedem Fall erhalten.
  let allowClose = false;
  win.on('close', (e) => {
    if (allowClose) return;
    e.preventDefault();
    void (async () => {
      // Headless: the user never saw this window, nobody to ask. The work stays among the recent models (leave)
      // A new model the agent made stays even if it is still the template: the agent may come back to its folder
      if (headless) { await ctl.leave(true).catch(() => {}); allowClose = true; win?.close(); return; }
      const st = await askEditor<{ dirty?: string[] }>(wc, 'status', {});
      const ok = await ctl.confirmClose({
        dirty: Array.isArray(st.dirty) ? st.dirty.map(String) : [],
        save: async () => !!(await askEditor<{ ok?: boolean }>(wc, 'save', { ok: false })).ok,
        discard: async () => { await askEditor(wc, 'discard', {}); },
      });
      // Erst das Modell verlassen: Ein unverändertes neues verschwindet dabei (E69), danach erst das Fenster schließen
      if (ok) { await ctl.leave().catch(() => {}); allowClose = true; win?.close(); }
    })();
  });
  win.on('closed', () => { ctl.close(); ctl.renders.close(); controller = null; win = null; rendererReady = false; });
  hostDialogs(wc);
}

/**
 * Rückfragen (dialogs.ts choose) zeigt der Renderer selbst an, sobald er sich bereit meldet. Lädt er neu oder stürzt ab,
 * bekommen offene Fragen `null` und landen im Dialog des Systems: Eine Rückfrage darf nie ohne Antwort hängen bleiben.
 */
function hostDialogs(wc: WebContents): void {
  let next = 0;
  const pending = new Map<number, (i: number | null) => void>();
  const drop = () => { setDialogHost(null); for (const r of pending.values()) r(null); pending.clear(); };
  const onReady = (e: Electron.IpcMainEvent) => {
    if (e.sender !== wc) return;
    setDialogHost((o: ChooseOptions) => new Promise((resolve) => {
      if (wc.isDestroyed()) { resolve(null); return; }
      const id = ++next;
      pending.set(id, resolve);
      wc.send('dialog:show', id, o);
    }));
  };
  const onRes = (e: Electron.IpcMainEvent, id: unknown, i: unknown) => {
    if (e.sender !== wc) return;
    const r = pending.get(Number(id));
    if (!r) return;
    pending.delete(Number(id));
    r(typeof i === 'number' ? i : null);
  };
  ipcMain.on('dialog:ready', onReady);
  ipcMain.on('dialog:res', onRes);
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) drop(); });
  wc.on('render-process-gone', drop);
  wc.once('destroyed', () => { drop(); ipcMain.removeListener('dialog:ready', onReady); ipcMain.removeListener('dialog:res', onRes); });
}

app.whenReady().then(async () => {
  sweepWindowSessions();
  // Dunkel wie die Oberfläche: unter Windows sonst eine weiße Titelleiste, ebenso die Dialoge zum Öffnen und Speichern
  nativeTheme.themeSource = 'dark';
  await startCore(() => controller, async (route, body, external) => {
    // An external agent (E113) at work: the window says so, the user should know who changes the model
    if (external && route !== 'status' && !headless && win && !win.isDestroyed()) win.webContents.send('external:activity', route);
    // Looking around (status of every window) is no work on this model: only real requests keep a headless window
    const work = route !== 'status';
    if (work) { busyRequests++; touchHeadless(); }
    try {
      const r = await handleExternal(route, body, {
        win: externalWindow, ctl: () => controller, version: SOMA_VERSION,
        headless: () => headless, reveal: revealWindow, openError: () => openError,
        newWindow: (o) => ('create' in o ? openInNewWindow(o.create, true, o.headless) : openInNewWindow(o.target, false, o.headless)),
      });
      if (r) return r;
      // A render (soma render, a video) is work too, often the longest: left to the core, it would run after this count
      // ended, and a headless window could close in the middle of it
      if (route === 'render' && controller) return await controller.renderForAgent(body);
      return null;
    } finally {
      if (work) { busyRequests--; touchHeadless(); }
    }
  });
  createWindow();
});
app.on('window-all-closed', () => { console.log('[soma] quit'); stopCore(); app.quit(); });
// Chromium still holds files of its storage until the very end: try once, else the next start sweeps it
app.on('will-quit', () => { if (sessionDir) try { fs.rmSync(sessionDir, { recursive: true, force: true }); } catch { /* next start */ } });
