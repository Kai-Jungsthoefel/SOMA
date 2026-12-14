/**
 * Messages on the WebSocket between a browser tab and the server (encoded with codec.ts). They carry the same channels as
 * Electron's IPC on the desktop (src/main/commands.ts, src/shared/api.ts).
 *
 * A tab says `hello` first. `page` is random per page load. After a short loss of the connection the same page connects
 * again with `resume` and gets what was sent meanwhile; if another page has the session by then, it gets `taken`. A new
 * page (first connection, reload, second tab) takes over the session; the tab that had it gets `taken`.
 *
 * Heartbeat (issue #38): the server sends `ping` every `welcome.ping` ms, the page answers `pong` with the number of the
 * last event it handled (`event.seq`), and says the same number in `hello` when it resumes: the server keeps the events
 * after it and sends them again.
 */
export const PROTOCOL = 3;

export type Role = 'main' | 'render';

export type ClientMessage =
  | { t: 'hello'; protocol: number; role: Role; page: string; resume: boolean; last: number }
  /** Answer to `ping`: the page is there and has the events of its session up to `last`. */
  | { t: 'pong'; last: number }
  | { t: 'invoke'; id: number; ch: string; args: unknown[] }
  | { t: 'send'; ch: string; args: unknown[] }
  /** Answer to a `request` of the server. */
  | { t: 'reply'; id: number; ok: boolean; value?: unknown; error?: string };

export type ServerMessage =
  | { t: 'welcome'; env: { testMode: boolean; startsHome: boolean }; resumed: boolean; ping: number }
  | { t: 'result'; id: number; ok: true; value: unknown }
  | { t: 'result'; id: number; ok: false; error: string }
  /** `seq`: number of the event in the session of the page (events of the main process to the page with the session). */
  | { t: 'event'; ch: string; args: unknown[]; seq?: number }
  /** The server is there; the page answers `pong`. */
  | { t: 'ping' }
  /** Something only the browser can do (copy to the clipboard, open a link); the tab answers with `reply`. */
  | { t: 'request'; id: number; ch: string; args: unknown[] }
  /** Another tab took over the session, this one stops. */
  | { t: 'taken' }
  /**
   * A message too large for the WebSocket (LARGE_FRAME in tabs.ts): the page fetches it over HTTP (GET frame/<key>), its
   * bytes are the frame that would have come here, and handles it in its place, before anything that came after it.
   */
  | { t: 'large'; key: string; size: number }
  /** The server does not accept this tab (wrong protocol version). */
  | { t: 'refused'; reason: string };

/** Is this a message a tab may send? The server trusts nothing it did not check. */
export function validClientMessage(m: unknown): m is ClientMessage {
  if (!m || typeof m !== 'object') return false;
  const o = m as Record<string, unknown>;
  const id = (v: unknown) => Number.isSafeInteger(v) && (v as number) > 0;
  const count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
  const ch = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 100;
  switch (o.t) {
    case 'hello': return typeof o.protocol === 'number' && (o.role === 'main' || o.role === 'render') && typeof o.page === 'string'
      && o.page.length > 0 && o.page.length <= 100 && typeof o.resume === 'boolean' && count(o.last);
    case 'pong': return count(o.last);
    case 'invoke': return id(o.id) && ch(o.ch) && Array.isArray(o.args);
    case 'send': return ch(o.ch) && Array.isArray(o.args);
    case 'reply': return id(o.id) && typeof o.ok === 'boolean' && (o.error === undefined || typeof o.error === 'string');
    default: return false;
  }
}
