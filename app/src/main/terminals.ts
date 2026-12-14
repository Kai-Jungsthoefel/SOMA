import path from 'node:path';
import * as pty from 'node-pty';
import { logAgentStart } from './agents';
import { bridgeEnv } from './bridge';
import { envPaths } from './packages';
import { gitCmdDir, gitTerminalEnv, pythonBinDirs, pythonEnv, settingsFile } from './paths';
import { platform } from './platform';
import { readSettings } from './settings';
import type { TerminalInfo } from '../shared/types';

/**
 * Umgebung fuer Terminals: vorn im PATH die Projektumgebung (E67, `python` sieht Basis und Zusatzpakete), dahinter die
 * Basisumgebung (`pip`, `soma`). PIP_PYTHON leitet jedes pip in die Projektumgebung, die Basis bleibt unverändert. Dazu
 * Adresse und Schluessel der App fuer `soma render` (E58). SOMA_SETTINGS: the app's settings, `soma build` reads the
 * user's units there at every call (Settings > Viewer, E111) and reminds the agent when they are inches, also in a
 * terminal opened before a change. SOMA_UNITS is the fallback when the file cannot be read.
 */
export function terminalEnv(projectDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = pythonEnv({ SOMA_PROJECT: projectDir, ...bridgeEnv() });
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const pe = envPaths(projectDir);
  const front: string[] = [pe.scripts];
  env.VIRTUAL_ENV = pe.env;
  env.PIP_PYTHON = pe.python;
  front.push(...pythonBinDirs());
  const git = gitCmdDir(); // das mitgelieferte Git hat Vorrang vor einem Git des Systems
  if (git) {
    front.push(git);
    Object.assign(env, gitTerminalEnv(env)); // without it the bundled git can't push or fetch over HTTPS (Linux, macOS)
  }
  env[key] = [...front, env[key] ?? ''].join(path.delimiter);
  env.SOMA_UNITS = readSettings().settings.viewer.units;
  env.SOMA_SETTINGS = settingsFile();
  return env;
}

/**
 * Nummern der Terminals, fortlaufend über alle Projekte. Beim Modellwechsel endet die alte Shell erst nach dem Wechsel,
 * ihre Daten und ihr „beendet“ kommen dann noch an. Finge jedes Projekt wieder bei 1 an, landeten sie beim neuen Terminal
 * mit derselben Nummer: Es galt als beendet, und Auswahl oder Markierung ließen sich nicht mehr einfügen.
 */
let nextId = 1;

/** Output kept per terminal for a page that shows it again (term.list, a reload in the web version). */
const KEEP_OUTPUT = 256 * 1024;

/** The latest output of a terminal, about KEEP_OUTPUT characters. */
class OutputTail {
  private chunks: string[] = [];
  private size = 0;
  private cut = false;
  add(d: string): void {
    // One huge chunk (a long paste, a binary cat) is kept only with its end
    if (d.length > KEEP_OUTPUT) { d = d.slice(-KEEP_OUTPUT); this.cut = true; }
    this.chunks.push(d);
    this.size += d.length;
    while (this.size > KEEP_OUTPUT && this.chunks.length > 1) { this.size -= this.chunks.shift()!.length; this.cut = true; }
  }
  text(): string {
    let s = this.chunks.join('');
    if (s.length > KEEP_OUTPUT) { s = s.slice(-KEEP_OUTPUT); this.cut = true; }
    // Cut off at the front: start with the next line, a half escape sequence would show as garbage
    if (this.cut) { const nl = s.indexOf('\n'); if (nl >= 0) s = s.slice(nl + 1); }
    return s;
  }
}

/** Verwaltet die Terminals eines Projekts. Jedes ist eine normale Shell im Projektordner (E19). */
export class TerminalManager {
  private terms = new Map<number, pty.IPty>();
  private info = new Map<number, { title: string; agent: boolean; output: OutputTail }>();
  /** Getippte Zeile je Terminal, nur um einen von Hand gestarteten Agenten zu protokollieren (track). null: unzuverlässig. */
  private typed = new Map<number, string | null>();

  constructor(private readonly dir: string) {}

  create(opts: { command?: string; title?: string } = {}): number {
    const win = process.platform === 'win32';
    const shell = win ? 'powershell.exe' : (process.env.SHELL || 'bash');
    let p: pty.IPty;
    try {
      p = pty.spawn(shell, win ? ['-NoLogo'] : [], {
        name: 'xterm-256color', cols: 100, rows: 30, cwd: this.dir, env: terminalEnv(this.dir) as Record<string, string>,
      });
    } catch (e) {
      console.error('[terminal]', e);
      throw new Error(`Could not start the terminal (${shell}): ${e instanceof Error ? e.message : String(e)}`);
    }
    const id = nextId++;
    this.terms.set(id, p);
    const output = new OutputTail();
    this.info.set(id, { title: String(opts.title ?? 'Terminal').slice(0, 200), agent: !!opts.command, output });
    if (opts.command) logAgentStart(opts.command, 'button', terminalEnv(this.dir));
    p.onData((d) => { output.add(d); platform().send('term:data', id, d); });
    p.onExit(({ exitCode }) => {
      this.terms.delete(id);
      this.typed.delete(id);
      this.info.delete(id);
      platform().send('term:exit', id, exitCode);
    });
    // Ein Startbefehl (z. B. der Agent) wird sichtbar in die Shell getippt. Endet er, bleibt die Shell offen.
    if (opts.command) setTimeout(() => p.write(opts.command + '\r'), 400);
    return id;
  }

  /** Running terminals in the order they were started. */
  list(): TerminalInfo[] {
    return [...this.info].map(([id, i]) => ({ id, title: i.title, agent: i.agent, output: i.output.text() }));
  }

  write(id: number, data: string): void {
    const p = this.terms.get(id);
    if (!p) return;
    p.write(data);
    this.track(id, data);
  }

  /**
   * Erkennt, wenn der Nutzer einen bekannten Agenten selbst in die Shell tippt, für das Protokoll. Nur grob: Pfeiltasten,
   * Verlauf, Tab-Ergänzung oder Einfügen machen die Zeile unzuverlässig, sie zählt dann nicht. Als Agentenstart gilt nur
   * der Befehl allein oder mit Optionen (`claude`, `codex --resume`), damit Text an einen laufenden Agenten, der zufällig
   * mit seinem Namen beginnt, nicht mitzählt. Getippter Text selbst kommt nie ins Protokoll.
   */
  private track(id: number, data: string): void {
    let line = this.typed.get(id) ?? '';
    let ok = this.typed.get(id) !== null;
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        const t = line.trim();
        if (ok && t && /^\S+(\s+-.*)?$/.test(t)) logAgentStart(t, 'typed', terminalEnv(this.dir));
        line = ''; ok = true;
      } else if (ch === '\x7f' || ch === '\b') line = line.slice(0, -1);
      else if (ch === '\x03') { line = ''; ok = true; }
      else if (ch === '\x1b' || ch === '\t') ok = false;
      else if (ch >= ' ' && line.length < 200) line += ch;
    }
    this.typed.set(id, ok ? line : null);
  }

  resize(id: number, cols: number, rows: number): void {
    if (cols > 0 && rows > 0) { try { this.terms.get(id)?.resize(cols, rows); } catch { /* Terminal schon beendet */ } }
  }
  kill(id: number): void { try { this.terms.get(id)?.kill(); } catch { /* schon beendet */ } this.terms.delete(id); this.typed.delete(id); this.info.delete(id); }
  killAll(): void { for (const id of [...this.terms.keys()]) this.kill(id); }

  /**
   * Beendet alle Terminals und wartet, bis ihre Shells wirklich weg sind (höchstens `ms`). Unter Windows endet eine Shell
   * erst eine Weile nach kill() (node-pty sucht dafür erst die Prozesse der Konsole), bis dahin hält sie den Ordner fest.
   */
  killAllAndWait(ms = 10000): Promise<void> {
    const exited = Promise.all([...this.terms.values()].map((p) => new Promise<void>((r) => p.onExit(() => r()))));
    this.killAll();
    return Promise.race([exited.then(() => undefined), new Promise<void>((r) => setTimeout(r, ms))]);
  }
}
