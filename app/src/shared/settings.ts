// Einstellungen der App (E81), gemeinsam für Hauptprozess und Renderer: Werte, Vorgaben und Prüfung.
// Gespeichert in `<App-Daten>/settings.json`. Was dort fehlt oder nicht passt, gilt mit der Vorgabe und wird gemeldet.
import { isDisplayUnits, type DisplayUnits } from './units';

/** Mausbelegung des Viewers nach dem Vorbild bekannter CAD-Programme. `soma`: wie bisher (links drehen, rechts verschieben). */
export type NavPreset = 'soma' | 'solidworks' | 'fusion' | 'onshape' | 'creo' | 'rhino';
export type NavAction = 'rotate' | 'pan' | 'zoom';
export type NavButton = 'left' | 'middle' | 'right';
/** Gehaltene Taste beim Ziehen. Strg und auf dem Mac Cmd zählen gleich. */
export type NavMod = '' | 'shift' | 'ctrl';
export interface NavBinding { button: NavButton; mod: NavMod; action: NavAction }
export type Projection = 'perspective' | 'orthographic';

export interface ViewerPrefs {
  navigation: NavPreset;
  /** Mausrad und Zoomen durch Ziehen andersherum. */
  invertZoom: boolean;
  projection: Projection;
  /** Darstellung, wenn ein Modell geöffnet wird (Menü „Display“). */
  edges: boolean;
  wireframe: boolean;
  transparent: boolean;
  /** Ursprung und Hauptachsen X, Y, Z. */
  axes: boolean;
  /** Nachkommastellen der Messwerte in der Oberfläche. Der Text für den Agenten hat immer drei. */
  decimals: number;
  /** Lengths in the viewer (measuring, selection, section) in mm or inches (E111). The model stays in mm. */
  units: DisplayUnits;
}
/** Startseite (E94): Karte „New to SOMA?“ mit dem Tutorial. „Got it“ blendet sie aus. `updateCheck`: auf GitHub nach einer neuen Version fragen. */
export interface StartPrefs { tutorialCard: boolean; updateCheck: boolean }
/** Building (issue #13): `timeLimit` in minutes after which a build is stopped, 0 means no limit (the user can still stop it). */
export interface BuildPrefs { timeLimit: number }
/**
 * SOMA AI: `askWeb` false opens websites and parts libraries without the question per site (wish of the user,
 * 2026-11-27: the question gets in the way). Copying outside the model, curl, wget and installing software still ask.
 */
export interface AiPrefs { askWeb: boolean }
/** External agents (E113): agents outside SOMA reach it through `soma mcp`. On by default (wish of the user, 2026-11-28). */
export interface ExternalPrefs { allow: boolean }
/** Known command line agents. The app installs nothing, it only detects them (E4). Others run in a plain terminal. */
export const KNOWN_AGENTS = [
  { id: 'claude', label: 'Claude Code', command: 'claude' },
  { id: 'opencode', label: 'OpenCode', command: 'opencode' },
  { id: 'codex', label: 'Codex', command: 'codex' },
  { id: 'gemini', label: 'Gemini CLI', command: 'gemini' },
] as const;
export type AgentId = (typeof KNOWN_AGENTS)[number]['id'];
/**
 * A tab of the agent area that opens with every model (issue #18): SOMA AI, an empty terminal, a known agent, or a command
 * of the user, typed into a terminal in the model folder. Only in the settings of this computer, never in a model: a model
 * file from someone else must not start commands.
 */
export type OpenTab = { kind: 'ai' } | { kind: 'terminal' } | { kind: 'agent'; agent: AgentId } | { kind: 'command'; command: string; title: string };
/** `tabs`: 1 to MAX_OPEN_TABS, in their order. `front`: the tab in front (the settings page always writes 0, the first). */
export interface OpenPrefs { tabs: OpenTab[]; front: number }
export const MAX_OPEN_TABS = 3;
export const OPEN_LIMITS = { command: 500, title: 40 };
export interface AppSettings { viewer: ViewerPrefs; start: StartPrefs; build: BuildPrefs; open: OpenPrefs; ai: AiPrefs; external: ExternalPrefs }
/** Änderung aus dem Renderer: nur die Werte, die sich ändern sollen. */
export interface SettingsPatch { viewer?: Partial<ViewerPrefs>; start?: Partial<StartPrefs>; build?: Partial<BuildPrefs>; open?: Partial<OpenPrefs>; ai?: Partial<AiPrefs>; external?: Partial<ExternalPrefs> }
/** `problem`: settings.json war nicht lesbar oder enthielt Unbekanntes, es gelten (teils) die Vorgaben. */
export interface SettingsState { settings: AppSettings; problem?: string }
export interface SettingsResult extends SettingsState { ok: boolean; error?: string; backup?: string | null }

export const DECIMALS = { min: 0, max: 4 };
/** Choices for the build time limit in minutes, 0: no limit. Large models with many fillets or booleans can take a while. */
export const BUILD_TIME_LIMITS = [5, 10, 20, 30, 60, 120, 0];
export const DEFAULT_SETTINGS: AppSettings = {
  viewer: { navigation: 'soma', invertZoom: false, projection: 'perspective', edges: true, wireframe: false, transparent: false, axes: false, decimals: 2, units: 'mm' },
  start: { tutorialCard: true, updateCheck: true },
  build: { timeLimit: 10 },
  open: { tabs: [{ kind: 'ai' }], front: 0 },
  ai: { askWeb: true },
  external: { allow: true },
};
/**
 * The tabs in test mode without an `open` section in settings.json: as before this setting, SOMA AI and a terminal with
 * the terminal in front. The suites type into it.
 */
export const TEST_OPEN: OpenPrefs = { tabs: [{ kind: 'ai' }, { kind: 'terminal' }], front: 1 };

/** Name of a tab as the agent area shows it. */
export function openTabTitle(t: OpenTab): string {
  if (t.kind === 'ai') return 'SOMA AI';
  if (t.kind === 'terminal') return 'Terminal';
  if (t.kind === 'agent') return KNOWN_AGENTS.find((a) => a.id === t.agent)?.label ?? t.agent;
  return t.title.trim() || t.command.trim().split(/\s+/)[0].replace(/^.*[\\/]/, '') || 'Command';
}

const NAV = (spec: string): NavBinding[] => spec.split(',').map((s) => {
  const [mod, button, action] = s.trim().split(' ');
  return { mod: (mod === '-' ? '' : mod) as NavMod, button: button as NavButton, action: action as NavAction };
});

/**
 * Belegungen. Die Vorbilder sind die Standardbelegungen der Programme, so wie sie Umsteiger in der Hand haben. Die linke Taste
 * wählt in den CAD-Belegungen nur aus, Ziehen mit ihr tut dort nichts. Das Mausrad zoomt immer. `soma` entspricht genau dem,
 * was OrbitControls von sich aus tut (mit Umschalt oder Strg tauschen Drehen und Verschieben).
 */
export const NAV_PRESETS: { id: NavPreset; label: string; bindings: NavBinding[] }[] = [
  { id: 'soma', label: 'SOMA', bindings: NAV('- left rotate, shift left pan, ctrl left pan, - right pan, shift right rotate, ctrl right rotate, - middle zoom, shift middle zoom, ctrl middle zoom') },
  { id: 'solidworks', label: 'SolidWorks', bindings: NAV('- middle rotate, ctrl middle pan, shift middle zoom') },
  { id: 'fusion', label: 'Fusion 360, Inventor', bindings: NAV('- middle pan, shift middle rotate') },
  { id: 'onshape', label: 'Onshape', bindings: NAV('- right rotate, ctrl right pan, - middle pan') },
  { id: 'creo', label: 'Creo, NX, Blender', bindings: NAV('- middle rotate, shift middle pan, ctrl middle zoom') },
  { id: 'rhino', label: 'Rhino', bindings: NAV('- right rotate, shift right pan, ctrl right zoom') },
];

export const navPreset = (id: NavPreset) => NAV_PRESETS.find((p) => p.id === id) ?? NAV_PRESETS[0];

/** Was eine Taste mit gehaltener Taste in dieser Belegung tut, null: nichts. */
export function navAction(id: NavPreset, button: NavButton, mod: NavMod): NavAction | null {
  return navPreset(id).bindings.find((b) => b.button === button && b.mod === mod)?.action ?? null;
}

const MOD_LABEL: Record<NavMod, string> = { '': '', shift: 'Shift', ctrl: 'Ctrl' };
/**
 * Belegung in Worten, je Aktion: „Pan: right drag, Shift or Ctrl + left drag“. Erst Ziehen ohne Taste, dann mit gehaltener
 * Taste, gleiche Maustaste mit Umschalt und Strg zusammengefasst. Zum Zoomen steht das Mausrad vorn.
 */
export function navLegend(id: NavPreset): { action: NavAction; label: string; how: string }[] {
  const out: { action: NavAction; label: string; how: string }[] = [];
  const buttons: NavButton[] = ['left', 'middle', 'right'];
  for (const [action, label] of [['rotate', 'Rotate'], ['pan', 'Pan'], ['zoom', 'Zoom']] as [NavAction, string][]) {
    const bs = navPreset(id).bindings.filter((b) => b.action === action);
    const ways: string[] = action === 'zoom' ? ['wheel'] : [];
    for (const button of buttons) if (bs.some((b) => b.button === button && !b.mod)) ways.push(`${button} drag`);
    for (const button of buttons) {
      const held = bs.filter((b) => b.button === button && b.mod).map((b) => MOD_LABEL[b.mod]);
      if (held.length) ways.push(`${held.join(' or ')} + ${button} drag`);
    }
    out.push({ action, label, how: ways.length ? ways.join(', ') : '–' });
  }
  return out;
}

const isNav = (v: unknown): v is NavPreset => NAV_PRESETS.some((p) => p.id === v);
const isProjection = (v: unknown): v is Projection => v === 'perspective' || v === 'orthographic';
const isDecimals = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= DECIMALS.min && v <= DECIMALS.max;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const VIEWER_CHECKS: { [K in keyof ViewerPrefs]: (v: unknown) => boolean } = {
  navigation: isNav, invertZoom: isBool, projection: isProjection, edges: isBool, wireframe: isBool, transparent: isBool, axes: isBool, decimals: isDecimals, units: isDisplayUnits,
};
const START_CHECKS: { [K in keyof StartPrefs]: (v: unknown) => boolean } = { tutorialCard: isBool, updateCheck: isBool };
// Any whole number of minutes up to a day is accepted (settings.json may be edited by hand), the interface offers BUILD_TIME_LIMITS
const isTimeLimit = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 24 * 60;
const BUILD_CHECKS: { [K in keyof BuildPrefs]: (v: unknown) => boolean } = { timeLimit: isTimeLimit };
const isText = (v: unknown, max: number, empty: boolean) => typeof v === 'string' && v.length <= max && !/[\r\n\0]/.test(v) && (empty || !!v.trim());
const isOpenTab = (v: unknown): v is OpenTab => {
  if (!isObj(v)) return false;
  const keys = Object.keys(v).sort().join(',');
  if (v.kind === 'ai' || v.kind === 'terminal') return keys === 'kind';
  if (v.kind === 'agent') return keys === 'agent,kind' && KNOWN_AGENTS.some((a) => a.id === v.agent);
  if (v.kind === 'command') return keys === 'command,kind,title' && isText(v.command, OPEN_LIMITS.command, false) && isText(v.title, OPEN_LIMITS.title, true);
  return false;
};
// SOMA AI is one chat per model: at most once in the list
const isTabs = (v: unknown): v is OpenTab[] => Array.isArray(v) && v.length >= 1 && v.length <= MAX_OPEN_TABS && v.every(isOpenTab)
  && v.filter((t) => t.kind === 'ai').length <= 1;
const isFront = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < MAX_OPEN_TABS;
const OPEN_CHECKS: { [K in keyof OpenPrefs]: (v: unknown) => boolean } = { tabs: isTabs, front: isFront };
const AI_CHECKS: { [K in keyof AiPrefs]: (v: unknown) => boolean } = { askWeb: isBool };
const EXTERNAL_CHECKS: { [K in keyof ExternalPrefs]: (v: unknown) => boolean } = { allow: isBool };
/** Bereiche der Einstellungen mit der Prüfung je Wert. */
const SECTIONS: Record<keyof AppSettings, Record<string, (v: unknown) => boolean>> = { viewer: VIEWER_CHECKS, start: START_CHECKS, build: BUILD_CHECKS, open: OPEN_CHECKS, ai: AI_CHECKS, external: EXTERNAL_CHECKS };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Gelesene Einstellungen (nicht vertrauenswürdig) auf gültige Werte bringen: Fehlendes bekommt die Vorgabe, Ungültiges
 * ebenfalls, wird aber in `ignored` genannt (melden statt still reparieren). Unbekannte Schlüssel fallen weg.
 */
export function cleanSettings(raw: unknown): { settings: AppSettings; ignored: string[] } {
  const ignored: string[] = [];
  const out: Record<string, Record<string, unknown>> = {};
  for (const [sec, checks] of Object.entries(SECTIONS)) {
    const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[sec] : undefined;
    const cur = { ...(DEFAULT_SETTINGS as unknown as Record<string, Record<string, unknown>>)[sec] };
    if (v !== undefined && !isObj(v)) ignored.push(sec);
    else if (v) {
      for (const [k, check] of Object.entries(checks)) {
        if (!(k in v)) continue;
        if (check(v[k])) cur[k] = v[k]; else ignored.push(`${sec}.${k}`);
      }
    }
    out[sec] = cur;
  }
  return { settings: out as unknown as AppSettings, ignored };
}

/** Änderung prüfen und anwenden. Ein ungültiger Wert verhindert die ganze Änderung (Rückgabe: Fehlertext). */
export function applyPatch(cur: AppSettings, patch: unknown): { settings: AppSettings } | { error: string } {
  if (!patch || typeof patch !== 'object') return { error: 'No settings to change.' };
  const p = patch as Record<string, unknown>;
  const unknown = Object.keys(p).filter((k) => !(k in SECTIONS));
  if (unknown.length) return { error: `Unknown setting “${unknown[0]}”.` };
  const next = { ...cur } as unknown as Record<string, Record<string, unknown>>;
  for (const [sec, v] of Object.entries(p)) {
    if (v === undefined) continue;
    if (!isObj(v)) return { error: `Invalid ${sec} settings.` };
    const checks = SECTIONS[sec as keyof AppSettings];
    const vals = { ...next[sec] };
    for (const [k, val] of Object.entries(v)) {
      const check = checks[k];
      if (!check) return { error: `Unknown setting “${sec}.${k}”.` };
      if (!check(val)) return { error: `Invalid value for “${sec}.${k}”: ${JSON.stringify(val)}.` };
      vals[k] = val;
    }
    next[sec] = vals;
  }
  return { settings: next as unknown as AppSettings };
}
