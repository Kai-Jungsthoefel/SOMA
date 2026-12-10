import type { BrowserWindow } from 'electron';
import path from 'node:path';
import { getAppState } from './workspace';
import { pythonExe } from './paths';
import type { BridgeModel } from './bridge';
import type { ProjectController } from './projects';
import { samePath } from './animations';
import type { ExternalInfo } from '../shared/types';

/**
 * Requests of external agents (E113): agents outside SOMA, through `soma mcp` (python/soma/mcp.py) and the connection
 * of bridge.ts. They work in the model's folder with their own tools and `soma`; what only the app can do comes here:
 * the state of this window, opening models in new windows, showing the window, a screenshot of what the user sees,
 * and saving the model file. A window never leaves its model for another one: the user may be working in it.
 * Headless (E113 step 3): a window started without showing itself, the same app with the same code, until show.
 */
export interface ExternalDeps {
  win(): BrowserWindow | null;
  ctl(): ProjectController | null;
  /** Starts another SOMA window (main.ts), with a model file or folder, or a new model. Returns its process id. */
  newWindow(open: ({ target: string } | { create: string }) & { headless: boolean }): number | null;
  /** This window works without showing itself (headless). */
  headless(): boolean;
  /** Shows the window and brings it to the front; a headless window becomes a normal one. */
  reveal(): void;
  /** Why the model this window was started for did not open, or null. */
  openError(): string | null;
  version: string;
}

type Reply = { status: number; body: unknown };
const fail = (status: number, error: string): Reply => ({ status, body: { ok: false, error } });

/** The open model as bridges/<pid>.json shows it, null on the start page. */
export function bridgeModel(ctl: ProjectController | null): BridgeModel | null {
  const s = ctl?.session;
  if (!ctl || !s) return null;
  try {
    const info = ctl.info();
    return { id: s.id, name: info.name, dir: s.dir, folder: s.folder, file: s.folder ? null : getAppState(s.id).zipPath ?? null };
  } catch { return null; }
}

/** Model name for a new model: one line, at most 80 characters. */
function modelName(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return 'New model';
  if (typeof v !== 'string') return null;
  const n = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80);
  return n || 'New model';
}

/** The request must name the model that is open in this window (`project`: its folder). */
function sameModel(ctl: ProjectController, body: unknown): string | null {
  const s = ctl.session;
  if (!s) return 'No model is open in this SOMA window.';
  const project = String((body as { project?: unknown } | null)?.project ?? '');
  if (!project) return 'The request does not name the model folder (project).';
  return samePath(project, s.dir) ? null : `This SOMA window has another model open (${s.dir}).`;
}

async function status(d: ExternalDeps): Promise<Reply> {
  const win = d.win();
  const ctl = d.ctl();
  const model = bridgeModel(ctl);
  let extra: Record<string, unknown> = {};
  if (ctl?.session && model) {
    const st = await ctl.saveState().catch(() => null);
    const b = ctl.session.builds.status;
    extra = {
      unsaved: st?.unsaved ?? null,
      entry: ctl.info().entry,
      build: { state: b.state, stale: !!b.stale, ...(b.state === 'error' && b.result?.error ? { error: b.result.error } : {}) },
    };
  }
  return {
    status: 200,
    body: {
      ok: true, pid: process.pid, version: d.version,
      window: win && !win.isDestroyed() ? { visible: win.isVisible(), minimized: win.isMinimized(), focused: win.isFocused(), headless: d.headless() } : null,
      model: model ? { ...model, ...extra } : null,
      ...(model ? {} : { openError: d.openError() }),
    },
  };
}

export async function handleExternal(route: string, body: unknown, d: ExternalDeps): Promise<Reply | null> {
  const win = d.win();
  const ctl = d.ctl();
  const headless = (body as { headless?: unknown } | null)?.headless === true;
  switch (route) {
    case 'status': return status(d);
    case 'open': {
      const target = String((body as { target?: unknown } | null)?.target ?? '');
      if (!target || !path.isAbsolute(target)) return fail(400, 'open needs the full path of a .soma file or a folder (target).');
      const pid = d.newWindow({ target: path.resolve(target), headless });
      return pid ? { status: 200, body: { ok: true, pid } } : fail(500, 'SOMA could not start a new window.');
    }
    case 'new': {
      const name = modelName((body as { name?: unknown } | null)?.name);
      if (name === null) return fail(400, 'name must be text.');
      const pid = d.newWindow({ create: name, headless });
      return pid ? { status: 200, body: { ok: true, pid } } : fail(500, 'SOMA could not start a new window.');
    }
  }
  if (!win || win.isDestroyed() || !ctl) return fail(503, 'This SOMA window is closing.');
  switch (route) {
    case 'show': {
      if (body && (body as { project?: unknown }).project !== undefined) { const e = sameModel(ctl, body); if (e) return fail(409, e); }
      d.reveal();
      return status(d);
    }
    case 'screenshot': {
      const e = sameModel(ctl, body);
      if (e) return fail(409, e);
      if (d.headless()) return fail(409, 'SOMA works on this model without a window (headless), so there is nothing to see. Use render for the model, or show to open the window for the user first.');
      if (win.isMinimized()) return fail(409, 'The SOMA window is minimized, so it shows nothing. Bring it to the front first (show).');
      let img = await win.webContents.capturePage();
      // A high-resolution screen gives three times the pixels: more than an agent needs to see, and slow to send
      if (img.getSize().width > 1600) img = img.resize({ width: 1600, quality: 'good' });
      const size = img.getSize();
      return { status: 200, body: { ok: true, png: img.toPNG().toString('base64'), width: size.width, height: size.height, visible: win.isVisible() } };
    }
    case 'save': {
      const e = sameModel(ctl, body);
      if (e) return fail(409, e);
      const target = (body as { target?: unknown }).target;
      if (target !== undefined && typeof target !== 'string') return fail(400, 'target must be a path.');
      if (target && !/\.soma$/i.test(target)) return fail(400, 'A SOMA model is saved as a .soma file.');
      const r = await ctl.save(false, target || undefined);
      // copied: the file was saved elsewhere and the user made a copy instead, this model was not saved
      return { status: r.error ? 500 : 200, body: { ok: !r.error && !r.cancelled && !r.copied, ...r } };
    }
  }
  return null;
}

/** For Settings > General > External agents: the command that starts `soma mcp` with SOMA's own Python. */
export function externalInfo(): ExternalInfo {
  // -B: no .pyc files, they would break the signature of the bundled Python on macOS (paths.ts pythonEnv)
  return { command: [pythonExe(), '-B', '-m', 'soma', 'mcp'] };
}
