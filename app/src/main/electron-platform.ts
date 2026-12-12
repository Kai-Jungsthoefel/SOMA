import { app, BrowserWindow, clipboard, dialog, ipcMain, net, session, shell, systemPreferences, utilityProcess } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { RenderJob, RenderOutput } from '../shared/types';
import type { Platform, RenderWindow, RenderWindowEvents, WorkerProcess } from './platform';

/**
 * The program that starts SOMA, or null to leave launch.json as an earlier start wrote it.
 *
 * An AppImage runs from a /tmp/.mount_* folder that gets a new name on every start and is removed when SOMA ends, so
 * `process.execPath` there is gone once the app has closed: its runtime names the file itself in APPIMAGE and the
 * mounted folder in APPDIR. Both are inherited by every child process, so SOMA started from another AppImage (an
 * editor's terminal) sees that one's: APPIMAGE counts only when SOMA itself runs from APPDIR. The runtime takes APPDIR
 * from TMPDIR as it is, execPath is resolved: compare the resolved paths.
 */
function launchExe(): string | null {
  const { APPIMAGE: appImage, APPDIR: appDir } = process.env;
  if (process.platform !== 'linux' || !app.isPackaged || !appImage || !appDir) return process.execPath;
  let rel: string;
  try {
    rel = path.relative(fs.realpathSync(appDir), fs.realpathSync(process.execPath));
  } catch {
    return process.execPath; // another AppImage's APPDIR, no longer mounted
  }
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return process.execPath;
  // --appimage-extract-and-run (systems without libfuse2) unpacks to $TMPDIR/appimage_extracted_*, removed at the end
  // as well. Started that way the runtime forks, so `soma` would wait for a process id that is not SOMA's: name the
  // unpacked program as before, and once it is gone `soma` says so instead of waiting
  if (path.basename(appDir).startsWith('appimage_extracted_')) return process.execPath;
  // The AppImage file was moved or deleted while SOMA runs: its mount would be gone too once SOMA ends
  return path.isAbsolute(appImage) && fs.existsSync(appImage) ? appImage : null;
}

/** The desktop host (platform.ts): Electron with one window. `getWin` is that window, null before it opens and after it closes. */
export function electronPlatform(getWin: () => BrowserWindow | null): Platform {
  const win = () => { const w = getWin(); return w && !w.isDestroyed() ? w : null; };
  return {
    userData: () => app.getPath('userData'),
    documents: () => app.getPath('documents'),
    appRoot: () => app.getAppPath(),
    packagedResources: () => (app.isPackaged ? process.resourcesPath : null),
    // In development the app folder comes as the first argument
    launchCommand: () => {
      const exe = launchExe();
      return exe ? { exe, args: app.isPackaged ? [] : [app.getAppPath()] } : null;
    },
    // The page goes before the window while it closes: late output (terminals, pi, builds) is dropped, not an error
    send: (channel, ...args) => { const wc = win()?.webContents; if (wc && !wc.isDestroyed()) wc.send(channel, ...args); },
    async showOpenDialog(o) {
      const w = win();
      const r = w ? await dialog.showOpenDialog(w, o) : await dialog.showOpenDialog(o);
      return r.canceled ? [] : r.filePaths;
    },
    async showSaveDialog(o) {
      const w = win();
      const r = w ? await dialog.showSaveDialog(w, o) : await dialog.showSaveDialog(o);
      return r.canceled || !r.filePath ? null : r.filePath;
    },
    async showMessageBox(o) {
      const w = win();
      const opts = { ...o, buttons: o.buttons ?? [], noLink: true };
      return (w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts)).response;
    },
    showItemInFolder: (abs) => shell.showItemInFolder(abs),
    openPath: (abs) => shell.openPath(abs),
    openExternal: (url) => shell.openExternal(url),
    trashItem: (abs) => shell.trashItem(abs),
    writeClipboard: async (text) => clipboard.writeText(text),
    // net.fetch instead of fetch: it uses the proxy of the system
    fetch: (url, init) => net.fetch(url, init),
    openRenderWindow: (events) => electronRenderWindow(events),
    // The system's side of the microphone: macOS asks the user once, Windows has a switch in its privacy settings
    async microphoneAccess() {
      if (process.platform === 'darwin') {
        if (await systemPreferences.askForMediaAccess('microphone')) return { ok: true };
        return { ok: false, error: 'SOMA may not use the microphone. Allow it in System Settings > Privacy & Security > Microphone, then try again.' };
      }
      if (process.platform === 'win32' && systemPreferences.getMediaAccessStatus('microphone') === 'denied') {
        return { ok: false, error: 'Windows does not let apps use the microphone. Turn it on in Settings > Privacy & security > Microphone ("Let desktop apps access your microphone"), then try again.' };
      }
      return { ok: true };
    },
    // A utility process of Electron: the same Node, shown under its name in the task manager
    forkWorker: (script, args, name): WorkerProcess => {
      const p = utilityProcess.fork(script, args, { serviceName: name, stdio: 'pipe' });
      return {
        stdout: p.stdout, stderr: p.stderr,
        postMessage: (m) => p.postMessage(m),
        kill: () => { p.kill(); },
        on: (event: 'message' | 'exit', cb: (v: never) => void) => { p.on(event as 'message', cb as (m: unknown) => void); },
        once: (event, cb) => { p.once(event, cb); },
      };
    },
  };
}

/**
 * Microphone for the main window only, and only sound. Electron allows every permission when no handler is set: other
 * permissions keep that, what changes is the camera and other windows (the render window, help pages).
 */
export function allowMicrophone(win: BrowserWindow): void {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (permission !== 'media') { callback(true); return; }
    const types = (details as { mediaTypes?: string[] }).mediaTypes ?? [];
    callback(!win.isDestroyed() && wc === win.webContents && types.length > 0 && types.every((t) => t === 'audio'));
  });
}

/** Test switch: Chromium's fake microphone plays a WAV file (Settings and chat can then be tried without speaking).
 *  `SOMA_TEST_MIC=tone` gives it Chromium's test tone instead, for machines without a microphone such as CI runners. */
export function fakeMicrophone(): void {
  const wav = process.env.SOMA_TEST_MIC;
  if (!wav) return;
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
  if (wav !== 'tone') app.commandLine.appendSwitch('use-file-for-fake-audio-capture', wav);
}

/**
 * Invisible window for images and videos (E58), with its own preload and page and the same viewer as on the screen.
 * The window answers through IPC. Only messages from this window count.
 */
function electronRenderWindow(events: RenderWindowEvents): RenderWindow {
  const win = new BrowserWindow({
    show: false, width: 1280, height: 800, title: 'SOMA Render',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'render-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false,
    },
  });
  const wc = win.webContents;
  const onDone = (e: Electron.IpcMainEvent, id: number, out: RenderOutput) => { if (e.sender === wc) events.done(id, out); };
  const onProgress = (e: Electron.IpcMainEvent, id: number, f: number) => { if (e.sender === wc) events.progress(id, f); };
  let resolveReady: () => void = () => {};
  let fail: (e: Error) => void = () => {};
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; fail = reject; });
  const onReady = (e: Electron.IpcMainEvent) => { if (e.sender === wc) { ipcMain.removeListener('render:ready', onReady); resolveReady(); } };
  ipcMain.on('render:done', onDone);
  ipcMain.on('render:progress', onProgress);
  ipcMain.on('render:ready', onReady);
  let closing = false;
  const unlisten = () => {
    ipcMain.removeListener('render:done', onDone);
    ipcMain.removeListener('render:progress', onProgress);
    ipcMain.removeListener('render:ready', onReady);
  };
  // Chromium reports a ResizeObserver loop when the viewer sizes its canvas to the picture right after the window got
  // its size: a notice without consequence (the next frame has the size), not an error worth two lines per start
  wc.on('console-message', (_e, level, message) => {
    if (level >= 2 && !/^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/.test(message)) console.error(`[render] ${message}`);
  });
  wc.on('render-process-gone', (_e, d) => events.gone(d.reason));
  wc.once('did-fail-load', (_e, code, desc) => fail(new Error(`Render window does not load: ${desc} (${code})`)));
  // Closed by someone else than close(): open jobs fail now instead of at their time limit
  win.once('closed', () => {
    unlisten();
    fail(new Error('The render window was closed.'));
    if (!closing) events.gone('closed');
  });
  void win.loadFile(path.join(__dirname, '..', 'renderer', 'render.html'));
  return {
    ready,
    send: (job: RenderJob) => { if (!wc.isDestroyed()) wc.send('render:job', job); },
    close: () => {
      closing = true;
      unlisten();
      fail(new Error('The render window was closed.'));
      if (!win.isDestroyed()) win.destroy();
    },
  };
}
