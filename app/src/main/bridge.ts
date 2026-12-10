import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { userDataDir } from './paths';
import { platform } from './platform';

/**
 * Verbindung von `soma` im Terminal zur App (E58), etwa für `soma render`: ein HTTP-Dienst nur auf 127.0.0.1, mit einem
 * zufälligen Port und einem Schlüssel je App-Start. Beides bekommen nur die Terminals der App als Umgebungsvariablen
 * (SOMA_APP, SOMA_APP_TOKEN). Andere Programme kennen den Schlüssel nicht, Anfragen ohne ihn werden abgelehnt.
 *
 * Manche Agenten führen ihre Befehle nicht in der Shell aus, in der sie gestartet wurden: Codex etwa über einen
 * Hintergrunddienst, der die Umgebung des Programms behält, aus dem er zuerst gestartet wurde (z. B. VS Code), und
 * Variablen mit TOKEN im Namen filtert Codex ohnehin heraus. Deshalb stehen beide zusätzlich in `bridge.json` in den
 * App-Daten, neben `workspaces/`: `soma` findet die Datei vom Arbeitsordner aus. Nie im Projekt, so kann der Schlüssel
 * weder in Git noch in die Modelldatei geraten.
 *
 * External agents (E113): agents outside SOMA (Claude Code desktop, Codex, Cursor, scripts) reach the app through
 * `soma mcp`. Every SOMA window is a process of its own with its own service, and `bridge.json` only holds the newest
 * one. So each process also writes `bridges/<pid>.json` with the model it has open. It carries a second key for
 * external agents, only while the setting allows them; the switch keeps SOMA from offering itself, it is no barrier
 * against programs of the same user (they could read `bridge.json` too). `launch.json` says how to start SOMA when no
 * window runs.
 */
export type BridgeHandler = (route: string, body: unknown, external: boolean) => Promise<{ status: number; body: unknown }>;

/** The open model of this window as external agents see it in `bridges/<pid>.json`. */
export interface BridgeModel { id: string; name: string; dir: string; folder: boolean; file: string | null }

const MAX_BODY = 1024 * 1024;

let server: http.Server | null = null;
let port = 0;
const token = crypto.randomBytes(24).toString('hex');
const externalToken = crypto.randomBytes(24).toString('hex');
let externalAllowed = true;
let model: BridgeModel | null = null;
let version = '';

/** Startet den Dienst (einmal je App). Scheitert er, laufen die Terminals ohne SOMA_APP, `soma render` erklärt das dann. */
export function startBridge(handler: BridgeHandler, opts: { allowExternal: boolean; version: string }): Promise<void> {
  if (server) return Promise.resolve();
  externalAllowed = opts.allowExternal;
  version = opts.version;
  writeLaunchFile();
  sweepBridgeFiles();
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => void serve(req, res, handler));
    srv.on('error', (e) => { console.error('[soma] Connection for soma render not available:', e); server = null; port = 0; resolve(); });
    // Port 0: das System vergibt einen freien (ein fester Port kann schon belegt sein)
    srv.listen(0, '127.0.0.1', () => {
      const a = srv.address();
      port = typeof a === 'object' && a ? a.port : 0;
      server = srv;
      writeBridgeFile();
      writeProcessFile();
      resolve();
    });
  });
}

export function stopBridge(): void {
  server?.close(); server = null; port = 0;
  removeBridgeFile();
  try { fs.rmSync(processFile(), { force: true }); } catch { /* gone already */ }
}

/** The model this window has open, null on the start page. Written for external agents right away. */
export function setBridgeModel(m: BridgeModel | null): void { model = m; writeProcessFile(); }

/** Settings > General > External agents. Off, the external key is no longer offered nor accepted. */
export function setExternalAllowed(on: boolean): void {
  if (on === externalAllowed) return;
  externalAllowed = on;
  writeProcessFile();
}

const bridgeFile = () => path.join(userDataDir(), 'bridge.json');
const bridgesDir = () => path.join(userDataDir(), 'bridges');
const processFile = () => path.join(bridgesDir(), `${process.pid}.json`);

/** Nur eine Erleichterung: Scheitert das Schreiben, bleiben die Umgebungsvariablen. */
function writeBridgeFile(): void {
  try {
    fs.mkdirSync(userDataDir(), { recursive: true });
    fs.writeFileSync(bridgeFile(), JSON.stringify({ app: `127.0.0.1:${port}`, token, pid: process.pid }), { mode: 0o600 });
  } catch (e) { console.error('[soma] Could not write bridge.json:', e); }
}

/**
 * `bridges/<pid>.json`: address, keys and the open model of this window. Written to a temporary file first, so a reader
 * never sees half a file. The internal key is there too: `soma render` from a shell without the app's environment finds
 * the window that has its model open, not just the newest window.
 */
function writeProcessFile(): void {
  if (!port) return;
  const data = {
    app: `127.0.0.1:${port}`, token, pid: process.pid, version, model,
    ...(externalAllowed ? { external: externalToken } : {}),
  };
  try {
    fs.mkdirSync(bridgesDir(), { recursive: true });
    const tmp = `${processFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, processFile());
  } catch (e) { console.error('[soma] Could not write the connection file for external agents:', e); }
}

/**
 * Asks another SOMA window to come to the front, through its own service: the user opens a model that window has open
 * (openlock.ts). Also a headless window of an external agent: the user wants to see it now. False if it does not answer.
 */
export function showWindowOf(pid: number): Promise<boolean> {
  let entry: { app?: unknown; token?: unknown };
  try { entry = JSON.parse(fs.readFileSync(path.join(bridgesDir(), `${pid}.json`), 'utf8')) as typeof entry; } catch { return Promise.resolve(false); }
  const m = /^127\.0\.0\.1:(\d+)$/.exec(String(entry.app ?? ''));
  if (!m || typeof entry.token !== 'string') return Promise.resolve(false);
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port: Number(m[1]), path: '/v1/show', method: 'POST', timeout: 3000,
      headers: { 'Content-Type': 'application/json', 'X-Soma-Token': entry.token as string } }, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.end('{}');
  });
}

/** Files of SOMA processes that ended without cleaning up (crash). A reader checks the process id as well. */
function sweepBridgeFiles(): void {
  let names: string[] = [];
  try { names = fs.readdirSync(bridgesDir()); } catch { return; }
  for (const n of names) {
    const pid = Number(n.replace(/\.json(\.tmp)?$/, ''));
    if (!Number.isInteger(pid) || pid === process.pid) continue;
    let running = false;
    try { process.kill(pid, 0); running = true; } catch (e) { running = (e as NodeJS.ErrnoException).code === 'EPERM'; }
    if (!running) try { fs.rmSync(path.join(bridgesDir(), n), { force: true }); } catch { /* next start */ }
  }
}

/**
 * `launch.json`: how to start SOMA, for `soma mcp` when no window runs. Every start writes it, so it follows updates and
 * a moved installation. In development the app folder comes as the first argument, as for a new window (main.ts).
 * A host that cannot be started that way (platform.ts) writes none.
 */
function writeLaunchFile(): void {
  const launch = platform().launchCommand();
  if (!launch) return;
  const data = { ...launch, version };
  try {
    fs.mkdirSync(userDataDir(), { recursive: true });
    fs.writeFileSync(path.join(userDataDir(), 'launch.json'), JSON.stringify(data));
  } catch (e) { console.error('[soma] Could not write launch.json:', e); }
}

/** Nur die eigene: Eine zweite laufende App kann die Datei inzwischen überschrieben haben. */
function removeBridgeFile(): void {
  try {
    const cur = JSON.parse(fs.readFileSync(bridgeFile(), 'utf8')) as { token?: string };
    if (cur.token === token) fs.rmSync(bridgeFile(), { force: true });
  } catch { /* keine Datei oder unlesbar: nichts zu tun */ }
}

/** Umgebungsvariablen für Terminals: Adresse und Schlüssel, leer ohne laufenden Dienst. */
export function bridgeEnv(): Record<string, string> {
  return port ? { SOMA_APP: `127.0.0.1:${port}`, SOMA_APP_TOKEN: token } : {};
}

function reply(res: http.ServerResponse, status: number, body: unknown): void {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length });
  res.end(data);
}

const same = (given: string, key: string) => given.length === key.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));

async function serve(req: http.IncomingMessage, res: http.ServerResponse, handler: BridgeHandler): Promise<void> {
  try {
    const given = String(req.headers['x-soma-token'] ?? '');
    const internal = same(given, token);
    const external = !internal && externalAllowed && same(given, externalToken);
    if (!internal && !external) {
      reply(res, 403, { ok: false, error: externalAllowed || !given ? 'Wrong key. Start again: soma finds the current key of the app.'
        : 'External agents are switched off in SOMA (Settings > General > External agents).' });
      return;
    }
    if (req.method !== 'POST' || !req.url?.startsWith('/v1/')) { reply(res, 404, { ok: false, error: 'Unknown request' }); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) { reply(res, 413, { ok: false, error: 'Request too large' }); return; }
      chunks.push(c as Buffer);
    }
    let body: unknown;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { reply(res, 400, { ok: false, error: 'Not valid JSON' }); return; }
    const r = await handler(req.url.slice(4), body, external);
    reply(res, r.status, r.body);
  } catch (e) {
    reply(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}
