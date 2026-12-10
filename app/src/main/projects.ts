import { shell, type BrowserWindow, type WebContents } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AnimBuildResult, AnimList, CadQueryImportResult, CommitInfo, DrawingBuildResult, DrawingList, ExportResult, FileViewResult, MeshExportOptions, GitLog, MeasureEntity, MeasurePrepared, MeasureRequest, MeasureResponse, ModelMap, OpenResult, PreviewResult,
  ParamResult, ParamState, ParamValue, ProjectInfo, RemoveResult, RenderResult, RestoreResult, ResultEntry, SaveResult, SaveState, SkillInfo, SkillResult,
} from '../shared/types';
import { affectsAnimation } from '../shared/editable';
import { AnimBuilder, listResults, readAnimList, rerunResult, samePath, unbuiltAnimFiles, writeResultsIndex } from './animations';
import { DrawingBuilder, isDrawingFile, readDrawingList } from './drawings';
import { resolveInside } from './files';
import { BuildManager, buildIsStale, currentBuild, newestSourceMtime, runSoma, validBuild } from './build';
import { checkRequest, RenderService, type RenderRequest } from './render';
import { choose, chooseCadQueryScript, chooseEntryScript, chooseExportTarget, chooseFolder, choosePath, documentsDir, trashItem } from './dialogs';
import { applyFolder, planFolder, preflightFolder, refreshFolderSection, topLevelScripts } from './folders';
import { GitRepo, type GitStatus } from './git';
import { MeasureService } from './measure';
import { ensureEnv, envIsCurrent, installMissing, missingPackages } from './packages';
import { checkParamValue, isParamValue, readUserParams, writeUserParams } from './params';
import { backupsDir, helpDir, previewsDir, skillBackupsDir, skillDirs, userDataDir } from './paths';
import { syncHelpImages } from './help';
import { HELP_SKILL } from '../shared/help';
import { previewComplete as previewReady, stepPreview, storeBuildAsPreview, type StepStamp } from './previews';
import {
  agentsEntries, checkValue, cleanValues, copySkill, copyStamps, isSkillId, isSkillMode, librarySkill, listSkills, modeOf, refreshSkillCopies, removeSkill, withMode, writeAgentsList,
  type SkillValues,
} from './skills';
import { isNewerVersion } from '../shared/version';
import { SomaAI } from './somaai';
import { TerminalManager } from './terminals';
import { watchProject } from './watcher';
import {
  backupWorkspace, createProject, discardWorkspace, extractProject, folderId, forgetProject, getAppState, inspectProject, isFolderProject, isProjectId, isUntouched, patchAppState, projectDir, registerFolder,
  getSkillDefaults, readProjectJson, readSkillModes, renameProject, setLastProject, setSkillDefault, stampAppVersion, updateProjectSkills,
} from './workspace';
import { readZipTexts, saveProjectZip, ZIP_INFO_PATH, type ZipInfo } from './zip';
import { claimOpen, markClosed, markOpen, openElsewhereShown, OPEN_ELSEWHERE } from './openlock';

/** Alles, was zu einem geöffneten Projekt gehört. Beim Wechsel wird es vollständig abgebaut. */
interface Session {
  id: string;
  dir: string;
  /** Geöffneter Ordner des Nutzers (Ordner-Modus, folders.ts): kein git init, Snapshot, Restore oder Speichern als .soma. */
  folder: boolean;
  builds: BuildManager;
  terminals: TerminalManager;
  /** SOMA AI, the built-in agent (somaai.ts). Starts on the first request from the chat. */
  ai: SomaAI;
  git: GitRepo;
  measure: MeasureService;
  /** Animationen bauen (E58), ausgelöst vom Watcher, der Oberfläche oder vor einem Video. */
  anims: AnimBuilder;
  /** Zeichnungen bauen (E76), nur auf Wunsch aus dem Dokument „Drawings“. */
  drawings: DrawingBuilder;
  animTimer?: NodeJS.Timeout;
  stopWatch: () => void;
  poll: NodeJS.Timeout;
  signature: string;
  /** Legt gerade den Build als Vorschau des letzten Commits ab (cachePreview). */
  caching?: boolean;
  /** Preview of an older version being converted (preview): the user can cancel it, a newer request replaces it. */
  previewJob?: { kill: () => void; cancelled: boolean };
  /** Projektumgebung bereit (E67): Fehlertext oder null. */
  env: Promise<string | null>;
  /** STEP-Dateien im Viewer: schon gehashte Dateien und laufende Umwandlungen (ein Doppelklick wandelt nicht zweimal um). */
  stepStamps: Map<string, StepStamp>;
  stepJobs: Map<string, Promise<FileViewResult>>;
}

/** Nur diese Dateien zeigt der Viewer aus dem Projekt. */
// Files from the project with CAD geometry in the viewer, so they can be measured. FreeCAD files go through soma's
// converter (python/soma/fcstd.py) to the same kind of preview as a STEP file
const STEP_FILE = /\.(step|stp|fcstd)$/i;
/** Im Viewer zeigbar: STEP und Netzdateien (Netze ohne Messen, ihnen fehlt die CAD-Geometrie) */
const VIEW_FILE = /\.(step|stp|fcstd|stl|3mf|amf|obj)$/i;

const POLL_MS = 2000;
/** Letzte JSON-Zeile einer Ausgabe von `soma … --json` (davor können Meldungen von Bibliotheken stehen). */
function lastJson<T>(out: string): T | null {
  for (const line of out.trim().split(/\r?\n/).reverse()) {
    try { const v = JSON.parse(line) as unknown; if (v && typeof v === 'object') return v as T; } catch { /* keine JSON-Zeile */ }
  }
  return null;
}
const safeFileName = (n: string) => n.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Model';
/** Modelle werden als .soma gespeichert (E79), innen eine ZIP. Geöffnet wird auch eine .zip. */
/** Netzformate, für die `soma export` Einheit, Achse und Detailstufe kennt (Issue #8) */
const MESH_EXPORT_FORMATS = ['stl', '3mf', 'amf', 'obj', 'glb', 'gltf'];
/** Einstellungen aus dem Renderer als Argumente für `soma export`. Was nicht passt, fällt weg: Dann gilt die Vorgabe des Formats. */
function meshExportArgs(mesh: unknown): string[] {
  const o = (mesh && typeof mesh === 'object' ? mesh : {}) as MeshExportOptions;
  const out: string[] = [];
  if (o.units === 'mm' || o.units === 'm') out.push('--units', o.units);
  if (o.up === 'z' || o.up === 'y') out.push('--up', o.up);
  if (o.detail === 'coarse' || o.detail === 'normal' || o.detail === 'fine') out.push('--detail', o.detail);
  return out;
}

const MODEL_EXT = '.soma';
const isModelFile = (p: string) => p.toLowerCase().endsWith(MODEL_EXT);
/** Pfad mit .soma: „x“ und „x.zip“ werden „x.soma“. */
const modelPath = (p: string) => (isModelFile(p) ? p : `${p.replace(/\.zip$/i, '')}${MODEL_EXT}`);

/** The marker the app puts into a model file when saving (zip.ts). null: unreadable, or an older file without it. */
async function readZipInfo(zipPath: string): Promise<ZipInfo | null> {
  const r = await zipInfoOf(zipPath);
  return 'error' in r ? null : r.info;
}

/** Like readZipInfo, but tells an unreadable file (a share that is gone, a half-synced file) from one without marker. */
async function zipInfoOf(zipPath: string): Promise<{ info: ZipInfo | null } | { error: string }> {
  let t: string | null | undefined;
  try { t = (await readZipTexts(zipPath, [ZIP_INFO_PATH]))[ZIP_INFO_PATH]; }
  catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  try { return { info: t ? JSON.parse(t) as ZipInfo : null }; } catch { return { info: null }; }
}

/** Size and time of a file, to notice that someone else wrote it in the meantime. null: not there or not reachable. */
function fileStamp(p: string): string | null {
  try { const st = fs.statSync(p); return `${st.size}:${st.mtimeMs}`; } catch { return null; }
}

/**
 * Das offene Projekt und alles, was mit Speichern, Öffnen und Verlauf zu tun hat.
 *
 * Grundsätze: Speichern nur ausdrücklich (E21). Nichts wird still überschrieben oder gelöscht: ein Arbeitsordner, den eine
 * Modelldatei (.soma oder .zip) ersetzt, wandert in die Sicherungen. Der Agent committet selbst, die App legt nur beim Speichern einen Snapshot an (E8).
 */
export class ProjectController {
  session: Session | null = null;
  /** Unsichtbares Fenster für Bilder und Videos (E58), eins für die App. */
  readonly renders = new RenderService();

  /** Called when the open model changes (opened, left, saved to a file): main.ts tells external agents (bridge.ts). */
  onModel: (() => void) | null = null;

  constructor(private readonly getWin: () => BrowserWindow | null, private readonly wc: WebContents) {}

  private send(channel: string, ...args: unknown[]) { if (!this.wc.isDestroyed()) this.wc.send(channel, ...args); }
  need(): Session { if (!this.session) throw new Error('No project open'); return this.session; }

  // ---- Sitzung ----------------------------------------------------------------------------------------------------

  info(): ProjectInfo {
    const s = this.need();
    const { name, problems } = inspectProject(s.id);
    return { id: s.id, name, dir: s.dir, problems, autoBuild: s.builds.autoBuild, folder: s.folder, entry: readProjectJson(s.id)?.entry || 'model.py' };
  }

  close(): void {
    const s = this.session;
    if (!s) return;
    clearInterval(s.poll);
    clearTimeout(s.animTimer);
    this.cancelPreview(s);
    s.stopWatch();
    s.anims.dispose();
    s.drawings.dispose();
    s.builds.dispose();
    s.terminals.killAll();
    void s.ai.dispose();
    s.measure.stop();
    markClosed(s.id);
    this.session = null;
    this.onModel?.();
  }

  /**
   * Verlässt das offene Modell (Wechsel zu einem anderen, Beenden der App). Ein neues Modell, das noch genau der Vorlage
   * entspricht, verschwindet dabei (E69): Es gibt nichts, was verloren gehen könnte, und die Startseite füllt sich nicht
   * mit leeren „Neues Modell“. Alles andere bleibt liegen wie bisher.
   */
  async leave(keepUntouched = false): Promise<void> {
    const s = this.session;
    if (!s) return;
    // SOMA AI first: no request from the chat may start it again in this folder while the model is being left
    const aiGone = s.ai.dispose();
    // keepUntouched: a headless window of an external agent ends (E113); the agent still has the folder of its new model
    const untouched = !keepUntouched && await isUntouched(s.id);
    // Die Shells halten den Ordner fest, bis sie wirklich beendet sind. SOMA AI and the commands it runs as well
    const shells = untouched ? Promise.all([s.terminals.killAllAndWait(), aiGone]) : null;
    this.close();
    if (shells) await shells;
    if (untouched && !(await discardWorkspace(s.id))) console.error(`[soma] Could not discard the unchanged model ${s.id} (folder in use), it stays.`);
  }

  async open(id: string): Promise<ProjectInfo> {
    if (openElsewhereShown(id)) throw new Error(OPEN_ELSEWHERE);
    // Dasselbe Modell neu öffnen (etwa „Arbeitsstand behalten“ beim Öffnen seiner Datei) verwirft es nie
    if (this.session?.id === id) this.close(); else await this.leave();
    // Taken only now: another window may have opened it while this one was leaving its model
    if (!claimOpen(id)) throw new Error(OPEN_ELSEWHERE);
    const dir = projectDir(id);
    const folder = isFolderProject(id);
    if (folder && !fs.existsSync(dir)) { markClosed(id); throw new Error(`The folder no longer exists: ${dir}. Open it again with “Open folder” at its new place.`); }
    const builds = new BuildManager(dir);
    const terminals = new TerminalManager(this.wc, dir);
    const ai = new SomaAI(this.wc, dir, !!getAppState(id).aiFresh, () => patchAppState(id, { aiFresh: false }));
    const git = new GitRepo(dir);
    // Ältere Projekte: Zwischenergebnisse auch aus den Commits des Agenten heraushalten. Im Ordner-Modus gehört das Repository
    // dem Nutzer, dort hält .soma/.gitignore die Zwischenergebnisse heraus
    if (!folder) void git.ensureIgnored();
    else {
      try { refreshFolderSection(dir, readProjectJson(id)?.entry || 'model.py', backupsDir(), id); }
      catch (e) { console.error('[soma] Could not update the SOMA section in AGENTS.md:', e); }
    }
    const skillsUpdated = this.refreshSkills(id, dir);
    syncHelpImages(dir, helpDir()); // Bilder der Anleitung (E83) fehlen nach dem Öffnen einer .soma-Datei oder sind von einer älteren App
    const anims = new AnimBuilder(dir, () => this.send('anim:changed'));
    const drawings = new DrawingBuilder(dir, () => this.send('drawings:changed'));
    const stopWatch = watchProject(dir, (rel) => builds.sourceChanged(rel ? path.join(dir, rel) : null), () => this.send('fs:changed'),
      (rel) => this.animFileChanged(rel), () => builds.externalResult(), () => this.send('drawings:changed'));
    // Projektumgebung (E67): Meist steht sie schon, sonst legt `soma env` sie in rund 0,5 s an. Die Terminals kennen ihre
    // Pfade vorab, gewartet wird nur vor dem Installieren von Paketen
    const env = envIsCurrent(dir) ? Promise.resolve(null) : ensureEnv(dir);
    const session: Session = { id, dir, folder, builds, terminals, ai, git, measure: new MeasureService(dir), anims, drawings, stopWatch, signature: '', env, stepStamps: new Map(), stepJobs: new Map(), poll: setInterval(() => void this.pollGit(), POLL_MS) };
    this.session = session;
    markOpen(id);
    void env.then((err) => { if (err) { console.error('[soma]', err); builds.reportPackageError(err); } });
    // Built animations are not in the model file (.soma/anim/, zip.ts): the ones missing after opening it are built again,
    // once the model builds (packages from requirements.txt may still be installing)
    let animsMissing = unbuiltAnimFiles(dir, readAnimList(dir)).length > 0;
    const buildAnims = () => {
      if (!animsMissing || this.session !== session) return;
      animsMissing = false;
      console.log('[project] building the animations missing after opening');
      void anims.request(null);
    };
    builds.on('status', (st) => {
      this.send('build:status', st);
      if (st.state === 'ok' && !st.stale) { void this.cachePreview(session); buildAnims(); }
    });
    setLastProject(id);
    console.log(`[project] opened ${id}`);
    // Gilt der letzte Build noch (seit seinem Start nichts geändert), zeigt der Viewer ihn gleich, statt neu zu bauen. Sonst
    // erster Build direkt beim Öffnen, damit der Viewer nicht leer ist (der Nutzer kann Auto-Build danach abschalten).
    const last = currentBuild(dir);
    // Fehlen Pakete aus requirements.txt (Modell von einem anderen Rechner), erst installieren, dann bauen
    const installing = this.installPackages(session, !last);
    if (!installing && !last) builds.start('project opened');
    else if (!installing) void env.then(buildAnims);
    const info: ProjectInfo = { ...this.info(), ...(skillsUpdated.length ? { skillsUpdated } : {}) };
    this.send('project:changed', info);
    this.onModel?.();
    // Erst nach project:changed: Das Fenster räumt beim Projektwechsel den Viewer leer und lädt danach das Modell
    if (last) builds.adopt(last);
    return info;
  }

  /**
   * Skills of the model that nobody changed in it follow the library: after an update of the app or an edit in Settings
   * (skills.ts, refreshSkillCopies). Returns the titles of the updated ones for a note in the window.
   */
  private refreshSkills(id: string, dir: string): string[] {
    try {
      const pj = readProjectJson(id);
      const modes = readSkillModes(id);
      // Saved by a newer app: this one would only bring older versions
      if (!pj || !modes || isNewerVersion(pj.app_version)) return [];
      const r = refreshSkillCopies(dir, skillDirs(), modes, pj.skill_settings, pj.skill_copies, skillBackupsDir(id));
      if (!r.updated.length) return [];
      updateProjectSkills(id, { copies: r.stamps });
      // Name and occasion of a skill can change with its text
      const warning = writeAgentsList(dir, agentsEntries(dir, skillDirs(), modes));
      if (warning) console.warn('[soma]', warning);
      console.log(`[project] skills updated to the version of the app: ${r.updated.join(', ')}`);
      return r.updated.map((x) => librarySkill(skillDirs(), x)?.title ?? x);
    } catch (e) {
      console.error('[soma] Could not update the skills of the model:', e);
      return [];
    }
  }

  /** After a change in the library (Settings): the open model follows it as on opening. Titles of the updated skills. */
  refreshOpenSkills(): string[] {
    const s = this.session;
    return s ? this.refreshSkills(s.id, s.dir) : [];
  }

  /**
   * Opening a model this computer knows (Recent on the start page). Its model file may have been saved elsewhere since
   * (a network folder, another computer): then it goes the way of opening the file, which compares and asks, instead
   * of silently opening the older working folder here, whose next save would replace the other computer's work.
   */
  async openKnown(id: string): Promise<OpenResult> {
    const st = getAppState(id);
    if (!isFolderProject(id) && st.zipPath && isModelFile(st.zipPath) && fs.existsSync(st.zipPath)) {
      const info = await readZipInfo(st.zipPath);
      const head = info?.head ?? null;
      if (info && info.id === id && head && head !== (st.savedHead ?? null) && head !== (st.seenHead ?? null)) {
        console.log(`[project] ${id}: the model file was saved elsewhere since, comparing`);
        return this.openZipFile(st.zipPath, true);
      }
    }
    await this.open(id);
    return { cancelled: false, opened: true };
  }

  /**
   * „Open folder“ (Ordner-Modus): SOMA in einem Ordner des Nutzers. Erst die Einstiegsdatei klären, dann sagt ein Hinweis,
   * was angelegt und was geändert wird (Wunsch des Nutzers), mit Abbrechen. Ein schon eingerichteter Ordner öffnet ohne Frage.
   */
  async openFolder(given?: string): Promise<OpenResult> {
    // `given`: a known folder, e.g. the original of a component (components.ts), else the user picks one
    const picked = given ?? await chooseFolder(this.getWin());
    if (!picked) return { cancelled: true };
    const dir = path.resolve(picked);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { cancelled: false, error: `Not a folder: ${dir}` };
    // `..name` is a name inside, only `..` itself or `../` leads out
    const inside = (a: string, b: string) => { const r = path.relative(b, a); return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)); };
    if (inside(dir, userDataDir()) || inside(userDataDir(), dir)) return { cancelled: false, error: 'This folder holds the app data of SOMA. Choose another folder.' };
    try { preflightFolder(dir); }
    catch (e) { return { cancelled: false, error: `The folder could not be set up: ${e instanceof Error ? e.message : String(e)}` }; }
    /** Inside the folder, also after following links (resolveInside). */
    const within = (rel: string) => { try { resolveInside(dir, rel); return true; } catch { return false; } };

    // Schon eingetragen (gleicher Ordner): nur die Einstiegsdatei aus project.json prüfen
    const pj = (() => { try { return JSON.parse(fs.readFileSync(path.join(dir, '.soma', 'project.json'), 'utf8')) as { entry?: unknown }; } catch { return null; } })();
    let entry = typeof pj?.entry === 'string' && pj.entry && within(pj.entry) && fs.existsSync(path.join(dir, pj.entry)) ? pj.entry : null;
    let createModel = false;
    if (!entry && fs.existsSync(path.join(dir, 'model.py'))) entry = 'model.py';
    if (!entry) {
      const scripts = topLevelScripts(dir);
      if (!scripts.length) { createModel = true; entry = 'model.py'; }
      else {
        const c = await choose(this.getWin(), {
          title: 'Open folder',
          message: 'Which script builds the model?',
          detail: `The folder has no model.py, but other Python scripts (${scripts.slice(0, 5).join(', ')}${scripts.length > 5 ? ' …' : ''}). ` +
            'Choose the one that builds the model (plain CadQuery with show_object or result works too), or start a new model.py from the template.',
          buttons: ['Choose script …', 'Create model.py', 'Cancel'],
        });
        if (c === 1) { createModel = true; entry = 'model.py'; }
        else if (c !== 0) return { cancelled: true };
        else {
          const file = await chooseEntryScript(this.getWin(), dir);
          if (!file) return { cancelled: true };
          const rel = path.relative(dir, file);
          if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) || !within(rel)) return { cancelled: false, error: 'The script must be inside the folder.' };
          entry = rel.split(path.sep).join('/');
        }
      }
    }

    let plan: ReturnType<typeof planFolder>;
    try { plan = planFolder(dir, entry, createModel); }
    catch (e) { return { cancelled: false, error: `The folder could not be set up: ${e instanceof Error ? e.message : String(e)}` }; }
    if (plan.create.length || plan.change.length) {
      const lines: string[] = [];
      if (plan.create.length) lines.push('Creates:', ...plan.create.map((l) => `  ${l}`));
      if (plan.change.length) lines.push(...(lines.length ? [''] : []), 'Changes:', ...plan.change.map((l) => `  ${l}`), '', 'Changed files are backed up first.');
      lines.push('', 'Your other files stay as they are. SOMA does not create a Git repository or commit here.');
      const c = await choose(this.getWin(), {
        title: 'Open folder',
        message: plan.change.length ? `SOMA creates and changes files in ${path.basename(dir)}.` : `SOMA creates files in ${path.basename(dir)}.`,
        detail: `${dir}\n\n${lines.join('\n')}`,
        buttons: ['Open', 'Cancel'],
      });
      if (c !== 0) return { cancelled: true };
    }
    let id: string;
    try {
      const r = applyFolder(plan, backupsDir());
      id = r.id;
      const known = folderId(dir);
      if (known && known !== id) forgetProject(known); // derselbe Ordner unter alter Kennung (project.json ersetzt)
      registerFolder(id, dir);
      patchAppState(id, {}); // zweite Kopie des Projektzustands (E27)
    } catch (e) {
      return { cancelled: false, error: `The folder could not be set up: ${e instanceof Error ? e.message : String(e)}` };
    }
    await this.open(id);
    return { cancelled: false, opened: true };
  }

  /** Copying, the first build and the first commit take a few seconds: the window shows the steps on its loading screen. */
  async create(name?: string): Promise<ProjectInfo> {
    const step = (s: string) => this.send('project:step', { step: s });
    step('Creating the model');
    const { id } = await createProject(name, undefined, step);
    step('Opening the model');
    return this.open(id);
  }

  /**
   * Neues Modell aus einem CadQuery-Skript (E100). `soma cadquery import` läuft vor dem ersten Build und dem Startcommit:
   * Ein Export aus SOMA wird zurückgedreht, ein fremdes Skript baut im Kompatibilitätsmodus. Das Original liegt danach in
   * inputs/, die ersetzte Vorlage in workspace-backups/. Scheitert der Import, entsteht kein Modell.
   */
  async createFromCadQuery(): Promise<CadQueryImportResult> {
    const file = await chooseCadQueryScript(this.getWin());
    if (!file) return { cancelled: true, warnings: [] };
    // Import, erster Build und Startcommit dauern einige Sekunden: Das Fenster zeigt die Schritte in einer Ladeanzeige
    const step = (s: string) => this.send('project:step', { step: s, file: path.basename(file) });
    step('Reading the script');
    let warnings: string[] = [];
    try {
      const { id } = await createProject(path.parse(file).name.trim() || undefined, async (dir, pid) => {
        const r = await runSoma(['cadquery', 'import', file, '--project', dir, '--backup', path.join(backupsDir(), `${pid}-import`), '--json'], dir);
        const res = lastJson<{ status?: string; error?: string; warnings?: string[] }>(r.out);
        if (!r.ok || res?.status !== 'ok') throw new Error(res?.error || (r.err || r.out).trim().split(/\r?\n/).pop() || 'unknown error');
        warnings = Array.isArray(res.warnings) ? res.warnings.map(String) : [];
      }, step);
      step('Opening the model');
      return { info: await this.open(id), warnings };
    } catch (e) {
      return { warnings: [], error: `The script could not be imported: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  /**
   * Fehlen Pakete aus requirements.txt in der Projektumgebung, werden sie installiert (E67), und Builds warten so lange.
   * `build`: danach bauen. Gibt zurück, ob installiert wird.
   */
  private installPackages(s: Session, build: boolean): boolean {
    const missing = missingPackages(s.dir);
    if (!missing.length) return false;
    void s.builds.installFirst(missing, async () => (await s.env) ?? installMissing(s.dir), build);
    return true;
  }

  /** Meldet dem Fenster, wenn sich Verlauf oder Änderungsstand geändert haben (auch durch Commits des Agenten). */
  private async pollGit(): Promise<void> {
    const s = this.session;
    if (!s) return;
    try {
      const hasRepo = fs.existsSync(path.join(s.dir, '.git'));
      const st = hasRepo ? await s.git.status() : { head: null, changed: 0 };
      const sig = `${hasRepo ? 1 : 0}|${st.head}|${st.changed}`;
      if (this.session !== s || sig === s.signature) return;
      s.signature = sig;
      this.send('versions:changed');
      this.send('save:state', await this.saveState());
      if (hasRepo) void this.cachePreview(s, st as GitStatus);
    } catch { /* nächster Durchlauf */ }
  }

  /**
   * Vorschau-Cache für die Zeitleiste: Liegt auf der Platte genau die output/model.step des letzten Commits und daneben der
   * vollständige Build, der sie geschrieben hat, zeigt dieser Build genau diesen Commit. Dann wird er als dessen Vorschau
   * abgelegt, und ein Sprung zurück muss die STEP-Datei nicht wieder einlesen und vernetzen (bei großen Modellen Minuten).
   * Until 0.11 the whole working folder had to be clean: when the agent went on editing right after its commit, the commit
   * stayed without a cache (issue #17). Ausgelöst von neuen Commits (auch des Agenten) und fertigen Builds. Was nicht passt,
   * bleibt einfach ohne Cache.
   */
  private async cachePreview(s: Session, known?: GitStatus): Promise<void> {
    if (this.session !== s || s.caching || s.builds.busy) return;
    s.caching = true;
    try {
      const st = known ?? (fs.existsSync(path.join(s.dir, '.git')) ? await s.git.status() : null);
      if (!st || !st.head || this.session !== s || s.builds.busy) return;
      const target = path.join(previewsDir(), s.id, st.head);
      if (fs.existsSync(path.join(target, 'model.glb')) && fs.existsSync(path.join(target, 'geometry'))) return;
      // The build on disk wrote the STEP file on disk (builds lock each other out, storeBuildAsPreview checks that no other
      // build finished meanwhile). If that file is the committed one, the build shows the commit, whatever else changed
      const last = validBuild(s.dir);
      if (!last || !(await s.git.sameAsCommitted(st.head, 'output/model.step'))) return;
      await storeBuildAsPreview(s.dir, target, last, () => this.session === s && !s.builds.busy);
    } catch { /* ohne Cache: Die Vorschau entsteht beim Ansehen aus der STEP-Datei */ } finally { s.caching = false; }
  }

  // ---- Speicherstand ----------------------------------------------------------------------------------------------

  async saveState(): Promise<SaveState> {
    const s = this.need();
    const hasRepo = await s.git.isRepo();
    const st = hasRepo ? await s.git.status() : { dirty: false, changed: 0, head: null };
    // Erst nach den Git-Abfragen lesen: Läuft währenddessen ein Speichern durch, wäre der Stand sonst veraltet, und eine
    // Abfrage der Verlaufsleiste könnte nach der frischen Meldung noch „nicht gespeichert“ schicken
    const app = getAppState(s.id);
    let unsaved: boolean;
    if (s.folder) unsaved = false; // der Ordner ist das Modell, es gibt keine Modelldatei
    else if (!app.zipPath) unsaved = true;
    else if (hasRepo) unsaved = st.dirty || st.head !== (app.savedHead ?? null);
    else unsaved = newestSourceMtime(s.dir) > (app.savedAt ?? 0); // ohne Git bleibt nur der Zeitvergleich
    return { zipPath: app.zipPath ?? null, savedHead: app.savedHead ?? null, head: st.head, dirtyFiles: st.changed, unsaved, hasRepo, savedAt: app.zipPath ? app.savedAt ?? null : null };
  }

  /** Modelldatei im Dateimanager zeigen. Noch nicht gespeichert (oder Datei verschwunden): den Arbeitsordner öffnen. */
  async reveal(workspace = false): Promise<void> {
    const s = this.need();
    const zip = getAppState(s.id).zipPath;
    if (workspace) await shell.openPath(s.dir);
    else if (zip && fs.existsSync(zip)) shell.showItemInFolder(zip);
    else await shell.openPath(s.dir);
  }

  /**
   * Export über `soma export` (E34) mit Dateidialog: ein Bauteil in eine gewählte Datei, alle Bauteile (ohne Referenz- und
   * Zukaufteile) als je eine Datei in einen gewählten Ordner. soma schreibt in einen leeren Ordner unter Temp, die App
   * kopiert danach. So landet nichts in exports/ des Projekts, und eine vorhandene Datei wird nie ohne Rückfrage ersetzt.
   * `assembly`: the whole model as one STEP file (issue #11, `soma export --assembly`), saved like a single part.
   */
  async exportModel(format: string, part: string | null, mesh?: unknown, assembly = false): Promise<ExportResult> {
    const s = this.need();
    if (!/^[a-z0-9]{2,5}$/.test(format)) return { ok: false, files: [], error: `Unknown format: ${format}` };
    if (assembly && (format !== 'step' || part)) return { ok: false, files: [], error: 'Only STEP can hold the whole model in one file.' };
    const meshArgs = MESH_EXPORT_FORMATS.includes(format) ? meshExportArgs(mesh) : [];
    const last = getAppState(s.id).exportDir;
    const startDir = last && fs.existsSync(last) ? last : documentsDir();
    const modelName = safeFileName(readProjectJson(s.id)?.name ?? 'Model');
    const single = !!part || assembly;
    const target = await chooseExportTarget(this.getWin(), part
      ? { kind: 'file', title: `Export “${part}”`, defaultPath: path.join(startDir, `${safeFileName(part)}.${format}`), ext: format }
      : assembly
        ? { kind: 'file', title: 'Export the model as one STEP file', defaultPath: path.join(startDir, `${modelName}.step`), ext: 'step' }
        : { kind: 'dir', title: 'Choose a folder for the export', defaultPath: startDir });
    if (!target) return { ok: false, files: [], cancelled: true };
    let tmp: string | null = null;
    try {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'soma-export-'));
      // `--` vor dem Namen: Bauteilnamen dürfen mit einem Minus beginnen, ohne als Option zu gelten
      const args = ['export', '--format', format, ...meshArgs, '--project', s.dir, '--out', tmp, ...(part ? ['--', part] : assembly ? ['--assembly'] : ['--all'])];
      const r = await runSoma(args, s.dir, 10 * 60 * 1000);
      if (!r.ok) {
        const msg = (r.err || r.out).trim().split(/\r?\n/).slice(-3).join('\n');
        return { ok: false, files: [], error: msg || 'Export failed' };
      }
      // Alles aus dem Ordner übernehmen, nicht nur die gemeldeten Dateien (glTF kann eine .bin daneben schreiben)
      const dir = tmp;
      const made = fs.readdirSync(dir).filter((n) => fs.statSync(path.join(dir, n)).isFile());
      if (!made.length) return { ok: false, files: [], error: 'soma did not write a file.' };
      const plan: [string, string][] = [];
      if (single) {
        const main = made.find((n) => n.toLowerCase().endsWith(`.${format}`)) ?? made[0];
        const dest = path.extname(target) ? target : `${target}.${format}`;
        plan.push([path.join(dir, main), dest]);
        for (const n of made) if (n !== main) plan.push([path.join(dir, n), path.join(path.dirname(dest), n)]);
      } else for (const n of made) plan.push([path.join(dir, n), path.join(target, n)]);
      // Beim Einzelexport hat der Speichern-Dialog für die Hauptdatei schon gefragt, alles andere fragt die App
      const exists = plan.filter(([, d], i) => !(single && i === 0) && fs.existsSync(d)).map(([, d]) => path.basename(d));
      if (exists.length) {
        const c = await choose(this.getWin(), {
          title: 'Export', message: exists.length === 1 ? 'This file already exists in the folder:' : `These ${exists.length} files already exist in the folder:`,
          detail: `${exists.slice(0, 10).join('\n')}${exists.length > 10 ? `\n… and ${exists.length - 10} more` : ''}`, buttons: ['Replace', 'Cancel'],
        });
        if (c !== 0) return { ok: false, files: [], cancelled: true };
      }
      for (const [src, dest] of plan) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
      }
      const dest = single ? plan[0][1] : target;
      patchAppState(s.id, { exportDir: single ? path.dirname(dest) : target });
      // Hinweise von soma (z. B. ein Netz, das nicht geschlossen ist, mit den betroffenen Flächen) an den Benutzer weitergeben
      const warnings = r.out.split(/\r?\n/).filter((l) => l.startsWith('warning: ')).map((l) => l.slice(9).trim());
      return { ok: true, files: plan.map(([, d]) => d), target: dest, ...(warnings.length ? { warnings } : {}) };
    } catch (e) {
      return { ok: false, files: [], error: `Export failed: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  /**
   * Das Modell als reines CadQuery-Skript (E100). soma schreibt erst in einen leeren Ordner unter Temp, danach weiß die App,
   * ob es eine Datei wird oder (mit parts/) ein Ordner, und fragt nach dem Ziel. Vorhandenes ersetzt sie nur nach Rückfrage.
   */
  async exportCadQuery(): Promise<ExportResult> {
    const s = this.need();
    const name = safeFileName(readProjectJson(s.id)?.name ?? 'Model');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'soma-cq-'));
    try {
      const r = await runSoma(['cadquery', 'export', '--project', s.dir, '--out', path.join(tmp, `${name}.py`), '--json'], s.dir);
      const res = lastJson<{ status?: string; mode?: string; error?: string; warnings?: string[] }>(r.out);
      if (!r.ok || res?.status !== 'ok') return { ok: false, files: [], error: res?.error || (r.err || r.out).trim().split(/\r?\n/).slice(-3).join('\n') || 'Export failed' };
      const folder = res.mode === 'folder';
      const last = getAppState(s.id).exportDir;
      const startDir = last && fs.existsSync(last) ? last : documentsDir();
      const target = await chooseExportTarget(this.getWin(), folder
        ? { kind: 'dir', title: `Choose a folder for the CadQuery model (a folder “${name}” is created in it)`, defaultPath: startDir }
        : { kind: 'file', title: 'Export as CadQuery script', defaultPath: path.join(startDir, `${name}.py`), ext: 'py', label: 'CadQuery script' });
      if (!target) return { ok: false, files: [], cancelled: true };
      const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
      const plan: [string, string][] = [];
      let dest: string;
      if (folder) {
        dest = path.join(target, name);
        for (const f of walk(path.join(tmp, name))) plan.push([f, path.join(dest, path.relative(path.join(tmp, name), f))]);
      } else {
        dest = /\.py$/i.test(target) ? target : `${target}.py`;
        plan.push([path.join(tmp, `${name}.py`), dest]);
        // Mitgebrachte Dateien (inputs/), die das Skript lädt, kommen daneben
        if (fs.existsSync(path.join(tmp, 'inputs'))) for (const f of walk(path.join(tmp, 'inputs'))) plan.push([f, path.join(path.dirname(dest), path.relative(tmp, f))]);
      }
      // Für die Hauptdatei hat der Speichern-Dialog schon gefragt, alles andere fragt die App
      const exists = plan.filter(([, d], i) => !(!folder && i === 0) && fs.existsSync(d)).map(([, d]) => path.relative(path.dirname(dest), d));
      if (exists.length) {
        const c = await choose(this.getWin(), {
          title: 'Export as CadQuery', message: exists.length === 1 ? 'This file already exists:' : `These ${exists.length} files already exist:`,
          detail: `${exists.slice(0, 10).join('\n')}${exists.length > 10 ? `\n… and ${exists.length - 10} more` : ''}`, buttons: ['Replace', 'Cancel'],
        });
        if (c !== 0) return { ok: false, files: [], cancelled: true };
      }
      for (const [src, d] of plan) {
        fs.mkdirSync(path.dirname(d), { recursive: true });
        fs.copyFileSync(src, d);
      }
      patchAppState(s.id, { exportDir: folder ? target : path.dirname(dest) });
      return { ok: true, files: plan.map(([, d]) => d), target: dest, warnings: Array.isArray(res.warnings) ? res.warnings.map(String) : [] };
    } catch (e) {
      return { ok: false, files: [], error: `Export failed: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  /**
   * Das ganze Modell als ZIP exportieren (E79), etwa für jemanden ohne SOMA: derselbe Inhalt wie die .soma-Datei (Code,
   * Ergebnisse, Verlauf). Anders als Speichern ohne Snapshot und ohne die Modelldatei zu ändern, der Speicherstand bleibt.
   * Änderungen seit dem letzten Commit stecken nur als Dateien darin, der Marker sagt das (`dirty`). Die App öffnet die
   * ZIP wieder wie eine .soma.
   */
  async exportZip(): Promise<ExportResult> {
    const s = this.need();
    const app = getAppState(s.id);
    const startDir = app.exportDir && fs.existsSync(app.exportDir) ? app.exportDir : documentsDir();
    const pj = readProjectJson(s.id);
    const target = await chooseExportTarget(this.getWin(), {
      kind: 'file', title: 'Export the model as a ZIP', defaultPath: path.join(startDir, `${safeFileName(pj?.name ?? 'Model')}.zip`), ext: 'zip', label: 'ZIP',
    });
    if (!target) return { ok: false, files: [], cancelled: true };
    const dest = /\.zip$/i.test(target) ? target : `${target}.zip`;
    if (app.zipPath && fs.existsSync(dest) && samePath(dest, app.zipPath)) {
      return { ok: false, files: [], error: 'This is the model’s own file. Choose another name for the ZIP.' };
    }
    if (dest !== target && fs.existsSync(dest)) {
      const c = await choose(this.getWin(), { title: 'Export', message: `${path.basename(dest)} already exists. Replace it?`, detail: dest, buttons: ['Replace', 'Cancel'] });
      if (c !== 0) return { ok: false, files: [], cancelled: true };
    }
    const warnings: string[] = [];
    let release: (() => void) | undefined;
    try {
      // Wie beim Speichern: aktuelles Ergebnis, Verlauf gepackt, kein Build während des Packens
      if (!s.builds.busy && buildIsStale(s.dir)) s.builds.start('before exporting');
      await s.builds.whenIdle();
      if (s.builds.status.state === 'error') warnings.push('The last build failed. The ZIP contains the last successful version of output/model.step.');
      release = s.builds.hold();
      let dirty = false;
      // Im Ordner-Modus geht das Repository des Nutzers nicht mit und wird nicht umgepackt
      if (!s.folder && await s.git.isRepo()) {
        try { await s.git.pack(); } catch { /* nur größer */ }
        dirty = (await s.git.status()).dirty;
      }
      const info: ZipInfo = { savedAt: new Date().toISOString(), head: s.folder ? null : await s.git.head(), id: s.id, name: pj?.name ?? s.id, ...(dirty ? { dirty } : {}) };
      // The analyses go along as a list with their values (their results are too large, zip.ts)
      try { writeResultsIndex(s.dir); } catch (e) { console.warn('[soma] Could not write the list of analyses:', e); }
      await saveProjectZip(s.dir, dest, info, !s.folder);
      patchAppState(s.id, { exportDir: path.dirname(dest) });
      return { ok: true, files: [dest], target: dest, ...(warnings.length ? { warnings } : {}) };
    } catch (e) {
      return { ok: false, files: [], error: `Export failed: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      release?.();
    }
  }

  /**
   * Speichern: Snapshot im Verlauf, dann die Modelldatei (.soma, eine ZIP, E79). Fragt beim ersten Mal nach dem Ort. Ein
   * Modell, das bisher in einer ZIP steckte (ältere Fassung, geöffnete ZIP), wird einmal mit Rückfrage als .soma daneben
   * gespeichert. Die ZIP bleibt unverändert.
   * `move`: "Rename or move …" asks for a new name or place. The model stays the same (same id, history and chats) and
   * lives in the new file from then on, its previous file goes into the backups (retirePrevious). An external agent
   * naming another file (`target`, E113) does the same.
   */
  async save(move = false, target?: string): Promise<SaveResult> {
    const s = this.need();
    if (s.folder) return { cancelled: false, error: 'This model is a folder: its files are saved in place. Export › Everything as ZIP makes a copy as a file.' };
    const app = getAppState(s.id);
    const before = app.zipPath; // the file until now, for a move
    let zipPath = move ? undefined : app.zipPath;
    // An external agent names the file (E113): no file dialog, but replacing another file still asks the user
    let named = false;
    if (target !== undefined) {
      if (!path.isAbsolute(target)) return { cancelled: false, error: `The target must be a full path to a .soma file: ${target}` };
      const t = modelPath(path.resolve(target));
      if (!fs.existsSync(path.dirname(t))) return { cancelled: false, error: `The folder does not exist: ${path.dirname(t)}` };
      if (!app.zipPath || !samePath(t, app.zipPath)) {
        if (fs.existsSync(t)) {
          const c = await choose(this.getWin(), {
            title: 'Save model', message: `${path.basename(t)} already exists. Replace it?`, detail: `An external agent wants to save this model there.

${t}`, buttons: ['Replace', 'Cancel'],
          });
          if (c !== 0) return { cancelled: true };
        }
        renameProject(s.id, path.basename(t, path.extname(t)));
        named = true;
      }
      zipPath = t;
    }
    if (zipPath && !fs.existsSync(path.dirname(zipPath))) zipPath = undefined; // Zielordner weg (z. B. USB-Stick ab): neu fragen
    const legacy = zipPath && !isModelFile(zipPath) ? zipPath : null;
    if (legacy) zipPath = undefined;
    /** How the file looked when it was checked: building, the snapshot and packing take a while, someone may save meanwhile. */
    let seen: string | null = null;
    let backedUp: string | null = null;
    if (named) { /* checked above */ }
    else if (!zipPath) {
      const pj = readProjectJson(s.id);
      const prev = legacy ?? app.zipPath;
      const name = `${safeFileName(pj?.name ?? 'Model')}${MODEL_EXT}`;
      // Vorschlag: neben der bisherigen Datei, sonst in Dokumente
      const suggest = legacy ? modelPath(legacy) : prev && fs.existsSync(path.dirname(prev)) ? path.join(path.dirname(prev), name) : name;
      const chosen = await choosePath(this.getWin(), 'save', suggest, move ? 'Rename or move model' : 'Save model');
      if (!chosen) return { cancelled: true };
      zipPath = modelPath(chosen);
      // Den Namen mit .soma hat der Dialog nicht gesehen: eine vorhandene Datei nicht ohne Rückfrage ersetzen
      if (zipPath !== chosen && fs.existsSync(zipPath)) {
        const c = await choose(this.getWin(), {
          title: 'Save model', message: `${path.basename(zipPath)} already exists. Replace it?`, detail: zipPath, buttons: ['Replace', 'Cancel'],
        });
        if (c !== 0) return { cancelled: true };
      }
      renameProject(s.id, path.basename(zipPath, path.extname(zipPath))); // der Modellname folgt dem Dateinamen
    } else if (fs.existsSync(zipPath)) {
      // Saved elsewhere since this computer saved or loaded it (network folder, another computer): never replace it unasked.
      // A file that cannot be read right now (a share that drops out, a file still syncing) is not replaced unasked either
      const read = await zipInfoOf(zipPath);
      const other = 'error' in read ? null : read.info;
      const changed = other && (other.id !== s.id || (other.head ?? null) !== (app.savedHead ?? null));
      if ('error' in read || changed) {
        const c = await choose(this.getWin(), {
          title: 'Save model',
          message: 'error' in read
            ? `${path.basename(zipPath)} cannot be read right now, so SOMA cannot check whether it was saved elsewhere. Replace it with your version?`
            : `${path.basename(zipPath)} was saved elsewhere since you opened or saved it here (another computer?). Replace it with your version?`,
          detail: `${zipPath}\n\nReplace: the file there now is kept as a backup. Make a copy: your version becomes a new model with a file of its own, the other one stays as it is.` +
            ('error' in read ? `\nReason: ${read.error}` : other?.savedAt ? `\nThe other version was saved ${new Date(other.savedAt).toLocaleString()}.` : ''),
          buttons: ['Replace', 'Make a copy …', 'Cancel'],
        });
        if (c === 1) {
          // Not "save under another name": that file would be a second one of the same model (same id), and the next
          // look at either of them would compare the two again
          const r = await this.makeCopy();
          return { cancelled: r.cancelled, error: r.error, copied: !!r.opened };
        }
        if (c !== 0) return { cancelled: true };
        try {
          const dir = path.join(backupsDir(), `${s.id}-file-${new Date().toISOString().replace(/[:.]/g, '-')}`);
          fs.mkdirSync(dir, { recursive: true });
          fs.copyFileSync(zipPath, path.join(dir, path.basename(zipPath)));
          backedUp = path.join(dir, path.basename(zipPath));
        } catch (e) { return { cancelled: false, error: `The file there now could not be backed up, nothing was replaced: ${e instanceof Error ? e.message : String(e)}` }; }
      }
      seen = fileStamp(zipPath);
    }
    if (!zipPath) return { cancelled: true }; // set above in every branch, this only tells TypeScript
    const warnings: string[] = [];
    if (backedUp) warnings.push(`The version that was in the file is kept as a backup: ${backedUp}`);
    let release: (() => void) | undefined;
    try {
      // Die Datei soll das aktuelle Ergebnis enthalten: laufenden Build abwarten, veralteten vorher nachholen.
      if (!s.builds.busy && buildIsStale(s.dir)) s.builds.start('before saving');
      await s.builds.whenIdle();
      if (s.builds.status.state === 'error') warnings.push('The last build failed. The file contains the last successful version of output/model.step.');
      // Ab hier kein neuer Build mehr, bis die Datei geschrieben ist: Er schriebe output/ und .soma/ mitten ins Packen
      release = s.builds.hold();

      stampAppVersion(s.id); // mit welcher Version zuletzt gespeichert (E68), steht so auch im Snapshot
      let snapshot: string | null = null;
      if (await s.git.isRepo()) {
        try { snapshot = await s.git.snapshot('Automatic snapshot on save'); }
        catch (e) { warnings.push(`Could not add a snapshot to the history: ${e instanceof Error ? e.message : String(e)}`); }
        // Ähnliche Fassungen (vor allem output/model.step) als Unterschied ablegen, das macht die Datei deutlich kleiner (E75)
        try { await s.git.pack(); }
        catch (e) { warnings.push(`Git could not pack the history, the file is larger than necessary: ${e instanceof Error ? e.message : String(e)}`); }
      } else warnings.push('No Git history: no snapshot was created.');

      const head = await s.git.head();
      const pj = readProjectJson(s.id);
      const info: ZipInfo = { savedAt: new Date().toISOString(), head, id: s.id, name: pj?.name ?? s.id };
      // The analyses go along as a list with their values (their results are too large, zip.ts)
      try { writeResultsIndex(s.dir); } catch (e) { console.warn('[soma] Could not write the list of analyses:', e); }
      if (seen && fileStamp(zipPath) !== seen) {
        return { cancelled: false, error: `${path.basename(zipPath)} was changed by someone else while saving. Nothing was replaced: save again to compare.` };
      }
      const r = await saveProjectZip(s.dir, zipPath, info);
      patchAppState(s.id, { zipPath, savedHead: head, savedAt: Date.now() });
      // Moved: the previous file would stay behind as a second file of the same model
      const previous = (move || named) && before ? await this.retirePrevious(s.id, before, zipPath, app.savedHead ?? null) : undefined;
      this.send('save:state', await this.saveState());
      this.send('versions:changed');
      this.onModel?.();
      return { cancelled: false, zipPath, snapshot, files: r.files, bytes: r.bytes, warnings, ...(previous ? { previous } : {}) };
    } catch (e) {
      return { cancelled: false, error: `Saving failed: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      release?.();
    }
  }

  // ---- Öffnen -----------------------------------------------------------------------------------------------------

  async openZip(): Promise<OpenResult> {
    const picked = await choosePath(this.getWin(), 'open', '');
    if (!picked) return { cancelled: true };
    return this.openZipFile(picked);
  }

  /**
   * Öffnet eine Modelldatei (.soma oder .zip, E21, E79). Existiert der Arbeitsordner schon, entscheidet der Nutzer bei
   * Abweichungen: Arbeitsstand behalten oder die Datei laden. Beim Laden wandert der Arbeitsordner in die Sicherungen,
   * nichts wird gelöscht.
   */
  async openZipFile(zipPath: string, elsewhere = false): Promise<OpenResult> {
    let texts: Record<string, string | null>;
    try { texts = await readZipTexts(zipPath, ['.soma/project.json', ZIP_INFO_PATH]); }
    catch (e) { return { cancelled: false, error: `Cannot read the file (not a .soma or ZIP file?): ${e instanceof Error ? e.message : String(e)}` }; }
    let id: string;
    let info: ZipInfo | null = null;
    try {
      id = (JSON.parse(texts['.soma/project.json'] ?? '') as { id?: string }).id ?? '';
      if (texts[ZIP_INFO_PATH]) info = JSON.parse(texts[ZIP_INFO_PATH]!) as ZipInfo;
    } catch { id = ''; }
    if (!isProjectId(id)) return { cancelled: false, error: 'This is not a SOMA file (.soma/project.json is missing or invalid).' };

    // Open in another SOMA window: nothing here may compare, replace or back up its working folder
    if (openElsewhereShown(id)) return { cancelled: false, error: OPEN_ELSEWHERE };
    const dir = projectDir(id);
    const remember = () => patchAppState(id, { zipPath, savedHead: info?.head ?? null, savedAt: Date.now() });

    // Die Datei ist ein Export eines geöffneten Ordners: den Ordner nie ersetzen, nur ihn öffnen
    if (isFolderProject(id)) {
      const c = await choose(this.getWin(), {
        title: 'Open model', message: 'This file is a copy of a model you opened as a folder.',
        detail: `The folder: ${dir}\nSOMA does not replace a folder of yours with a file. To work on the file separately, open it on another computer or move the folder first.`,
        buttons: ['Open the folder', 'Cancel'],
      });
      if (c !== 0) return { cancelled: true };
      await this.open(id);
      return { cancelled: false, opened: true };
    }

    if (!fs.existsSync(dir)) {
      try { await extractProject(zipPath, id); } catch (e) { return { cancelled: false, error: `Unpacking failed: ${e instanceof Error ? e.message : String(e)}` }; }
      remember();
      await this.open(id);
      return { cancelled: false, opened: true };
    }

    // Arbeitsordner existiert: vergleichen
    const git = new GitRepo(dir);
    const wsHead = (await git.isRepo()) ? await git.head() : null;
    const st = wsHead ? await git.status() : { dirty: false };
    // Identisch: nichts zu entscheiden, Chats und Arbeitsordner bleiben. Ein Export mit Änderungen seit dem Commit ist es nie
    if (info?.head && info.head === wsHead && !st.dirty && !info.dirty) {
      remember();
      await this.open(id);
      return { cancelled: false, opened: true };
    }
    let why: string;
    if (st.dirty) why = 'The working folder has unsaved changes.';
    else if (info?.dirty) why = 'The file has changes that are not in its history.';
    else if (info?.head && wsHead && (await git.isAncestor(info.head, wsHead))) why = 'The working folder is newer than the file.';
    else if (info?.head && wsHead && (await git.isAncestor(wsHead, info.head))) why = 'The file is newer than the working folder.';
    else why = 'The working folder and the file have different versions.';
    const choice = await choose(this.getWin(), {
      title: 'Working folder and file differ',
      message: `${elsewhere ? `${path.basename(zipPath)} was saved elsewhere since you last worked on it here (another computer, or a copy). ` : ''}${why} What do you want to open?`,
      detail: 'Keep current work: the model opens as it is on this computer.\n' +
        'Load file: the version from the file opens. The previous working folder is backed up, nothing is deleted.' +
        (elsewhere ? `\n\n${zipPath}` : ''),
      buttons: ['Keep current work', 'Load file', 'Cancel'],
    });
    if (choice === 0) { patchAppState(id, { zipPath, seenHead: info?.head ?? null }); await this.open(id); return { cancelled: false, opened: true }; }
    if (choice !== 1) return { cancelled: true };
    try {
      if (this.session?.id === id) this.close(); // offene Handles würden das Umbenennen blockieren
      await backupWorkspace(id);
      await extractProject(zipPath, id);
    } catch (e) { return { cancelled: false, error: `Loading the file failed: ${e instanceof Error ? e.message : String(e)}` }; }
    remember();
    // The last conversation of SOMA AI is about the state that was just backed up: a new one fits the loaded file.
    // The earlier ones stay under "Earlier conversations"
    patchAppState(id, { aiFresh: true });
    await this.open(id);
    return { cancelled: false, opened: true };
  }

  /**
   * "Make a copy …": a new model from this one. Asks for its name (a file dialog, "<name> copy.soma" next to the model's
   * file suggested). Without `hash` the copy is the model as it is now, changes not saved yet included; with `hash` it is
   * that version from the history. The original is never changed, neither its file nor its history: a copy is no reason
   * to save it, and when its file was saved elsewhere (save() offers a copy then), saving it is just what must not
   * happen. The copy gets a new id (with the same id SOMA would take it for the same model) and a history of its own
   * that starts with one commit.
   */
  async makeCopy(hash?: string): Promise<OpenResult> {
    const s = this.need();
    if (s.folder) return { cancelled: false, error: 'This model is a folder of yours: copy the folder in the file manager and open the copy with “Open folder”.' };
    if (hash !== undefined && !/^[0-9a-f]{7,40}$/.test(hash)) return { cancelled: false, error: 'Invalid version' };
    if (hash !== undefined && !(await s.git.run(['cat-file', '-e', `${hash}^{commit}`])).ok) return { cancelled: false, error: 'This version is not in the history (any more).' };
    const name = readProjectJson(s.id)?.name ?? 'Model';
    const ofFile = getAppState(s.id).zipPath; // the file of this model, if it has one
    // The name first: packing may wait for a build
    const stem = ofFile && fs.existsSync(path.dirname(ofFile))
      ? path.join(path.dirname(ofFile), path.basename(ofFile, path.extname(ofFile)))
      : path.join(documentsDir(), safeFileName(name));
    let suggest = `${stem} copy${MODEL_EXT}`;
    for (let n = 2; fs.existsSync(suggest); n++) suggest = `${stem} copy ${n}${MODEL_EXT}`;
    const chosen = await choosePath(this.getWin(), 'save', suggest, 'Make a copy: name of the new model');
    if (!chosen) return { cancelled: true };
    const target = modelPath(chosen);
    if (ofFile && samePath(target, ofFile)) return { cancelled: false, error: 'That is the file of this model. Pick another name for the copy.' };
    // The dialog asked about the name it saw; one with .soma added it did not see
    if (target !== chosen && fs.existsSync(target)) {
      const c = await choose(this.getWin(), { title: 'Make a copy', message: `${path.basename(target)} already exists. Replace it?`, detail: target, buttons: ['Replace', 'Cancel'] });
      if (c !== 0) return { cancelled: true };
    }
    const source = path.join(os.tmpdir(), `soma-copy-${randomUUID()}.zip`);
    try {
      if (hash === undefined) {
        // Like Save and Export: the current result, and no build while packing
        if (!s.builds.busy && buildIsStale(s.dir)) s.builds.start('before making a copy');
        await s.builds.whenIdle();
        const release = s.builds.hold();
        try {
          try { writeResultsIndex(s.dir); } catch (e) { console.warn('[soma] Could not write the list of analyses:', e); }
          // Without the history: the copy starts its own
          await saveProjectZip(s.dir, source, { savedAt: new Date().toISOString(), head: null, id: s.id, name }, false);
        } finally { release(); }
      } else {
        // That version's files, straight from Git: the working folder and the history of this model stay untouched
        const a = await s.git.run(['archive', '--format=zip', '-o', source, hash]);
        if (!a.ok) return { cancelled: false, error: `The version could not be read: ${(a.err || a.out).trim().slice(0, 300)}` };
      }
      return await this.openCopy(source, target, name, hash);
    } catch (e) {
      return { cancelled: false, error: `The copy could not be made: ${e instanceof Error ? e.message : String(e)}` };
    } finally {
      fs.rmSync(source, { force: true });
    }
  }

  /** The copy in `source` (a model file) becomes a new model with its file at `target`, open in this window. */
  private async openCopy(source: string, target: string, name: string, hash?: string): Promise<OpenResult> {
    const id = randomUUID();
    const dir = await extractProject(source, id);
    const file = path.join(dir, '.soma', 'project.json');
    let pj: Record<string, unknown>;
    try { pj = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>; } catch {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new Error('.soma/project.json is missing or unreadable in it');
    }
    fs.writeFileSync(file, `${JSON.stringify({ ...pj, id, name: path.basename(target, MODEL_EXT), created: new Date().toISOString() }, null, 2)}\n`);
    // The copy starts its own history: the files as they are now, in one first commit (a new repository, like a new model)
    fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    try { await new GitRepo(dir).init(`Copy of “${name}”${hash ? ` (version ${hash.slice(0, 7)})` : ''}`); } catch (e) {
      console.error('[soma] Could not create the Git history of the copy:', e); // usable without, the project check reports it
    }
    // Only now, with the copy ready, the file at the target is replaced. Never silently: it goes into the backups
    let replaced: string | null = null;
    if (fs.existsSync(target)) {
      try {
        const bdir = path.join(backupsDir(), `copy-replaced-${new Date().toISOString().replace(/[:.]/g, '-')}`);
        fs.mkdirSync(bdir, { recursive: true });
        replaced = path.join(bdir, path.basename(target));
        fs.copyFileSync(target, replaced); // not rename: the file may be on another drive
        fs.rmSync(target);
      } catch (e) {
        await discardWorkspace(id);
        throw new Error(`the file there could not be backed up, nothing was replaced (${e instanceof Error ? e.message : String(e)})`);
      }
    }
    // The copy's file is its first save: until then it counts as unsaved, and it is never discarded as untouched
    patchAppState(id, { zipPath: target }); // also the second copy of the project state (E27)
    const inBackups = replaced ? ` The file that was at ${target} is in the backups: ${replaced}` : '';
    try { await this.open(id); } catch (e) { throw new Error(`${e instanceof Error ? e.message : String(e)}.${inBackups}`); }
    const r = await this.save();
    return { cancelled: false, opened: true, error: r.error ? `${r.error}${inBackups}` : undefined };
  }

  /**
   * After "Rename or move …": the model's previous file goes into the backups, so no second file of the same model (the
   * same id) stays behind, which opening later would take for an older version of it. Only while it still holds what
   * this computer saved or loaded: one saved elsewhere since (another computer) may hold work that is nowhere else, it
   * stays where it is. Copied, not renamed: the backups may be on another drive.
   */
  private async retirePrevious(id: string, prev: string, now: string, savedHead: string | null): Promise<SaveResult['previous']> {
    if (!isModelFile(prev) || samePath(prev, now) || !fs.existsSync(prev)) return undefined;
    const name = path.basename(prev);
    const read = await zipInfoOf(prev);
    const info = 'error' in read ? null : read.info;
    if (!info) return { path: prev, kept: `SOMA cannot tell whether ${name} holds anything that is not in this model, so it stays where it is: ${prev}` };
    if (info.id !== id) return { path: prev, kept: `${name} holds another model now, so it stays where it is: ${prev}` };
    if ((info.head ?? null) !== savedHead) {
      return { path: prev, kept: `${name} was saved elsewhere since you opened or saved it here (another computer?), so it stays where it is: ${prev}` };
    }
    const stamp = fileStamp(prev);
    const dir = path.join(backupsDir(), `${id}-moved-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const backup = path.join(dir, name);
      fs.copyFileSync(prev, backup);
      // Written while it was being copied (a sync, another computer): the backup is not what is in it now
      if (fileStamp(prev) !== stamp) {
        fs.rmSync(dir, { recursive: true, force: true });
        return { path: prev, kept: `${name} changed while SOMA moved it, so it stays where it is: ${prev}` };
      }
      fs.rmSync(prev);
      return { path: prev, backup };
    } catch (e) {
      return { path: prev, kept: `${name} could not be moved to the backups (${e instanceof Error ? e.message : String(e)}), so it stays where it is: ${prev}` };
    }
  }

  // ---- Verlauf ----------------------------------------------------------------------------------------------------

  async gitLog(): Promise<GitLog> {
    const s = this.need();
    // Im Ordner-Modus ist das Repository Sache des Nutzers: anderer Branch oder gar keins ist kein Problem
    const problems = s.folder ? [] : await s.git.problems();
    const hasRepo = await s.git.isRepo();
    // Folder mode: Git is the user's business, but an empty timeline without a word looked like a lost history (issue #17)
    if (s.folder && !hasRepo) problems.push(await s.git.folderHint());
    const commits = hasRepo ? await s.git.log() : [];
    const st = hasRepo ? await s.git.status() : { changed: 0, head: null };
    return { commits, problems, head: st.head, dirtyFiles: st.changed };
  }

  /** Vorschau eines alten Standes: STEP per `git show` holen und im Basismodus umwandeln. Der Arbeitsordner bleibt unberührt. */
  async preview(hash: string): Promise<PreviewResult> {
    const s = this.need();
    const empty = { commit: null, glb: new ArrayBuffer(0), map: { version: 0, parts: [] } as ModelMap };
    if (!/^[0-9a-f]{7,40}$/.test(hash)) return { ...empty, error: 'Invalid version' };
    // One preview at a time: a newer request (another dot, "Now") replaces the one still converting. The job exists from
    // the start, so a cancel right after the request counts too
    this.cancelPreview(s);
    const job = { kill: () => {}, cancelled: false };
    s.previewJob = job;
    const dir = path.join(previewsDir(), s.id, hash);
    // Converted into a folder of its own and renamed when complete: a cancelled conversion never leaves half a preview,
    // and never removes the one a newer request for the same version is writing
    const tmp = `${dir}.tmp-${randomUUID()}`;
    let commit: CommitInfo | null = null;
    try {
      commit = (await s.git.log()).find((c) => c.hash === hash) ?? null;
      // Ältere Vorschauen haben noch keine Geometrie zum Messen: dann neu erzeugen
      if (!previewReady(dir)) {
        if (job.cancelled) throw new Error('cancelled');
        const step = path.join(tmp, 'model.step');
        await s.git.exportFile(hash, 'output/model.step', step);
        if (job.cancelled) throw new Error('cancelled');
        // No time limit: large models take minutes (issue #17), the user sees it loading and can cancel
        const r = await runSoma(['glb', step, '--out', tmp], s.dir, 0, (kill) => { job.kill = kill; });
        if (job.cancelled) throw new Error('cancelled');
        if (!r.ok) throw new Error((r.err || r.out).trim().split('\n').pop() || 'Conversion failed');
        fs.rmSync(step, { force: true });
        fs.rmSync(dir, { recursive: true, force: true }); // an incomplete older preview
        try { fs.renameSync(tmp, dir); } catch (e) { if (!previewReady(dir)) throw e; } // else a parallel request was faster
      }
      const glb = fs.readFileSync(path.join(dir, 'model.glb'));
      const map = JSON.parse(fs.readFileSync(path.join(dir, 'model.map.json'), 'utf8')) as ModelMap;
      return { commit, glb: glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, map };
    } catch (e) {
      if (job.cancelled) return { ...empty, commit, cancelled: true };
      fs.rmSync(dir, { recursive: true, force: true });
      const msg = e instanceof Error ? e.message : String(e);
      return { ...empty, commit, error: /exists on disk, but not in|does not exist|Path .* does not exist|invalid object/i.test(msg)
        ? 'This version contains no output/model.step (not built yet).' : `Preview not possible: ${msg}` };
    } finally {
      if (s.previewJob === job) s.previewJob = undefined;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  /** Stops the conversion of an older version that is still running (the user cancelled or chose another version). */
  cancelPreview(s = this.session): void {
    const job = s?.previewJob;
    if (!s || !job) return;
    job.cancelled = true;
    job.kill();
    s.previewJob = undefined;
  }

  /**
   * Exakte Messung (E9). Der Renderer nennt nur die Quelle (aktueller Stand oder Vorschau), den Ordner bestimmt der
   * Hauptprozess. Die Anfrage wird auf die erwartete Form gebracht, bevor sie an den Python-Dienst geht.
   */
  async measure(source: unknown, req: unknown): Promise<MeasureResponse> {
    const s = this.need();
    const folder = this.measureFolder(s, source);
    if (!folder) return { ok: false, error: 'Unknown source for the measurement.' };
    const r = req as { build?: unknown; a?: unknown; b?: unknown } | null;
    const ent = (v: unknown): MeasureEntity | null => {
      const e = v as { part?: unknown; kind?: unknown; id?: unknown; point?: unknown; check?: unknown } | null;
      if (!e || typeof e.part !== 'string' || (e.kind !== 'face' && e.kind !== 'edge' && e.kind !== 'vertex') || !Number.isInteger(e.id)) return null;
      const pt = Array.isArray(e.point) && e.point.length === 3 && e.point.every((x) => Number.isFinite(x)) ? (e.point as number[]) : null;
      return { part: e.part, kind: e.kind, id: e.id as number, point: pt, check: Number.isFinite(e.check) ? (e.check as number) : undefined };
    };
    const a = ent(r?.a), b = r?.b == null ? undefined : ent(r.b);
    if (!a || b === null || typeof r?.build !== 'string') return { ok: false, error: 'Invalid measurement request.' };
    const clean: MeasureRequest = { build: r.build, a, ...(b ? { b } : {}) };
    return s.measure.request(folder, clean);
  }

  /** Ordner des gemessenen Stands, den bestimmt der Hauptprozess. Unbekannte Quelle: null. */
  private measureFolder(s: Session, source: unknown): string | null {
    const src = source as { preview?: unknown; file?: unknown; key?: unknown } | null;
    if (source === 'live') return path.join(s.dir, '.soma');
    if (typeof src?.preview === 'string' && /^[0-9a-f]{7,40}$/.test(src.preview)) return path.join(previewsDir(), s.id, src.preview);
    // STEP-Datei aus dem Projekt: nur innerhalb, und nur ein Stand, der schon im Cache liegt (der Renderer nennt ihn mit key)
    if (typeof src?.file === 'string' && STEP_FILE.test(src.file) && typeof src.key === 'string' && /^[0-9a-f]{40}$/.test(src.key)) {
      try { resolveInside(s.dir, src.file); } catch { return null; }
      const dir = path.join(this.stepCache(s), src.key);
      return fs.existsSync(dir) ? dir : null;
    }
    return null;
  }

  private stepCache(s: Session): string { return path.join(previewsDir(), s.id, 'files'); }

  /**
   * STEP- oder Netzdatei aus dem Projekt für den Viewer (Klick im Dateibaum). Umgewandelt wird im Basismodus wie bei der Vorschau alter
   * Stände, über den vorgewärmten Python-Prozess (runSoma). Gleichzeitige Aufrufe für dieselbe Datei teilen sich die Arbeit.
   */
  viewFile(rel: unknown): Promise<FileViewResult> {
    const s = this.need();
    const fail = (error: string): FileViewResult => ({ rel: typeof rel === 'string' ? rel : '', key: '', glb: new ArrayBuffer(0), map: { version: 0, parts: [] }, error });
    if (typeof rel !== 'string' || !rel || rel.length > 1000) return Promise.resolve(fail('Invalid file.'));
    if (!VIEW_FILE.test(rel)) return Promise.resolve(fail('Only STEP files (.step, .stp), FreeCAD files (.FCStd) and mesh files (.stl, .3mf, .amf, .obj) can be shown in the viewer.'));
    let abs: string;
    try { abs = resolveInside(s.dir, rel); } catch { return Promise.resolve(fail('The file is outside the project.')); }
    const running = s.stepJobs.get(abs);
    if (running) return running;
    const job = (async (): Promise<FileViewResult> => {
      const r = await stepPreview(abs, this.stepCache(s), s.dir, s.stepStamps);
      if ('error' in r) return fail(r.error);
      try {
        const glb = await fs.promises.readFile(path.join(r.dir, 'model.glb'));
        const map = JSON.parse(await fs.promises.readFile(path.join(r.dir, 'model.map.json'), 'utf8')) as ModelMap;
        return { rel, key: r.key, glb: glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, map };
      } catch (e) { return fail(`The file could not be shown: ${e instanceof Error ? e.message : String(e)}`); }
    })().finally(() => s.stepJobs.delete(abs));
    s.stepJobs.set(abs, job);
    return job;
  }

  /** Messdienst vorab starten, sobald der Nutzer den Messmodus einschaltet. */
  async measureStart(): Promise<MeasurePrepared> {
    return this.need().measure.warm();
  }

  /** Den angezeigten Stand vorab in den Messdienst laden. */
  async measurePrepare(source: unknown, build: unknown): Promise<MeasurePrepared> {
    const s = this.need();
    const folder = this.measureFolder(s, source);
    if (!folder || typeof build !== 'string') return { ok: false, error: 'Invalid measurement request.' };
    return s.measure.prepare(folder, build);
  }

  async restore(hash: string): Promise<RestoreResult> {
    const s = this.need();
    if (s.folder) return { cancelled: false, error: 'SOMA does not restore versions in a folder you opened. Use Git or your agent for that.' };
    const commit = (await s.git.log()).find((c) => c.hash === hash);
    if (!commit) return { cancelled: false, error: 'This version no longer exists in the history.' };
    const c = await choose(this.getWin(), {
      title: 'Restore version',
      message: `Restore “${commit.subject}” (${commit.short})?`,
      detail: 'The files of this version are copied into the working folder and added to the history as a new version. ' +
        'Unsaved changes are first kept as a version of their own. The history stays complete.',
      buttons: ['Restore', 'Cancel'],
    });
    if (c !== 0) return { cancelled: true };
    try {
      const r = await s.git.restore(hash);
      // Ein alter Stand kann andere Zusatzpakete brauchen (E67)
      if (!this.installPackages(s, true)) s.builds.start('version restored');
      this.send('versions:changed');
      this.send('save:state', await this.saveState());
      return { cancelled: false, ...r };
    } catch (e) {
      return { cancelled: false, error: `Restoring failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  // ---- Animationen, Ergebnisse, Bilder und Videos (E58) ------------------------------------------------------------

  animList(): AnimList {
    const s = this.need();
    return readAnimList(s.dir, s.anims.busy);
  }

  /** Animationen bauen: eine Datei (animations/x.py) oder alle. */
  animBuild(file: unknown): Promise<AnimBuildResult> {
    const s = this.need();
    const f = file == null ? null : String(file).replace(/\\/g, '/');
    if (f !== null && !affectsAnimation(f)) return Promise.resolve({ ...readAnimList(s.dir), ok: false, error: 'Not an animation file (animations/*.py).' });
    return s.anims.request(f);
  }

  /** Watcher: Eine Animationsdatei hat sich geändert. Mit Auto-Build gleich neu bauen (entprellt), sonst nur melden. */
  private animFileChanged(rel: string): void {
    const s = this.session;
    if (!s) return;
    clearTimeout(s.animTimer);
    s.animTimer = setTimeout(() => {
      if (this.session !== s) return;
      if (s.builds.autoBuild && fs.existsSync(path.join(s.dir, rel))) void s.anims.request(rel);
      else this.send('anim:changed');
    }, 700);
  }

  drawingList(): DrawingList {
    const s = this.need();
    return readDrawingList(s.dir, s.drawings.busy);
  }

  /**
   * Zeichnungen exportieren (E97): `set` alle Blätter als eine PDF (output/drawings.pdf von soma), `pdf`/`dxf`/`both` je
   * Blatt eine Datei in einen gewählten Ordner, mit `sheet` nur dieses Blatt in eine gewählte Datei. Kopiert werden die
   * Dateien, die soma gebaut hat. Vorhandene Dateien ersetzt die App nur nach Rückfrage (beim Einzelexport fragt der Dialog).
   */
  async drawingExport(what: unknown, sheet: unknown): Promise<ExportResult> {
    const s = this.need();
    const kind = String(what);
    if (!['set', 'pdf', 'dxf', 'both'].includes(kind)) return { ok: false, files: [], error: `Unknown export: ${kind}` };
    const list = readDrawingList(s.dir, s.drawings.busy);
    if (list.building) return { ok: false, files: [], error: 'The drawings are being built. Export when the build is done.' };
    const one = sheet == null ? null : list.drawings.find((d) => d.id === String(sheet)) ?? null;
    if (sheet != null && !one) return { ok: false, files: [], error: 'This sheet does not exist any more. Rebuild the drawings.' };
    const sheets = one ? [one] : list.drawings;
    if (!sheets.length) return { ok: false, files: [], error: 'There are no drawings to export.' };
    const abs = (rel: string) => resolveInside(s.dir, rel);
    const warnings: string[] = [];
    const stale = sheets.filter((d) => d.stale).map((d) => d.name);
    if (stale.length) warnings.push(`Older than the code: ${stale.join(', ')}. Rebuild to export the current state.`);
    const last = getAppState(s.id).exportDir;
    const startDir = last && fs.existsSync(last) ? last : documentsDir();
    // Eine Datei: ein Blatt als PDF oder DXF, oder alle Blätter in einer PDF
    if (kind === 'set' || (one && kind !== 'both')) {
      let src: string, name: string;
      const ext = kind === 'dxf' ? 'dxf' : 'pdf';
      if (kind === 'set') {
        src = abs('output/drawings.pdf');
        // Die Sammel-PDF schreibt soma nur ohne Fehler, und nur ein Lauf über alle Blätter macht sie so neu wie jedes Blatt
        if (list.errors.length) return { ok: false, files: [], error: 'A drawing has errors, so output/drawings.pdf is not up to date. Fix them or export each sheet as PDF.' };
        const setTime = fs.existsSync(src) ? fs.statSync(src).mtimeMs : 0;
        if (!setTime || list.drawings.some((d) => d.built > setTime + 2000)) return { ok: false, files: [], error: 'output/drawings.pdf is older than some sheets. Use “Rebuild all” first.' };
        name = `${safeFileName(readProjectJson(s.id)?.name ?? 'Model')} drawings.pdf`;
      } else {
        const rel = ext === 'pdf' ? one!.pdf : one!.dxf;
        if (!rel) return { ok: false, files: [], error: `“${one!.name}” has no ${ext.toUpperCase()}.` };
        src = abs(rel);
        name = `${safeFileName(one!.name)}.${ext}`;
      }
      if (!fs.existsSync(src)) return { ok: false, files: [], error: `${path.basename(src)} is missing. Rebuild the drawings.` };
      const target = await chooseExportTarget(this.getWin(), { kind: 'file', title: kind === 'set' ? 'Export all sheets as one PDF' : `Export “${one!.name}”`,
        defaultPath: path.join(startDir, name), ext, label: ext.toUpperCase() });
      if (!target) return { ok: false, files: [], cancelled: true };
      const dest = path.extname(target) ? target : `${target}.${ext}`;
      try { fs.copyFileSync(src, dest); } catch (e) { return { ok: false, files: [], error: `Export failed: ${e instanceof Error ? e.message : String(e)}` }; }
      patchAppState(s.id, { exportDir: path.dirname(dest) });
      return { ok: true, files: [dest], target: dest, warnings };
    }
    // Ordner: je Blatt PDF, DXF oder beides
    const target = await chooseExportTarget(this.getWin(), { kind: 'dir', title: 'Choose a folder for the drawings', defaultPath: startDir });
    if (!target) return { ok: false, files: [], cancelled: true };
    const plan: [string, string][] = [];
    const missing: string[] = [];
    for (const d of sheets) {
      for (const [ext, rel] of [['pdf', d.pdf], ['dxf', d.dxf]] as const) {
        if (kind !== 'both' && kind !== ext) continue;
        const src = rel ? abs(rel) : null;
        if (!src || !fs.existsSync(src)) { missing.push(`${d.name} (${ext.toUpperCase()})`); continue; }
        plan.push([src, path.join(target, `${safeFileName(d.name)}.${ext}`)]);
      }
    }
    if (missing.length) warnings.push(`Missing: ${missing.join(', ')}.`);
    if (!plan.length) return { ok: false, files: [], error: 'There is no file to export. Rebuild the drawings.', warnings };
    const exists = plan.filter(([, d]) => fs.existsSync(d)).map(([, d]) => path.basename(d));
    if (exists.length) {
      const c = await choose(this.getWin(), {
        title: 'Export', message: exists.length === 1 ? 'This file already exists in the folder:' : `These ${exists.length} files already exist in the folder:`,
        detail: `${exists.slice(0, 10).join('\n')}${exists.length > 10 ? `\n… and ${exists.length - 10} more` : ''}`, buttons: ['Replace', 'Cancel'],
      });
      if (c !== 0) return { ok: false, files: [], cancelled: true };
    }
    try {
      fs.mkdirSync(target, { recursive: true });
      for (const [src, dest] of plan) fs.copyFileSync(src, dest);
    } catch (e) { return { ok: false, files: [], error: `Export failed: ${e instanceof Error ? e.message : String(e)}` }; }
    patchAppState(s.id, { exportDir: target });
    return { ok: true, files: plan.map(([, d]) => d), target, warnings };
  }

  /** Zeichnungen bauen: eine Datei (drawings/x.py) oder alle. */
  drawingBuild(file: unknown): Promise<DrawingBuildResult> {
    const s = this.need();
    const f = file == null ? null : String(file).replace(/\\/g, '/');
    if (f !== null && !isDrawingFile(f)) return Promise.resolve({ ...readDrawingList(s.dir), ok: false, error: 'Not a drawing file (drawings/*.py).' });
    return s.drawings.request(f);
  }

  results(): ResultEntry[] { return listResults(this.need().dir); }

  rerunResult(id: unknown): Promise<{ ok: boolean; error?: string }> {
    const s = this.need();
    return rerunResult(s.dir, String(id ?? ''));
  }

  /** Bild oder Video rendern. Vorher den laufenden Build abwarten, damit das aktuelle Modell zu sehen ist. */
  private async render(req: RenderRequest, byAgent: boolean): Promise<RenderResult> {
    const s = this.need();
    await s.builds.whenIdle();
    const warnings: string[] = [];
    if (s.builds.status.state === 'error') warnings.push('The last build failed. The last successful version is shown.');
    else if (s.builds.status.stale) warnings.push('The code is newer than the last build (auto build is off). The last build is shown.');
    const r = await this.renders.run(s.dir, req, (f) => this.send('render:progress', f));
    const res = { ...r, warnings: [...warnings, ...r.warnings] };
    this.send('render:notice', { ...res, kind: req.kind, byAgent });
    if (r.ok) this.send('fs:changed');
    return res;
  }

  /** Auftrag von `soma render` aus einem Terminal der App (über bridge.ts). */
  async renderForAgent(body: unknown): Promise<{ status: number; body: unknown }> {
    const s = this.session;
    if (!s) return { status: 409, body: { ok: false, error: 'No model is open in the app.' } };
    const project = String((body as { project?: unknown } | null)?.project ?? '');
    if (!project || !samePath(project, s.dir)) {
      return { status: 409, body: { ok: false, error: 'This folder is not the model that is open in the app. soma render only works in the open model.' } };
    }
    const req = checkRequest(s.dir, body);
    if (typeof req === 'string') return { status: 400, body: { ok: false, error: req } };
    const r = await this.render(req, true);
    return { status: r.ok ? 200 : 500, body: r };
  }

  /** Knopf „Video erzeugen“: Animation (falls veraltet) neu bauen, dann rendern nach renders/<id>.mp4. */
  async renderVideo(animId: unknown): Promise<RenderResult> {
    const s = this.need();
    let entry = readAnimList(s.dir).animations.find((a) => a.id === animId);
    if (!entry) return { ok: false, files: [], warnings: [], error: 'This animation does not exist (any more).' };
    if (entry.stale) {
      const file = entry.file;
      const b = await s.anims.request(file);
      entry = b.animations.find((a) => a.id === animId);
      if (!entry) return { ok: false, files: [], warnings: [], error: b.errors.find((e) => e.file === file)?.message ?? b.error ?? 'The animation could not be rebuilt.' };
    }
    return this.render({ kind: 'video', size: [1280, 720], view: null, dir: null, hide: [], only: [], fit: [], zoom: 1, at: 0, grid: [3, 3], fps: 30, anim: entry.glb, result: null, out: `renders/${entry.id}.mp4` }, false);
  }

  // ---- Beenden ----------------------------------------------------------------------------------------------------

  /**
   * Darf das Fenster schließen? Bei ungespeicherten Änderungen fragt die App. Der Arbeitsstand bleibt in jedem Fall erhalten,
   * Eingaben im Editor (`editor.dirty`) aber nur, wenn sie gespeichert werden. „Nicht speichern“ legt sie als Sicherung ab.
   */
  // ---- Parameter (param() im Code, Werte des Nutzers in parameters.json) -------------------------------------------

  paramState(): ParamState {
    const s = this.need();
    const u = readUserParams(s.dir);
    return { params: s.builds.params, values: u.values, ...(u.error ? { error: u.error } : {}), ...(s.builds.paramsStale ? { stale: true } : {}) };
  }

  /**
   * Werte des Nutzers setzen (null: zurück auf den Wert aus dem Code) und gleich bauen, wie Strg+S im Editor (E39), auch
   * ohne Auto-Build: Der Nutzer hat ausdrücklich etwas geändert und will das Ergebnis sehen. Erst alles prüfen, dann schreiben.
   */
  setParams(values: unknown): ParamResult {
    const s = this.need();
    const fail = (message: string): ParamResult => ({ ok: false, message, ...this.paramState() });
    if (typeof values !== 'object' || values === null || Array.isArray(values)) return fail('No values given.');
    const defs = new Map((s.builds.params ?? []).map((p) => [p.name, p]));
    const changes: Record<string, ParamValue | null> = {};
    for (const [name, v] of Object.entries(values as Record<string, unknown>)) {
      if (v === null) { changes[name] = null; continue; }
      if (!isParamValue(v)) return fail(`The value for ${name} cannot be stored.`);
      const why = checkParamValue(defs.get(name), v);
      if (why) return fail(why);
      changes[name] = v;
    }
    if (!Object.keys(changes).length) return { ok: true, ...this.paramState() };
    const err = writeUserParams(s.dir, changes);
    if (err) return fail(err);
    s.builds.start('parameter changed');
    return { ok: true, ...this.paramState() };
  }

  /** Alle Werte des Nutzers entfernen. */
  resetAllParams(): ParamResult {
    const s = this.need();
    const u = readUserParams(s.dir);
    if (u.error) return { ok: false, message: `${u.error} Nothing was changed.`, ...this.paramState() };
    return this.setParams(Object.fromEntries(Object.keys(u.values).map((k) => [k, null])));
  }

  // ---- Skills (E17) -----------------------------------------------------------------------------------------------

  skills(): SkillInfo[] {
    const s = this.need();
    return listSkills(s.dir, skillDirs(), readSkillModes(s.id), readProjectJson(s.id)?.skill_settings ?? null, getSkillDefaults());
  }

  /** Stufe für neue Modelle festlegen (E46, E55). Gilt für die App, das offene Modell bleibt, wie es ist. */
  setSkillDefault(skill: unknown, mode: unknown): SkillResult {
    this.need();
    const list = () => this.skills();
    const b = isSkillId(skill) ? librarySkill(skillDirs(), skill) : undefined;
    if (!b) return { ok: false, error: 'Neither the app nor your own skills include this skill. New models cannot get it.', skills: list() };
    if (!isSkillMode(mode)) return { ok: false, error: `Unknown level “${String(mode)}”.`, skills: list() };
    try {
      setSkillDefault(b.id, mode, b.defaultMode);
      return { ok: true, skills: list() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), skills: list() };
    }
  }

  /** Gültige, vom Standard abweichende Werte eines Skills laut project.json. */
  private skillValues(id: string, skill: string): SkillValues {
    const b = librarySkill(skillDirs(), skill);
    return b ? cleanValues(b.vars, readProjectJson(id)?.skill_settings?.[skill]) : {};
  }

  /**
   * Stufe eines Skills setzen (E55): Aus entfernt die Kopie in .soma/skills/, Bei Bedarf und Immer schreiben sie (mit oder
   * ohne Hinweis für den Agenten). Abweichendes kommt vorher in die Sicherung. Danach project.json und den Abschnitt in
   * AGENTS.md nachziehen. Erst die Prüfung, dann die Änderungen.
   */
  setSkill(skill: unknown, mode: unknown): SkillResult {
    const s = this.need();
    const modes = readSkillModes(s.id);
    const list = () => this.skills();
    if (!isSkillId(skill)) return { ok: false, error: 'Unknown skill.', skills: list() };
    if (!isSkillMode(mode)) return { ok: false, error: `Unknown level “${String(mode)}”.`, skills: list() };
    if (!modes) return { ok: false, error: '.soma/project.json is missing or unreadable. Without it no skill can be switched.', skills: list() };
    try {
      const values = this.skillValues(s.id, skill);
      const was = modeOf(modes, skill);
      // Von einer eingeschalteten Stufe aus ist die bisherige Kopie der App unverändert ersetzbar, von Aus aus nicht (Reste)
      const backup = mode === 'off'
        ? removeSkill(s.dir, skillDirs(), skill, skillBackupsDir(s.id), values)
        : copySkill(s.dir, skillDirs(), skill, skillBackupsDir(s.id), values, mode, was === 'off' ? undefined : values);
      if (skill === HELP_SKILL && mode !== 'off') syncHelpImages(s.dir, helpDir());
      const next = withMode(modes, skill, mode);
      updateProjectSkills(s.id, { modes: next, copies: { [skill]: mode === 'off' ? null : copyStamps(s.dir, [skill])[skill] ?? null } });
      const warning = writeAgentsList(s.dir, agentsEntries(s.dir, skillDirs(), next));
      return { ok: true, backup, ...(warning ? { warning } : {}), skills: list() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), skills: list() };
    }
  }

  /**
   * Einstellungen eines Skills ändern (null: zurück zum Standard). Erst alles prüfen, dann speichern. Ist der Skill nicht
   * aus, wird seine Kopie mit den neuen Werten geschrieben (von Hand Geändertes vorher in die Sicherung).
   */
  configureSkill(skill: unknown, values: unknown): SkillResult {
    const s = this.need();
    const list = () => this.skills();
    const b = isSkillId(skill) ? librarySkill(skillDirs(), skill) : undefined;
    if (!isSkillId(skill) || !b) return { ok: false, error: 'Neither the app nor your own skills include this skill, it cannot be configured.', skills: list() };
    const pj = readProjectJson(s.id);
    if (!pj) return { ok: false, error: '.soma/project.json is missing or unreadable. Without it nothing can be configured.', skills: list() };
    if (!values || typeof values !== 'object') return { ok: false, error: 'No values.', skills: list() };
    const prev = this.skillValues(s.id, skill);
    const next: SkillValues = { ...prev };
    for (const [name, raw] of Object.entries(values as Record<string, unknown>)) {
      const v = b.vars.find((x) => x.name === name);
      if (!v) return { ok: false, error: `The skill has no setting “${name}”.`, skills: list() };
      if (raw === null) { delete next[name]; continue; }
      const r = checkValue(v, raw);
      if ('error' in r) return { ok: false, error: r.error, skills: list() };
      if (r.value === v.default) delete next[name]; else next[name] = r.value;
    }
    try {
      updateProjectSkills(s.id, { skill_settings: { ...(pj.skill_settings ?? {}), [skill]: next } });
      const modes = readSkillModes(s.id);
      const mode = modes ? modeOf(modes, skill) : 'off';
      const backup = mode !== 'off' ? copySkill(s.dir, skillDirs(), skill, skillBackupsDir(s.id), next, mode, prev) : null;
      if (mode !== 'off') updateProjectSkills(s.id, { copies: { [skill]: copyStamps(s.dir, [skill])[skill] ?? null } });
      return { ok: true, backup, skills: list() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), skills: list() };
    }
  }

  /**
   * A copy that was changed in the model (so opening left it alone) takes over the version of the library, on request in
   * the panel. The changed copy goes into the backup.
   */
  takeOverSkill(skill: unknown): SkillResult {
    const s = this.need();
    const list = () => this.skills();
    const modes = readSkillModes(s.id);
    if (!isSkillId(skill) || !librarySkill(skillDirs(), skill)) return { ok: false, error: 'Neither the app nor your own skills include this skill.', skills: list() };
    if (!modes) return { ok: false, error: '.soma/project.json is missing or unreadable. Without it no skill can be updated.', skills: list() };
    const mode = modeOf(modes, skill);
    if (mode === 'off') return { ok: false, error: 'The skill is off in this model.', skills: list() };
    try {
      const backup = copySkill(s.dir, skillDirs(), skill, skillBackupsDir(s.id), this.skillValues(s.id, skill), mode);
      updateProjectSkills(s.id, { copies: { [skill]: copyStamps(s.dir, [skill])[skill] ?? null } });
      const warning = writeAgentsList(s.dir, agentsEntries(s.dir, skillDirs(), modes));
      return { ok: true, backup, ...(warning ? { warning } : {}), skills: list() };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), skills: list() };
    }
  }

  async confirmClose(editor: { dirty: string[]; save(): Promise<boolean>; discard(): Promise<void> }): Promise<boolean> {
    if (!this.session || process.env.SOMA_TEST === '1') return true;
    // Ein unverändertes neues Modell hat nichts zu speichern, es verschwindet beim Beenden (leave, E69)
    if (!editor.dirty.length && (await isUntouched(this.session.id))) return true;
    const st = await this.saveState();
    if (!st.unsaved && !editor.dirty.length) return true;
    const inEditor = editor.dirty.length ? `Not yet saved in the editor: ${editor.dirty.join(', ')}. ` : '';
    const c = await choose(this.getWin(), {
      title: 'Quit SOMA',
      message: 'The model has unsaved changes.',
      detail: `${inEditor}Your current work stays on this computer, the start page shows it among the recent models. The model file is only updated when you save.`,
      buttons: ['Save', 'Don’t save', 'Cancel'],
    });
    if (c === 2) return false;
    if (c === 0) {
      if (!(await editor.save())) return false;
      const r = await this.save(false);
      if (r.cancelled || r.error) return false;
    } else await editor.discard();
    return true;
  }

  /** The working folder of a model from the start page (a folder of the user's in folder mode) in the file manager. */
  async revealEntry(id: string): Promise<{ ok: boolean; error?: string }> {
    if (!isProjectId(id)) return { ok: false, error: 'This model no longer exists on this computer.' };
    const dir = projectDir(id);
    if (!fs.existsSync(dir)) return { ok: false, error: isFolderProject(id) ? `The folder is missing: ${dir}` : 'This model no longer exists on this computer.' };
    const err = await shell.openPath(dir);
    return err ? { ok: false, error: err } : { ok: true };
  }

  /**
   * Modell von der Startseite entfernen (E69): Der Arbeitsordner kommt in den Papierkorb (dort lässt er sich wiederherstellen),
   * die Daten der App dazu werden gelöscht, Sicherungen bleiben. Die Rückfrage sagt, was dabei verloren geht: nichts, wenn
   * der Stand in der Modelldatei steckt, sonst die Änderungen seit dem Speichern bzw. das ganze Modell. Ein unverändertes neues
   * Modell geht ohne Rückfrage. Das gerade geöffnete Modell nicht (erst ein anderes öffnen).
   */
  async remove(id: string): Promise<RemoveResult> {
    // Ein fehlender Ordner (Ordner-Modus) lässt sich trotzdem aus der Liste nehmen
    if (!isProjectId(id) || (!fs.existsSync(projectDir(id)) && !isFolderProject(id))) return { removed: false, error: 'This model no longer exists on this computer.' };
    if (this.session?.id === id) return { removed: false, error: 'The open model cannot be removed. Open another one first.' };
    const dir = projectDir(id);
    // Ein geöffneter Ordner gehört dem Nutzer: nur aus der Liste nehmen, der Ordner bleibt
    if (isFolderProject(id)) {
      const c = await choose(this.getWin(), {
        title: 'Remove model', message: `Remove “${readProjectJson(id)?.name ?? path.basename(dir)}” from the list?`,
        detail: `The folder stays as it is: ${dir}\n“Open folder” brings it back.`, buttons: ['Remove', 'Cancel'],
      });
      if (c !== 0) return { removed: false, cancelled: true };
      forgetProject(id);
      return { removed: true };
    }
    if (!(await isUntouched(id))) {
      const name = readProjectJson(id)?.name ?? id.slice(0, 8);
      const app = getAppState(id);
      const git = new GitRepo(dir);
      const st = (await git.isRepo()) ? await git.status() : null;
      const zip = app.zipPath && fs.existsSync(app.zipPath) ? app.zipPath : null;
      const inZip = !!zip && !!st && !st.dirty && st.head === (app.savedHead ?? null);
      const where = 'The working folder on this computer goes to the Recycle Bin, where it can be restored.';
      const c = await choose(this.getWin(), {
        title: 'Remove model',
        message: inZip ? `Remove “${name}” from this computer?` : zip ? `“${name}” has changes that are not in the saved file.` : `“${name}” was never saved.`,
        detail: inZip ? `${where} The model file stays (${zip}), opening it brings the model back.`
          : zip ? `${where} The model file (${zip}) stays, but it lacks the changes since the last save.`
            : `${where} If it is deleted there, the model is lost.`,
        buttons: ['Remove', 'Cancel'],
      });
      if (c !== 0) return { removed: false, cancelled: true };
    }
    // Ein eben verlassenes Modell hält seine beendete Shell unter Windows noch einige Sekunden fest: mehrere Versuche
    for (let attempt = 0; ; attempt++) {
      try { await trashItem(dir); break; } catch (e) {
        if (attempt >= 20) return { removed: false, error: `Could not move the working folder to the Recycle Bin (still in use?), nothing was removed: ${e instanceof Error ? e.message : String(e)}` };
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    forgetProject(id);
    return { removed: true };
  }
}
