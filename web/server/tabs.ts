import { randomBytes } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { WebSocket } from 'ws';
import { decode, encode } from '../shared/codec';
import { PROTOCOL, validClientMessage, type ClientMessage, type Role, type ServerMessage } from '../shared/protocol';

/** Events kept for a page that lost its connection for a moment, at most this many bytes. More: the page has to reload. */
const MAX_WAITING = 32 * 1024 * 1024;
/** Sent but not yet taken by a slow tab, at most this many bytes. More: the connection is cut, the page reconnects. */
const MAX_UNSENT = 64 * 1024 * 1024;
/**
 * A frame larger than this does not go over the WebSocket: the server keeps it, the WebSocket carries a note, and the
 * page fetches it (GET frame/<key>, LargeFrames). One large frame (the model's GLB, a render job) would otherwise fill
 * the send buffer, and anything sent while it is still going out would cut the connection (MAX_UNSENT, issue #39).
 */
export const LARGE_FRAME = 1024 * 1024;
/** A large frame its page did not fetch (a closed tab) is dropped after this time. */
const LARGE_KEEP_MS = 10 * 60_000;
/** Large frames kept at most, in bytes; more drops the oldest. */
const LARGE_MAX_BYTES = 1024 * 1024 * 1024;
/** A request to the browser (clipboard, link) that gets no answer fails after this time. Dialogs wait for the user. */
const REQUEST_MS = 15_000;

export interface Conn {
  readonly role: Role;
  readonly page: string;
  send(msg: ServerMessage): void;
  close(code: number, reason: string): void;
}

export interface TabEvents {
  /** A message (invoke or send) from the tab that has the session, or from a render page. */
  message(conn: Conn, msg: Extract<ClientMessage, { t: 'invoke' | 'send' }>): void;
  /** A new page took the session (first connection, reload, another tab). */
  newPage(conn: Conn): void;
  /** The page with the session is back after losing its connection for a moment. */
  resumed(conn: Conn): void;
  /** A connection is gone (closed, lost). For the page with the session it may come back (resumed). */
  gone(conn: Conn): void;
}

/**
 * The browser tabs of the one user (one user per container). One page at a time has the session: the one that connected
 * last as a new page. It gets the events of the main process, as the window does on the desktop. While it is away for a
 * moment, events wait for it (up to MAX_WAITING). Render pages (role `render`, render.ts) are further connections of a tab.
 */
export class Tabs {
  private main: ConnImpl | null = null;
  private mainPage: string | null = null;
  private waiting: Uint8Array[] = [];
  private waitingBytes = 0;
  private overflow = false;
  private nextRequest = 1;
  private requests = new Map<number, { conn: ConnImpl; resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }>();
  readonly renders = new Set<Conn>();
  readonly large = new LargeFrames();

  private readonly env: () => { testMode: boolean; startsHome: boolean };
  private readonly events: TabEvents;

  // Plain fields, no parameter properties: the unit tests load this file with Node's type stripping
  constructor(env: () => { testMode: boolean; startsHome: boolean }, events: TabEvents) {
    this.env = env;
    this.events = events;
  }

  /** Who has the session right now. */
  get active(): Conn | null { return this.main; }

  /** Event of the main process to the page with the session. */
  emit(ch: string, args: unknown[]): void {
    const frame = encode({ t: 'event', ch, args } satisfies ServerMessage);
    if (this.main) { this.main.raw(frame); return; }
    if (!this.mainPage || this.overflow) return;
    this.waitingBytes += frame.byteLength;
    if (this.waitingBytes > MAX_WAITING) { this.overflow = true; this.waiting = []; return; }
    this.waiting.push(frame);
  }

  /**
   * Asks the page with the session to do something only a browser can do, with its answer. Fails without a page, when the
   * page goes, or (unless `wait`, a dialog the user answers) without an answer in time.
   */
  request(ch: string, args: unknown[], wait = false): Promise<unknown> {
    const conn = this.main;
    if (!conn) return Promise.reject(new Error('SOMA is not open in a browser tab.'));
    return new Promise((resolve, reject) => {
      const id = this.nextRequest++;
      const timer = wait ? undefined : setTimeout(() => { this.requests.delete(id); reject(new Error('The browser did not answer.')); }, REQUEST_MS);
      this.requests.set(id, { conn, resolve, reject, timer });
      conn.send({ t: 'request', id, ch, args });
    });
  }

  accept(ws: WebSocket): void {
    let conn: ConnImpl | null = null;
    // The first message must be hello, within a few seconds
    const timer = setTimeout(() => ws.close(4000, 'No hello'), 10_000);
    ws.on('message', (data, isBinary) => {
      let msg: unknown;
      try {
        if (!isBinary) throw new Error('Text frames are not accepted.');
        msg = decode(Buffer.isBuffer(data) ? data : Buffer.concat(data as Buffer[]));
      } catch (e) { ws.close(4002, e instanceof Error ? e.message.slice(0, 100) : 'Bad message'); return; }
      if (!validClientMessage(msg)) { ws.close(4002, 'Bad message'); return; }
      if (!conn) {
        clearTimeout(timer);
        if (msg.t !== 'hello') { ws.close(4001, 'Expected hello'); return; }
        if (msg.protocol !== PROTOCOL) {
          ws.send(encode({ t: 'refused', reason: 'The server was updated. Reload the page.' } satisfies ServerMessage));
          ws.close(4003, 'Protocol');
          return;
        }
        // Cut for being too slow: what it lost cannot be sent again, the page has to load anew
        conn = new ConnImpl(ws, msg.role, msg.page, this.large, () => { if (conn === this.main) this.overflow = true; });
        this.open(conn, msg.resume);
        return;
      }
      if (msg.t === 'hello') return;
      if (msg.t === 'reply') { this.reply(conn, msg); return; }
      // Only the page with the session acts. A page that was taken over has been told so and is closing.
      if (conn.role === 'main' && conn !== this.main) return;
      try { this.events.message(conn, msg); } catch (e) { console.error('[web] message', e); }
    });
    ws.on('close', () => { clearTimeout(timer); if (conn) this.closed(conn); });
    ws.on('error', () => { /* close follows */ });
  }

  private reply(conn: ConnImpl, msg: Extract<ClientMessage, { t: 'reply' }>): void {
    const r = this.requests.get(msg.id);
    if (!r || r.conn !== conn) return;
    this.requests.delete(msg.id);
    clearTimeout(r.timer);
    if (msg.ok) r.resolve(msg.value); else r.reject(new Error(msg.error ?? 'The browser refused.'));
  }

  private open(conn: ConnImpl, resume: boolean): void {
    if (conn.role === 'render') {
      this.renders.add(conn);
      conn.send({ t: 'welcome', env: this.env(), resumed: false });
      return;
    }
    const same = conn.page === this.mainPage;
    // A page that lost its connection and comes back after another page took over: it was taken, it takes nothing back.
    // Without any page since the start, the server restarted and no other tab has the session: the page gets a welcome
    // without `resumed` below and reloads by itself (transport.ts), instead of hearing that another tab has SOMA.
    if (resume && !same && this.mainPage !== null) { conn.send({ t: 'taken' }); conn.close(4004, 'Taken over'); return; }
    const resumed = same && resume && !this.overflow;
    const old = this.main;
    this.main = conn;
    if (old && old !== conn) { old.send({ t: 'taken' }); old.close(4004, 'Taken over'); }
    conn.send({ t: 'welcome', env: this.env(), resumed });
    if (resumed) {
      for (const f of this.waiting) conn.raw(f);
    } else {
      this.mainPage = conn.page;
      // Render pages belong to the tab that had the session
      for (const r of this.renders) r.close(4004, 'Taken over');
    }
    this.waiting = [];
    this.waitingBytes = 0;
    this.overflow = false;
    if (resumed) this.events.resumed(conn); else this.events.newPage(conn);
  }

  private closed(conn: ConnImpl): void {
    for (const [id, r] of this.requests) {
      if (r.conn !== conn) continue;
      clearTimeout(r.timer);
      r.reject(new Error('The browser tab is gone.'));
      this.requests.delete(id);
    }
    if (conn.role === 'render') { this.renders.delete(conn); this.events.gone(conn); return; }
    if (this.main !== conn) return;
    this.main = null;
    this.events.gone(conn);
  }
}

/** Large frames waiting for their page to fetch them over HTTP (LARGE_FRAME). The key is unguessable and works once. */
export class LargeFrames {
  private frames = new Map<string, { frame: Uint8Array; timer: NodeJS.Timeout }>();
  private bytes = 0;

  /** Keeps a frame, returns the key the page fetches it with. */
  put(frame: Uint8Array): string {
    const key = randomBytes(18).toString('base64url');
    const timer = setTimeout(() => this.drop(key), LARGE_KEEP_MS);
    timer.unref();
    this.frames.set(key, { frame, timer });
    this.bytes += frame.byteLength;
    // Pages that never fetch theirs must not fill the server's memory: the oldest go first, never the new one
    for (const k of this.frames.keys()) {
      if (this.bytes <= LARGE_MAX_BYTES || k === key) break;
      this.drop(k);
    }
    return key;
  }

  /** GET frame/<key>: the frame as it would have gone over the WebSocket. Gone once it has been sent. */
  serve(res: ServerResponse, key: string): void {
    const f = this.frames.get(key);
    if (!f) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('No such frame.'); return; }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': f.frame.byteLength, 'Cache-Control': 'no-store' });
    res.on('finish', () => this.drop(key));
    res.end(f.frame);
  }

  private drop(key: string): void {
    const f = this.frames.get(key);
    if (!f) return;
    clearTimeout(f.timer);
    this.frames.delete(key);
    this.bytes -= f.frame.byteLength;
  }
}

class ConnImpl implements Conn {
  private readonly ws: WebSocket;
  readonly role: Role;
  readonly page: string;
  private readonly large: LargeFrames;
  private readonly cut: () => void;

  constructor(ws: WebSocket, role: Role, page: string, large: LargeFrames, cut: () => void) {
    this.ws = ws;
    this.role = role;
    this.page = page;
    this.large = large;
    this.cut = cut;
  }

  send(msg: ServerMessage): void { this.raw(encode(msg)); }
  raw(frame: Uint8Array): void {
    if (this.ws.readyState !== this.ws.OPEN) return;
    if (frame.byteLength > LARGE_FRAME) frame = encode({ t: 'large', key: this.large.put(frame), size: frame.byteLength } satisfies ServerMessage);
    // A tab that does not keep up (stalled, very slow line) must not fill the server's memory: cut it, it reconnects
    if (this.ws.bufferedAmount > MAX_UNSENT) { this.cut(); this.ws.terminate(); return; }
    this.ws.send(frame);
  }
  close(code: number, reason: string): void { this.ws.close(code, reason); }
}
