import fs from 'node:fs';
import { setExternalAllowed, startBridge, stopBridge } from './bridge';
import { stopWarm, warmUp } from './build';
import { adoptLoginShellPath, settingsFile, skillDirs } from './paths';
import type { ProjectController } from './projects';
import { readSettings } from './settings';
import { renameOldSkillFiles } from './skilllibrary';
import { platform } from './platform';
import { Voice } from './voice';
import { sweepDiscarded } from './workspace';
import { SOMA_VERSION } from '../shared/version';

/**
 * Start and end of the main process, the same for every host (platform.ts): Electron on the desktop (main.ts), the server
 * of the web version (web/). The host sets the platform first. `controller`: the project of the window (or browser tab)
 * for requests from the terminals (bridge.ts), null while there is none.
 */
let voiceInstance: Voice | null = null;
/** Voice input for SOMA AI (voice.ts), for the whole app: the speech model does not belong to an open model. */
export function voice(): Voice {
  voiceInstance ??= new Voice((s) => platform().send('voice:status', s));
  return voiceInstance;
}

/** What the host answers on the connection of bridge.ts itself (external agents, E113), null for what it leaves to the core. */
export type HostRequests = (route: string, body: unknown, external: boolean) => Promise<{ status: number; body: unknown } | null>;

export async function startCore(controller: () => ProjectController | null, host?: HostRequests): Promise<void> {
  adoptLoginShellPath(); // macOS und Linux: PATH wie im Terminal, sonst fehlen die Agenten
  // Python schon jetzt vorwärmen: Bis das Fenster steht und das letzte Modell offen ist, ist cadquery geladen (build.ts)
  warmUp();
  sweepDiscarded(); // Reste verworfener Modelle (E69) vom letzten Mal
  renameOldSkillFiles(skillDirs()); // eigene Fassungen unter den Kennungen bis 0.5.0 (E87)
  // Erst die Verbindung für `soma render` (E58), dann das Fenster: Die Terminals bekommen Adresse und Schlüssel beim Anlegen
  await startBridge(async (route, body, external) => {
    const r = await host?.(route, body, external);
    if (r) return r;
    const ctl = controller();
    if (!ctl) return { status: 503, body: { ok: false, error: 'The app has no window right now.' } };
    if (route === 'render') return ctl.renderForAgent(body);
    return { status: 404, body: { ok: false, error: `Unknown request: ${route}` } };
  }, { allowExternal: readSettings().settings.external.allow, version: SOMA_VERSION });
  // The switch for external agents is changed in one window, every SOMA window is a process of its own: each one follows
  // settings.json, so no window keeps offering itself after the user switched external agents off somewhere
  fs.watchFile(settingsFile(), { interval: 2000 }, () => setExternalAllowed(readSettings().settings.external.allow));
}

export function stopCore(): void {
  fs.unwatchFile(settingsFile());
  stopBridge();
  stopWarm();
  voiceInstance?.shutdown();
}
