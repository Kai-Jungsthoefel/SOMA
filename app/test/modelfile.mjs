// Test for the model file shared between computers (a .soma file on a network folder) and for opening .soma files from
// the system. Saving over a file that was saved elsewhere asks first (Replace keeps the other version as a backup, Make a
// copy, Cancel). Opening from Recent compares with the model file when it was saved elsewhere, and does not ask again
// after "Keep current work". A second start of SOMA with a .soma file (double-click) opens it in a window of its own.
// "Make a copy …" (a new model, also of a version from the timeline, Ctrl Shift S) and "Rename or move …" (the same
// model in another file, the previous one goes into the backups unless it was saved elsewhere since).
// Call: npm run test:modelfile (builds first).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { electronExe } from '../scripts/electron-local.mjs';
import { APP, checker, cleanup, sleep, startApp } from './harness.mjs';

const PY = process.env.SOMA_PYTHON || path.join(process.env.LOCALAPPDATA ?? '', 'soma-dev', 'venv', 'Scripts', 'python.exe');

const t = checker();
const { check } = t;
let app;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'soma-modelfile-'));
const zipPath = path.join(tmp, 'Shared.soma');
const older = path.join(tmp, 'older.soma');

try {
  app = await startApp({ name: 'modelfile' });
  const { ev, waitFor } = app;
  await waitFor('model and build', () => !!window.__t && !!window.__t.project() && window.__t.status().state === 'ok');
  const proj = await ev(() => window.__t.project());
  const save = () => ev(() => window.soma.project.save(false));
  const tryEv = async (fn, arg) => { try { return { ok: true, v: await ev(fn, arg) }; } catch (e) { return { ok: false, error: String(e?.message ?? e) }; } };

  // 1) Saved twice on this computer; the first file is "the other computer's" version later
  await app.answers([zipPath]);
  let r = await save();
  check('First save writes the model file', !r.error && fs.existsSync(zipPath), JSON.stringify(r));
  fs.copyFileSync(zipPath, older);
  fs.appendFileSync(path.join(proj.dir, 'NOTES.md'), '\nChanged on this computer\n');
  await waitFor('change seen', () => window.__t.saveState()?.dirtyFiles === 1, 20000);
  r = await save();
  check('Second save: no question, the file is ours', !r.error && !r.cancelled, JSON.stringify(r));

  // 2) Another computer saves the file: our save asks. Cancel keeps it, Replace backs it up first
  fs.copyFileSync(older, zipPath);
  fs.appendFileSync(path.join(proj.dir, 'NOTES.md'), '\nMore here\n');
  await waitFor('change seen', () => window.__t.saveState()?.dirtyFiles === 1, 20000);
  await app.answers([2]);
  r = await save();
  check('Saved elsewhere since: Save asks, Cancel leaves the other version as it is',
    r.cancelled === true && fs.readFileSync(zipPath).equals(fs.readFileSync(older)), JSON.stringify(r));
  await app.answers([0]);
  r = await save();
  const backups = path.join(app.ud, 'workspace-backups');
  const kept = fs.existsSync(backups) ? fs.readdirSync(backups).filter((n) => n.startsWith(`${proj.id}-file-`)) : [];
  check('Replace: our version in the file, the other one kept as a backup',
    !r.error && !r.cancelled && !fs.readFileSync(zipPath).equals(fs.readFileSync(older)) && kept.length === 1
    && fs.readFileSync(path.join(backups, kept[0], 'Shared.soma')).equals(fs.readFileSync(older)), JSON.stringify(r) + kept.join(','));

  // 3) Recent: the file was saved elsewhere since. Opening compares (the question comes), "Keep current work" is remembered
  fs.copyFileSync(older, zipPath);
  await ev(() => window.soma.project.create());
  await waitFor('other model', (id) => window.__t.project()?.id !== id, 30000, proj.id);
  let o = await tryEv((id) => window.soma.project.open(id), proj.id); // no answer prepared: the question shows as an error
  check('Recent after a save elsewhere: the app compares and asks (working folder and file differ)',
    !o.ok && o.error.includes('Working folder and file differ'), o.error ?? JSON.stringify(o.v));
  await app.answers([0]);
  o = await tryEv((id) => window.soma.project.open(id), proj.id);
  check('"Keep current work": the model opens as it is here', o.ok && o.v?.id === proj.id && (await ev(() => window.__t.project().id)) === proj.id, o.error);
  await ev(() => window.soma.project.create());
  await waitFor('other model again', (id) => window.__t.project()?.id !== id, 30000, proj.id);
  o = await tryEv((id) => window.soma.project.open(id), proj.id);
  check('Same version of the file again: Recent opens without asking', o.ok && o.v?.id === proj.id, o.error);

  // 4) Double-click while SOMA runs: the second start opens the file in a window of its own, this one keeps its model
  const other = path.join(tmp, 'Other.soma');
  const otherId = '0b7e3c1a-2d4f-4a6b-9c8d-7e6f5a4b3c2d';
  const z = spawnSync(PY, ['-c', `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "w") as z:
    z.writestr("model.py", "import cadquery as cq\\nfrom soma import add_part\\nadd_part('Block', cq.Workplane().box(10, 10, 10))\\n")
    z.writestr(".soma/project.json", '{"id": "${otherId}", "name": "Other", "entry": "model.py", "api": 1}')
`, other], { encoding: 'utf8' });
  if (z.status !== 0) throw new Error(z.stderr);
  const before = await ev(() => window.__t.project()?.id);
  const second = spawn(electronExe(APP), ['.', other], {
    cwd: APP, env: { ...process.env, SOMA_USER_DATA: app.ud, SOMA_TEST: '1', SOMA_HIDDEN: '1' }, stdio: 'ignore',
  });
  const lock = path.join(app.ud, 'open-models', `${otherId}.pid`);
  let pid = 0;
  for (const t0 = Date.now(); !pid && Date.now() - t0 < 60000; await sleep(500)) {
    try { pid = Number(fs.readFileSync(lock, 'utf8')); } catch { /* not yet */ }
  }
  check('Second start with a .soma file: a window of its own opens the model, this window keeps its own',
    pid === second.pid && (await ev(() => window.__t.project()?.id)) === before, `pid ${pid}, second ${second.pid}`);
  try { spawnSync('taskkill', ['/PID', String(second.pid), '/T', '/F'], { windowsHide: true }); } catch { /* gone */ }

  // 5) Make a copy (model menu): asks for the name, the copy opens as a new model with a new id. The original is not
  // saved for it: its file and its history stay as they are, and a change not saved yet goes into the copy
  fs.appendFileSync(path.join(proj.dir, 'NOTES.md'), '\nNot saved yet\n');
  await waitFor('change seen', () => window.__t.saveState()?.dirtyFiles === 1, 20000);
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim();
  const fileBefore = fs.readFileSync(zipPath);
  const headBefore = git(proj.dir, 'rev-parse', 'HEAD');
  const copyFile = path.join(tmp, 'Bracket v2.soma');
  fs.writeFileSync(copyFile, 'an older file of that name');
  // The name of the copy, typed without .soma: one more question (Replace)
  await app.answers([path.join(tmp, 'Bracket v2'), 0]);
  check('Make a copy is an entry of the model menu, right below Save', await ev(() => document.getElementById('btn-copy')?.closest('#menu-doc') !== null
    && document.getElementById('btn-copy').previousElementSibling?.id === 'btn-save-menu'));
  await ev(() => document.getElementById('btn-copy').click());
  // The name shows when the copy opens, its file is written right after (its first save)
  await waitFor('the copy in the window, saved', () => window.__t.project()?.name === 'Bracket v2' && /Bracket v2\.soma$/.test(window.__t.saveState()?.zipPath ?? '') && window.__t.saveState()?.unsaved === false, 60000);
  const cur = await ev(() => window.__t.project());
  check('Make a copy (model menu): the copy opens as a new model, named as the user typed', cur.id !== proj.id
    && (await ev(() => document.getElementById('doc-name').textContent)) === 'Bracket v2', cur.id);
  const inZip = spawnSync(PY, ['-c', 'import sys, zipfile, json; print(json.loads(zipfile.ZipFile(sys.argv[1]).read(".soma/project.json"))["id"])', copyFile], { encoding: 'utf8' });
  check('Make a copy: "Bracket v2.soma" holds the copy with the new id', inZip.stdout.trim() === cur?.id, inZip.stdout + inZip.stderr);
  const replaced = fs.readdirSync(backups).filter((n) => n.startsWith('copy-replaced-'));
  check('Make a copy: the file it replaced is kept as a backup', replaced.length === 1
    && fs.readFileSync(path.join(backups, replaced[0], 'Bracket v2.soma'), 'utf8') === 'an older file of that name', replaced.join(','));
  const copyNotes = fs.readFileSync(path.join(cur.dir, 'NOTES.md'), 'utf8');
  check('Make a copy: the files of the original, the change not saved yet included',
    copyNotes === fs.readFileSync(path.join(proj.dir, 'NOTES.md'), 'utf8') && copyNotes.includes('Not saved yet'));
  check('Make a copy: the original is not saved for it, its file and its history stay as they are',
    fs.readFileSync(zipPath).equals(fileBefore) && git(proj.dir, 'rev-parse', 'HEAD') === headBefore);
  const log = git(cur.dir, 'log', '--format=%s').split('\n');
  check('Make a copy: the copy starts its own history, one first commit', log.length === 1 && log[0].startsWith('Copy of'), log.join(' | '));

  // 6) A copy of a point in the history: the first version of the original, picked in the timeline, the button in its banner
  await ev((id) => window.soma.project.open(id), proj.id);
  await waitFor('the original again, its timeline', (id) => window.__t.project()?.id === id && window.__t.versions().count >= 3, 30000, proj.id);
  const first = git(proj.dir, 'rev-list', '--max-parents=0', 'HEAD');
  const firstNotes = git(proj.dir, 'show', `${first}:NOTES.md`);
  await ev(() => document.querySelector('#vdots .vdot').click());
  await waitFor('preview of the first version', () => window.__t.versions().index === 0 && !document.getElementById('btn-copy-version').hidden, 60000);
  const oldCopy = path.join(tmp, 'Bracket v1.soma');
  await app.answers([oldCopy]);
  await ev(() => document.getElementById('btn-copy-version').click());
  await waitFor('the old version as a new model', () => window.__t.project()?.name === 'Bracket v1' && /Bracket v1\.soma$/.test(window.__t.saveState()?.zipPath ?? '') && window.__t.saveState()?.unsaved === false, 90000);
  const v1 = await ev(() => window.__t.project());
  const v1log = git(v1.dir, 'log', '--format=%s').split('\n');
  const v1state = { newId: v1.id !== proj.id, notes: fs.readFileSync(path.join(v1.dir, 'NOTES.md'), 'utf8').trim() === firstNotes && !firstNotes.includes('More here'),
    log: v1log, file: fs.existsSync(oldCopy), originalHead: git(proj.dir, 'rev-parse', 'HEAD') === headBefore };
  check('Make a copy of an old version: its files, a history of its own, the original untouched', v1state.newId && v1state.notes
    && v1log.length === 1 && v1log[0].includes(`(version ${first.slice(0, 7)})`) && v1state.file && v1state.originalHead, JSON.stringify(v1state));

  // 7) Rename or move: the same model (same id and history) in a file of another name and place. The previous file goes
  // into the backups, so no second file of the same model stays behind
  const sub = path.join(tmp, 'moved');
  fs.mkdirSync(sub);
  const movedFile = path.join(sub, 'Bracket final.soma');
  const headInFile = () => spawnSync(PY, ['-c', 'import sys, zipfile, json; print(json.loads(zipfile.ZipFile(sys.argv[1]).read(".soma/zip-info.json")).get("head"))', oldCopy], { encoding: 'utf8' }).stdout.trim();
  const v1Before = { fileHead: headInFile(), head: git(v1.dir, 'rev-parse', 'HEAD'), state: await ev(() => window.soma.project.saveState()) };
  check('Rename or move is an entry of the model menu', await ev(() => document.getElementById('btn-move')?.closest('#menu-doc') !== null));
  await app.answers([movedFile]);
  r = await ev(() => window.soma.project.save(true));
  // From the main process: the window updates its name only on the way through the menu (doSave)
  let now = await ev(() => window.soma.project.current());
  check('Rename or move: the model in the new file, the same id, named after the file',
    !r.error && !r.cancelled && fs.existsSync(movedFile) && now.id === v1.id && now.name === 'Bracket final', JSON.stringify(r));
  check('Rename or move: the previous file is in the backups, not at its old place', !fs.existsSync(oldCopy) && !!r.previous?.backup
    && fs.existsSync(r.previous.backup) && path.basename(r.previous.backup) === 'Bracket v1.soma'
    && path.basename(path.dirname(r.previous.backup)).startsWith(`${v1.id}-moved-`), JSON.stringify({ previous: r.previous, before: v1Before }));
  // … but a previous file saved elsewhere since may hold work that is nowhere else: it stays where it is
  const elsewhere = path.join(tmp, 'elsewhere.soma');
  fs.copyFileSync(movedFile, elsewhere);
  fs.appendFileSync(path.join(v1.dir, 'NOTES.md'), '\nFinal touches\n');
  await waitFor('change seen', () => window.__t.saveState()?.dirtyFiles === 1, 20000);
  r = await save();
  fs.copyFileSync(elsewhere, movedFile); // another computer saved its version into the file
  const movedAgain = path.join(sub, 'Bracket moved.soma');
  await app.answers([movedAgain]);
  r = await ev(() => window.soma.project.save(true));
  check('Rename or move: a previous file saved elsewhere since stays where it is, and the user is told',
    !r.error && fs.existsSync(movedAgain) && fs.readFileSync(movedFile).equals(fs.readFileSync(elsewhere))
    && !r.previous?.backup && /saved elsewhere/.test(r.previous?.kept ?? ''), JSON.stringify(r));

  // 8) Saved elsewhere since, and the user makes a copy instead of replacing it: the other version stays in the file,
  // ours becomes a new model
  fs.copyFileSync(elsewhere, movedAgain);
  fs.appendFileSync(path.join(v1.dir, 'NOTES.md'), '\nOurs\n');
  await waitFor('change seen', () => window.__t.saveState()?.dirtyFiles === 1, 20000);
  const fork = path.join(tmp, 'Bracket ours.soma');
  await app.answers([1, fork]);
  r = await save();
  await waitFor('our version as a new model', () => window.__t.project()?.name === 'Bracket ours', 60000);
  const ours = await ev(() => window.__t.project());
  check('Saved elsewhere since, "Make a copy …": our version a new model, the other one stays in the file',
    r.copied === true && !r.error && ours.id !== v1.id && fs.existsSync(fork) && fs.readFileSync(movedAgain).equals(fs.readFileSync(elsewhere))
    && fs.readFileSync(path.join(ours.dir, 'NOTES.md'), 'utf8').includes('Ours'), JSON.stringify(r));

  // 9) Ctrl Shift S makes a copy: what "Save as" does in other programs, a new file while the original stays
  const keyCopy = path.join(tmp, 'Bracket key.soma');
  await app.answers([keyCopy]);
  await ev(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'S', ctrlKey: true, shiftKey: true, bubbles: true })));
  await waitFor('the copy by Ctrl Shift S', () => window.__t.project()?.name === 'Bracket key' && /Bracket key\.soma$/.test(window.__t.saveState()?.zipPath ?? '') && window.__t.saveState()?.unsaved === false, 60000);
  now = await ev(() => window.__t.project());
  check('Ctrl Shift S: "Make a copy …", a new model in its own file', now.id !== ours.id && fs.existsSync(keyCopy));
} catch (e) {
  console.log('ABORTED:', e.message);
  t.fail();
} finally {
  await app?.stop();
  cleanup(tmp);
  if (app) cleanup(app.ud);
}
console.log(t.fails ? `\n${t.fails} failed` : '\nAll OK');
process.exit(t.fails ? 1 : 0);
