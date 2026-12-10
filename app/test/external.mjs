// External agents (E113): an agent outside SOMA drives the app through `soma mcp`, as Claude Code or Codex would.
// Starts the real app, then talks MCP over stdio to `python -m soma mcp` with the same app data: status, build, render,
// screenshot, save, open, show, a new model in a process of its own without a window (headless), the same as
// `soma app` commands, and the switch in the settings.
// Call: node test/external.mjs (after npm run build)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checker, cleanup, sleep, startApp } from './harness.mjs';
import { electronExe } from '../scripts/electron-local.mjs';

const t = checker();
const { check } = t;
const PY = process.env.SOMA_PYTHON || path.join(process.env.LOCALAPPDATA ?? '', 'soma-dev', 'venv', 'Scripts', 'python.exe');

/** `soma mcp` as an MCP client starts it: JSON-RPC, one message per line. */
function mcpClient(ud, env = {}) {
  const child = spawn(PY, ['-B', '-m', 'soma', 'mcp'], {
    env: { ...process.env, SOMA_USER_DATA: ud, SOMA_APP: '', SOMA_APP_TOKEN: '', ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let buf = '';
  let err = '';
  let next = 1;
  const waiting = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let m;
      try { m = JSON.parse(line); } catch { err += `not JSON on stdout: ${line}\n`; continue; }
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    }
  });
  child.stderr.on('data', (d) => { err += d; });
  const call = (method, params, ms = 10 * 60 * 1000) => new Promise((resolve, reject) => {
    const id = next++;
    const timer = setTimeout(() => reject(new Error(`MCP: no answer to ${method}`)), ms);
    waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
  const tool = async (name, args = {}) => (await call('tools/call', { name, arguments: args })).result;
  return { call, tool, err: () => err, close: () => { child.stdin.end(); setTimeout(() => child.kill(), 2000).unref(); } };
}
const text = (r) => (r?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const image = (r) => (r?.content ?? []).find((c) => c.type === 'image');
const isPng = (img) => !!img && img.mimeType === 'image/png' && Buffer.from(img.data, 'base64').subarray(0, 4).toString('hex') === '89504e47';
const killPid = (pid) => { if (pid) try { spawnSync(process.platform === 'win32' ? 'taskkill' : 'kill', process.platform === 'win32' ? ['/PID', String(pid), '/T', '/F'] : ['-9', String(pid)], { windowsHide: true }); } catch { /* gone */ } };

// Headless windows of the test end after 40 s unused instead of 15 min (main.ts)
// A link named soma that points to the app (issue #24): the app says so and ends instead of opening a window
{
  const r = spawnSync(process.env.SOMA_TEST_EXE || electronExe(path.resolve('.')), [...(process.env.SOMA_TEST_EXE ? [] : ['.']), 'render', '--view', 'top'],
    { encoding: 'utf8', timeout: 60000, windowsHide: true, env: { ...process.env, SOMA_USER_DATA: path.join(os.tmpdir(), 'soma-external-argv') } });
  check('the app started with a soma command says it is the app and ends', r.status === 2 && /not the soma command line tool/.test(r.stderr ?? ''), `${r.status} ${r.stderr}`);
  cleanup(path.join(os.tmpdir(), 'soma-external-argv'));
}
const app = await startApp({ name: 'external', env: { SOMA_HEADLESS_IDLE_S: '40' } });
const { ev, waitFor } = app;
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'soma-external-out-'));
let mcp = null;
let otherPid = null;
let askPid = null;
let renderPid = null;
let idlePid = null;
let switchPid = null;
try {
  await waitFor('model open and built', () => window.__t?.status?.().state === 'ok', 120000);
  const info = await ev(() => window.soma.project.current());
  const dir = info.dir;

  // 1) The window offers itself: bridges/<pid>.json with the model and the external key, launch.json to start SOMA
  const files = () => fs.readdirSync(path.join(app.ud, 'bridges')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(app.ud, 'bridges', f), 'utf8')));
  let mine = files().find((e) => e.model?.id === info.id);
  check('bridges/<pid>.json: address, both keys, the open model', !!mine && /^127\.0\.0\.1:\d+$/.test(mine.app) && mine.token?.length >= 32 && mine.external?.length >= 32 && mine.external !== mine.token
    && path.resolve(mine.model.dir) === path.resolve(dir), JSON.stringify(mine?.model));
  const launch = JSON.parse(fs.readFileSync(path.join(app.ud, 'launch.json'), 'utf8'));
  check('launch.json says how to start SOMA', fs.existsSync(launch.exe) && Array.isArray(launch.args), launch.exe);

  // 2) MCP handshake and tools
  mcp = mcpClient(app.ud);
  const init = await mcp.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  check('initialize: protocol version of the client, tools, instructions', init.result?.protocolVersion === '2025-06-18' && !!init.result?.capabilities?.tools
    && /AGENTS\.md/.test(init.result?.instructions ?? ''), JSON.stringify(init.result?.serverInfo));
  const unknownVersion = await mcp.call('initialize', { protocolVersion: '1999-01-01', capabilities: {} });
  check('… an unknown protocol version gets the newest known one', /^\d{4}-\d{2}-\d{2}$/.test(unknownVersion.result?.protocolVersion ?? '') && unknownVersion.result.protocolVersion !== '1999-01-01');
  const tools = (await mcp.call('tools/list', {})).result?.tools?.map((x) => x.name) ?? [];
  check('tools/list: the ten tools', ['status', 'new_model', 'open_model', 'build', 'render', 'screenshot', 'show', 'save', 'install_packages', 'soma'].every((n) => tools.includes(n)), tools.join(', '));
  const renderTool = (await mcp.call('tools/list', {})).result.tools.find((x) => x.name === 'render');
  check('render offers video, fps and out', ['video', 'fps', 'out'].every((k) => k in renderTool.inputSchema.properties));
  check('the instructions tell an outside agent how to read AGENTS.md', /install_packages/.test(init.result?.instructions ?? ''));

  // The agent in a terminal of SOMA (SOMA_APP in its environment) gets nothing: it has the soma commands of AGENTS.md
  const inner = mcpClient(app.ud, { SOMA_APP: '127.0.0.1:1', SOMA_APP_TOKEN: 'x' });
  const innerInit = await inner.call('initialize', { protocolVersion: '2025-06-18', capabilities: {} });
  const innerTools = (await inner.call('tools/list', {})).result?.tools ?? null;
  const innerCall = await inner.tool('status');
  inner.close();
  check('inside a SOMA terminal: no tools, the instructions say why', Array.isArray(innerTools) && innerTools.length === 0
    && /inside a terminal of SOMA/.test(innerInit.result?.instructions ?? '') && innerCall.isError === true, text(innerCall));

  // A crashed window leaves its file behind: skipped at once, not after a connection attempt (about 2 s each on Windows)
  fs.writeFileSync(path.join(app.ud, 'bridges', '999999.json'), JSON.stringify({ app: '127.0.0.1:1', token: 'x'.repeat(48), external: 'y'.repeat(48), pid: 999999, model: null }));
  let t0 = Date.now();
  await mcp.tool('status');
  check('the file of a crashed window costs no time', Date.now() - t0 < 1500, `${Date.now() - t0} ms`);
  check('unknown method: JSON-RPC error -32601', (await mcp.call('nope', {})).error?.code === -32601);

  // 3) status finds the window and its model
  let r = await mcp.tool('status');
  check('status: the window with the model folder', !r.isError && text(r).includes(dir) && /not saved yet/.test(text(r)), text(r).slice(0, 300));

  // 4) The agent writes code with its own tools, then builds
  fs.writeFileSync(path.join(dir, 'model.py'), 'import cadquery as cq\nfrom soma import add_part\n\nadd_part("Plate", cq.Workplane().box(80, 50, 6))\nadd_part("Pin", cq.Workplane().cylinder(30, 4).translate((20, 0, 18)))\n');
  r = await mcp.tool('build', { folder: dir });
  check('build: ok with the parts', !r.isError && /Build ok: 2 part/.test(text(r)), text(r).slice(-300));
  fs.writeFileSync(path.join(dir, 'model.py'), 'import cadquery as cq\nfrom soma import add_part\n\nadd_part("Plate", cq.Workplane().box(80, 50, 6)\n');
  r = await mcp.tool('build', { folder: dir });
  check('build: an error comes back as isError with the message', r.isError === true && /error/i.test(text(r)), text(r).slice(-200));
  fs.writeFileSync(path.join(dir, 'model.py'), 'import cadquery as cq\nfrom soma import add_part\n\nadd_part("Plate", cq.Workplane().box(80, 50, 6))\nadd_part("Pin", cq.Workplane().cylinder(30, 4).translate((20, 0, 18)))\n');
  r = await mcp.tool('build', { folder: dir });
  check('build: fixed again', !r.isError, text(r).slice(-200));
  r = await mcp.tool('build', { folder: 'relative/path' });
  check('build: a relative folder is refused', r.isError === true && /full path/.test(text(r)));

  // 5) render returns the picture to look at; the window tells the user an external agent is at work
  await waitFor('the app has the new build', () => window.__t.status().state === 'ok' && window.__t.partCount() === 2, 120000);
  r = await mcp.tool('render', { folder: dir, view: 'top', hide: ['Pin'], size: '640x400' });
  check('render: a PNG as image content, the file in renders/', !r.isError && isPng(image(r)) && fs.existsSync(path.join(dir, 'renders', 'view-top.png')), text(r).slice(0, 300));
  r = await mcp.tool('render', { folder: dir, view: '-1,0,0' });
  check('render: a direction with a minus is no option', !r.isError && isPng(image(r)), text(r).slice(0, 300));

  // 6) screenshot of the window
  r = await mcp.tool('screenshot', { folder: dir });
  check('screenshot: the window as a PNG', !r.isError && isPng(image(r)), text(r));
  // A picture has a notice of its own; the first other step says that an external agent is at work
  check('the window says that an external agent is at work', !!(await waitFor('toast about the external agent', () => /An external agent looks at this window/.test(window.__t.toast().text), 5000).catch(() => false)));
  // A folder that is no model: refused at once, SOMA does not open it as a model (with a question to the user)
  for (const tool of ['screenshot', 'render', 'save', 'show', 'build']) {
    t0 = Date.now();
    r = await mcp.tool(tool, { folder: out });
    check(`${tool}: a folder that is no SOMA model is refused at once`, r.isError === true && /not a SOMA model folder/.test(text(r)) && Date.now() - t0 < 3000, text(r));
  }

  // 7) save under a given path, then open_model on that file finds the open window instead of a second one
  r = await mcp.tool('save', { folder: dir, path: path.join(out, 'Wrong.zip') });
  check('save: another extension than .soma is refused', r.isError === true && /\.soma file/.test(text(r)) && !fs.existsSync(path.join(out, 'Wrong.zip')), text(r));
  const target = path.join(out, 'From agent.soma');
  r = await mcp.tool('save', { folder: dir, path: target });
  check('save: the .soma file at the given path, without a dialog', !r.isError && fs.existsSync(target), text(r));
  r = await mcp.tool('status');
  check('… status: the file, no unsaved changes, the name follows the file', text(r).includes(target) && /unsaved changes: no/.test(text(r)) && /From agent/.test(text(r)), text(r).slice(0, 400));
  r = await mcp.tool('open_model', { path: target });
  check('open_model: an open model is not opened twice', !r.isError && /already open/.test(text(r)), text(r));
  // A path later renames or moves the file: the same model, its previous file goes into SOMA's backups
  const moved = path.join(out, 'Moved by agent.soma');
  r = await mcp.tool('save', { folder: dir, path: moved });
  check('save with another path: the model moves there, its previous file goes into the backups',
    !r.isError && fs.existsSync(moved) && !fs.existsSync(target) && /backups now/.test(text(r)), text(r));
  r = await mcp.tool('show', { folder: dir });
  check('show: the window comes to the front', !r.isError, text(r));

  // 8) the soma tool runs the other commands, not the ones for the app
  r = await mcp.tool('soma', { folder: dir, args: ['export', 'Plate', '--format', 'stl'] });
  check('soma export: file in exports/', !r.isError && fs.readdirSync(path.join(dir, 'exports')).some((f) => /\.stl$/i.test(f)), text(r).slice(-200));
  r = await mcp.tool('soma', { folder: dir, args: ['serve'] });
  check('soma serve is not available', r.isError === true, text(r));

  // 9) new_model: a new SOMA process with a new model, headless (no window) until show
  r = await mcp.tool('new_model', { name: 'Bracket from agent' });
  const m = /folder: (.+)/.exec(text(r));
  const otherDir = m?.[1].trim() ?? '';
  check('new_model: a new model without a window, its folder has AGENTS.md', !r.isError && !!m && fs.existsSync(path.join(otherDir, 'AGENTS.md'))
    && /without a window/.test(text(r)), text(r).slice(0, 300));
  r = await mcp.tool('status');
  const other = files().find((e) => e.model?.name === 'Bracket from agent');
  otherPid = other?.pid ?? null;
  check('… status lists both windows, the new one headless', /Bracket from agent/.test(text(r)) && text(r).includes(dir) && !!otherPid
    && /headless/.test(text(r)), text(r).slice(0, 600));
  fs.writeFileSync(path.join(otherDir, 'model.py'), 'import cadquery as cq\nfrom soma import add_part\n\nadd_part("Bracket", cq.Workplane().box(40, 20, 5))\n');
  r = await mcp.tool('build', { folder: otherDir });
  check('headless: build', !r.isError, text(r).slice(-200));
  r = await mcp.tool('render', { folder: otherDir, size: '480x320' });
  check('headless: render draws the model without a window', !r.isError && isPng(image(r)), text(r).slice(0, 300));
  r = await mcp.tool('screenshot', { folder: otherDir });
  check('headless: a screenshot says there is no window to see', r.isError === true && /without a window/.test(text(r)), text(r));
  // The user opens the same model in their window: the one-window lock refuses, and the headless window shows itself
  const refused = await ev((id) => window.soma.project.open(id).then(() => 'opened', (e) => String(e)), other?.model?.id);
  check('the user opens the headless model: "open in another window", and that window comes up', /another SOMA window/.test(refused), refused);
  const shown = async (name) => { for (let i = 0; i < 40; i++) { const s = text(await mcp.tool('status')); const block = s.split('\n\n').find((b) => b.includes(name)) ?? ''; if (block && !/headless/.test(block)) return true; await sleep(250); } return false; };
  check('… status: no longer headless', await shown('Bracket from agent'));
  killPid(otherPid);

  // A broken .soma file: the window that should open it says why at once, instead of the agent waiting for three minutes
  const broken = path.join(out, 'Broken.soma');
  fs.writeFileSync(broken, 'not a zip file');
  t0 = Date.now();
  r = await mcp.tool('open_model', { path: broken });
  check('open_model: a broken file fails at once with the reason', r.isError === true && /could not open the model/.test(text(r)) && Date.now() - t0 < 60000, `${Date.now() - t0} ms: ${text(r)}`);

  // The start page closes when a model opens without the user clicking (a window started for a model, a double-click)
  await ev(() => window.__t.showStart(true));
  const backId = other?.model?.id; // its headless window is gone (killed above)
  await ev((id) => window.soma.project.open(id), backId);
  check('a model that opens closes the start page', !!backId && await waitFor('start page closed', () => document.getElementById('start').hidden, 10000).then(() => true, () => false), String(backId));
  await ev((id) => window.soma.project.open(id), info.id);
  await waitFor('own model open and built again', () => window.__t.status().state === 'ok', 120000);

  // 10) A headless window that has to ask the user something shows itself (dialogs.ts): saving without a path
  r = await mcp.tool('new_model', { name: 'Ask the user' });
  const askDir = /folder: (.+)/.exec(text(r))?.[1].trim() ?? '';
  askPid = files().find((e) => e.model?.name === 'Ask the user')?.pid ?? null;
  r = await mcp.tool('save', { folder: askDir });
  // Test mode has no answer for the file dialog: the save fails, but the window came up first
  check('headless: a question to the user shows the window', !!askPid && await shown('Ask the user'), text(r));
  killPid(askPid);

  // 11) The same as commands: soma app …, and soma render from a plain shell opens a closed model headless
  const soma = (args, cwd = dir) => spawnSync(PY, ['-B', '-m', 'soma', ...args], { cwd, encoding: 'utf8', windowsHide: true, timeout: 5 * 60 * 1000,
    env: { ...process.env, SOMA_USER_DATA: app.ud, SOMA_APP: '', SOMA_APP_TOKEN: '', PYTHONUTF8: '1' } });
  let c = soma(['app', 'status']);
  check('soma app status', c.status === 0 && c.stdout.includes(dir), c.stdout + c.stderr);
  c = soma(['app', 'screenshot', '--out', path.join(out, 'window.png')]);
  check('soma app screenshot writes the PNG', c.status === 0 && fs.existsSync(path.join(out, 'window.png')), c.stdout + c.stderr);
  c = soma(['app', 'show', '--project', path.join(out, 'missing')]);
  check('soma app show: a missing folder fails with the reason on stderr', c.status !== 0 && /does not exist/.test(c.stderr), c.stdout + c.stderr);
  c = soma(['render', '--json', '--size', '320x200'], otherDir);
  const back = files().find((e) => e.model && path.resolve(e.model.dir) === path.resolve(otherDir) && e.pid !== otherPid);
  renderPid = back?.pid ?? null;
  check('soma render in a model no window has: SOMA opens it headless and draws', c.status === 0 && /"ok": true|"files"/.test(c.stdout) && !!renderPid, c.stdout.slice(-300) + c.stderr.slice(-300));
  killPid(renderPid);

  // 12) Unused, a headless window ends by itself (SOMA_HEADLESS_IDLE_S for the test)
  r = await mcp.tool('new_model', { name: 'Idle one' });
  const idleDir = /folder: (.+)/.exec(text(r))?.[1].trim() ?? '';
  idlePid = files().find((e) => e.model?.name === 'Idle one')?.pid ?? null;
  let gone = false;
  for (let i = 0; i < 120 && idlePid && !gone; i++) { await sleep(1000); gone = !fs.existsSync(path.join(app.ud, 'bridges', `${idlePid}.json`)); }
  check('an unused headless window ends by itself', !!idlePid && gone, String(idlePid));
  await sleep(1500);
  check('… the new model it had stays, the agent may come back to it', !!idleDir && fs.existsSync(path.join(idleDir, '.soma', 'project.json')) && fs.existsSync(path.join(idleDir, 'AGENTS.md')), idleDir);

  // Packages: only names, nothing pip would take as an option or a path
  r = await mcp.tool('install_packages', { folder: dir, packages: ['-r', 'x.txt'] });
  check('install_packages: options are refused', r.isError === true && /Only package names/.test(text(r)), text(r));
  r = await mcp.tool('soma', { folder: dir, args: ['pip', 'install', 'x'] });
  check('the soma tool points pip to install_packages', r.isError === true && /install_packages/.test(text(r)), text(r));

  // 13) Switched off in the settings: no external key any more, the tools say why
  r = await mcp.tool('new_model', { name: 'Switch test' });
  switchPid = files().find((e) => e.model?.name === 'Switch test')?.pid ?? null;
  await ev(() => window.soma.settings.set({ external: { allow: false } }));
  // Every window is a process of its own: the others follow settings.json (watched every 2 s)
  const keyOf = (pid) => { try { return JSON.parse(fs.readFileSync(path.join(app.ud, 'bridges', `${pid}.json`), 'utf8')).external ?? null; } catch { return 'gone'; } };
  let followed = false;
  for (let i = 0; i < 40 && switchPid && !followed; i++) { await sleep(250); followed = keyOf(switchPid) === null; }
  check('switched off in one window: the other windows take their external key away too', !!switchPid && followed, String(keyOf(switchPid)));
  mine = files().find((e) => e.model?.id === info.id);
  check('switched off: the external key is gone from the file', !!mine && !mine.external && !!mine.token);
  r = await mcp.tool('render', { folder: dir });
  check('… render says that external agents are switched off', r.isError === true && /switched off/.test(text(r)), text(r));
  r = await mcp.tool('new_model', { name: 'Not allowed' });
  check('… new_model starts no window', r.isError === true && /switched off/.test(text(r)), text(r));
  // … also with no SOMA running: status reads the switch from the settings
  const offUd = fs.mkdtempSync(path.join(os.tmpdir(), 'soma-external-off-'));
  fs.writeFileSync(path.join(offUd, 'settings.json'), JSON.stringify({ external: { allow: false } }));
  const offMcp = mcpClient(offUd);
  r = await offMcp.tool('status');
  offMcp.close();
  cleanup(offUd);
  check('… status without a window says they are switched off', /switched off/.test(text(r)) && !/starts SOMA/.test(text(r)), text(r));
  await ev(() => window.soma.settings.set({ external: { allow: true } }));
  followed = false;
  for (let i = 0; i < 40 && switchPid && !followed; i++) { await sleep(250); followed = typeof keyOf(switchPid) === 'string' && keyOf(switchPid) !== 'gone'; }
  check('… and offer it again when switched on', followed, String(keyOf(switchPid)));
  killPid(switchPid);
  r = await mcp.tool('status');
  check('switched on again: status sees the model', !r.isError && text(r).includes(dir), text(r).slice(0, 200));
} catch (err) {
  console.log('ABBRUCH:', err.message);
  t.fail();
}
if (mcp && process.env.SOMA_TEST_VERBOSE) console.log(mcp.err());
mcp?.close();
for (const pid of [otherPid, askPid, renderPid, idlePid, switchPid]) killPid(pid);
await app.stop();
await sleep(300);
cleanup(out);
cleanup(app.ud);
console.log(t.fails ? `\n${t.fails} Prüfung(en) fehlgeschlagen` : '\nALLE PRÜFUNGEN BESTANDEN');
process.exit(t.fails ? 1 : 0);
