import { randomBytes } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { WebSocket } from 'ws';
import { decode, encode } from '../shared/codec';
import { PROTOCOL, validClientMessage, type ClientMessage, type Role, type ServerMessage } from '../shared/protocol';

/**
 * Events the page has not confirmed yet (sent or still waiting for it), at most this many bytes. Older ones are dropped:
 * a page that missed one of them has to reload.
 */
const MAX_UNCONFIRMED = 32 * 1024 * 1024;
/**
 * The server pings each tab this often (issue #38). A tab that sent nothing since the last ping, while nothing it should
 * take is moving either, is cut off; the page in turn reconnects when it hears nothing from the server for 2.5 times this
 * long. Both find a connection that went half-open (sleep, a changed network, a proxy dropping it) within a minute, and
 * the pings keep idle connections open through proxies.
 */
export const PING_MS = 20_000;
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
 * last as a new page. It gets the events of the main process, as the window does on the desktop. Events are numbered and
 * kept until the page confirms them (with each `pong`), up to MAX_UNCONFIRMED: when the page comes back after losing its
 * connection, it gets everything after the last one it had, also what went into a connection that was already dead.
 * Render pages (role `render`, render.ts) are further connections of a tab.
 */
export class Tabs {
  private main: ConnImpl | null = null;
  private mainPage: string | null = null;
  /** Events of the session the page has not confirmed, oldest first. */
  private unconfirmed: { seq: number; frame: Uint8Array }[] = [];
  private unconfirmedBytes = 0;
  /** Number of the last event of the session (the page's first is 1). */
  private seq = 0;
  /** The newest event dropped before the page confirmed it: a page that has not seen it cannot resume. */
  private lostUpTo = 0;
  private readonly pingMs: number;
  private nextRequest = 1;
  private requests = new Map<number, { conn: ConnImpl; resolve: (v: unknown) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }>();
  readonly renders = new Set<Conn>();
  readonly large = new LargeFrames();

  private readonly env: () => { testMode: boolean; startsHome: boolean };
  private readonly events: TabEvents;

  // Plain fields, no parameter properties: the unit tests load this file with Node's type stripping
  constructor(env: () => { testMode: boolean; startsHome: boolean }, events: TabEvents, opts: { pingMs?: number } = {}) {
    this.env = env;
    this.events = events;
    this.pingMs = opts.pingMs ?? PING_MS;
  }

  /** Who has the session right now. */
  get active(): Conn | null { return this.main; }

  /** Event of the main process to the page with the session. */
  emit(ch: string, args: unknown[]): void {
    // No page since the start: the first one loads everything anew
    if (!this.mainPage) return;
    const seq = ++this.seq;
    const frame = encode({ t: 'event', ch, args, seq } satisfies ServerMessage);
    this.unconfirmed.push({ seq, frame });
    this.unconfirmedBytes += frame.byteLength;
    while (this.unconfirmedBytes > MAX_UNCONFIRMED) {
      const old = this.unconfirmed.shift()!;
      this.unconfirmedBytes -= old.frame.byteLength;
      this.lostUpTo = old.seq;
    }
    this.main?.raw(frame);
  }

  /** The page has every event up to `last`: they need not be kept any longer. */
  private confirmed(last: number): void {
    while (this.unconfirmed.length && this.unconfirmed[0].seq <= last) this.unconfirmedBytes -= this.unconfirmed.shift()!.frame.byteLength;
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
      // Any message shows the tab is there (heartbeat)
      conn?.heard();
      if (!conn) {
        clearTimeout(timer);
        if (msg.t !== 'hello') { ws.close(4001, 'Expected hello'); return; }
        if (msg.protocol !== PROTOCOL) {
          ws.send(encode({ t: 'refused', reason: 'The server was updated. Reload the page.' } satisfies ServerMessage));
          ws.close(4003, 'Protocol');
          return;
        }
        conn = new ConnImpl(ws, msg.role, msg.page, this.large);
        conn.beat(this.pingMs);
        this.open(conn, msg.resume, msg.last);
        return;
      }
      if (msg.t === 'hello') return;
      if (msg.t === 'pong') { if (conn === this.main) this.confirmed(msg.last); return; }
      if (msg.t === 'reply') { this.reply(conn, msg); return; }
      // Only the page with the session acts. A page that was taken over has been told so and is closing.
      if (conn.role === 'main' && conn !== this.main) return;
      try { this.events.message(conn, msg); } catch (e) { console.error('[web] message', e); }
    });
    ws.on('close', () => { clearTimeout(timer); if (conn) { conn.stop(); this.closed(conn); } });
    ws.on('error', () => { /* close follows */ });
  }

  private reply(conn: ConnImpl, msg: Extract<ClientMessage, { t: 'reply' }>): void {
    const r = this.requests.get(msg.id);
    if (!r || r.conn !== conn) return;
    this.requests.delete(msg.id);
    clearTimeout(r.timer);
    if (msg.ok) r.resolve(msg.value); else r.reject(new Error(msg.error ?? 'The browser refused.'));
  }

  private open(conn: ConnImpl, resume: boolean, last: number): void {
    if (conn.role === 'render') {
      this.renders.add(conn);
      conn.send({ t: 'welcome', env: this.env(), resumed: false, ping: this.pingMs });
      return;
    }
    const same = conn.page === this.mainPage;
    // A page that lost its connection and comes back after another page took over: it was taken, it takes nothing back.
    // Without any page since the start, the server restarted and no other tab has the session: the page gets a welcome
    // without `resumed` below and reloads by itself (transport.ts), instead of hearing that another tab has SOMA.
    if (resume && !same && this.mainPage !== null) { conn.send({ t: 'taken' }); conn.close(4004, 'Taken over'); return; }
    // Resumes only when the server still has every event the page missed
    const resumed = same && resume && last >= this.lostUpTo && last <= this.seq;
    const old = this.main;
    this.main = conn;
    if (old && old !== conn) { old.send({ t: 'taken' }); old.close(4004, 'Taken over'); }
    conn.send({ t: 'welcome', env: this.env(), resumed, ping: this.pingMs });
    if (resumed) {
      this.confirmed(last);
      for (const f of this.unconfirmed) conn.raw(f.frame);
    } else {
      this.mainPage = conn.page;
      this.unconfirmed = [];
      this.unconfirmedBytes = 0;
      this.seq = 0;
      this.lostUpTo = 0;
      // Render pages belong to the tab that had the session
      for (const r of this.renders) r.close(4004, 'Taken over');
    }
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
  private heardSince = true;
  private lastBuffered = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(ws: WebSocket, role: Role, page: string, large: LargeFrames) {
    this.ws = ws;
    this.role = role;
    this.page = page;
    this.large = large;
  }

  /** The tab sent something: it is there. */
  heard(): void { this.heardSince = true; }

  /**
   * Pings every `ms`. Silence since the last ping cuts the connection, unless what it should take is still moving out
   * (a slow line busy with a large send): then the tab may just not have got to the ping yet.
   */
  beat(ms: number): void {
    this.timer = setInterval(() => {
      if (this.ws.readyState !== this.ws.OPEN) return;
      const buffered = this.ws.bufferedAmount;
      const moving = buffered < this.lastBuffered;
      this.lastBuffered = buffered;
      // Gone: closed() follows, events wait for the page in Tabs
      if (!this.heardSince && !moving) { this.ws.terminate(); return; }
      this.heardSince = false;
      this.send({ t: 'ping' });
    }, ms);
    this.timer.unref();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  send(msg: ServerMessage): void { this.raw(encode(msg)); }
  raw(frame: Uint8Array): void {
    if (this.ws.readyState !== this.ws.OPEN) return;
    if (frame.byteLength > LARGE_FRAME) frame = encode({ t: 'large', key: this.large.put(frame), size: frame.byteLength } satisfies ServerMessage);
    // A tab that does not keep up (stalled, very slow line) must not fill the server's memory: cut it, it reconnects and
    // gets the events it had not confirmed
    if (this.ws.bufferedAmount > MAX_UNSENT) { this.ws.terminate(); return; }
    this.ws.send(frame);
  }
  close(code: number, reason: string): void { this.ws.close(code, reason); }
}
