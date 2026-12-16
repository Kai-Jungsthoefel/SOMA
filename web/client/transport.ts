import type { ApiEnv, Transport } from '../../app/src/shared/api';

/** What the server says about the session (the platform the page knows itself). */
export type ServerEnv = Omit<ApiEnv, 'platform'>;
import { decode, encode } from '../shared/codec';
import { uploadDropped } from './files';
import { PROTOCOL, type ClientMessage, type Role, type ServerMessage } from '../shared/protocol';

export interface TransportEvents {
  /** The connection is lost; it is tried again. */
  offline(): void;
  /** Connected again (the same page, nothing was lost). */
  online(): void;
  /** Another tab or a reload took over the session, or the server refuses this page: it stops. */
  stopped(reason: 'taken' | 'refused', message?: string): void;
}

/**
 * The desktop's IPC (preload.ts) on a WebSocket to the server (web/server). Requests that are open while the connection
 * is lost fail: the server may or may not have done them, repeating could do them twice (saving, creating a model).
 */
export class WsTransport implements Transport {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  private requestHandlers = new Map<string, (...args: unknown[]) => unknown>();
  private readonly page: string;
  private opened = false;
  private stopped = false;
  private retry = 0;
  private welcomed: ((env: ServerEnv) => void) | null = null;
  /**
   * Messages are handled in the order they came. A large one (`large`) is fetched over HTTP first; what came after it
   * waits here until it is in, as it would have waited behind it on the WebSocket.
   */
  private inbox: Promise<void> = Promise.resolve();
  private fetching = 0;
  /** Number of the last event handled (event.seq): goes to the server with each pong and when resuming (hello). */
  private lastSeq = 0;
  /** When the server was last heard, and how often it pings (welcome): silence for 2.5 times that means it is gone. */
  private heardAt = 0;
  private pingMs = 20_000;
  private watchdog: ReturnType<typeof setInterval> | null = null;

  /** `page`: the name the server gave this page (a render frame); a main page makes up its own. */
  constructor(private readonly role: Role, private readonly events: TransportEvents, page?: string) {
    // getRandomValues, not randomUUID: that one exists only on https and localhost, the page may come over plain http
    this.page = page || [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Connects and waits for the welcome of the server. */
  connect(): Promise<ServerEnv> {
    return new Promise((resolve) => { this.welcomed = resolve; this.open(); });
  }

  invoke(ch: string, ...args: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) { reject(new Error(`Error invoking remote method '${ch}': no connection to the SOMA server`)); return; }
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      ws.send(encode({ t: 'invoke', id, ch, args } satisfies ClientMessage));
    });
  }

  send(ch: string, ...args: unknown[]): void {
    // Without a connection lost, as a message to a window that is gone
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encode({ t: 'send', ch, args } satisfies ClientMessage));
  }

  on(ch: string, cb: (...args: unknown[]) => void): void {
    const l = this.listeners.get(ch) ?? [];
    l.push(cb);
    this.listeners.set(ch, l);
  }

  /** Does what the server asks of the browser (`request`); the result or a thrown error goes back as the answer. */
  onRequest(ch: string, fn: (...args: unknown[]) => unknown): void { this.requestHandlers.set(ch, fn); }

  /** Dropped files are uploaded first, the main process takes them from the server (files.ts). */
  filePaths(files: File[]): Promise<string[]> { return uploadDropped(files); }

  private open(): void {
    const url = new URL('ws', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = '';
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    const resume = this.opened;
    ws.onopen = () => {
      this.opened = true;
      this.heardAt = Date.now();
      ws.send(encode({ t: 'hello', protocol: PROTOCOL, role: this.role, page: this.page, resume, last: this.lastSeq } satisfies ClientMessage));
    };
    ws.onmessage = (e) => {
      this.heardAt = Date.now();
      let msg: ServerMessage;
      try { msg = decode(e.data as ArrayBuffer) as ServerMessage; } catch (err) { console.error('[soma] bad message from the server', err); return; }
      // At once, not behind a large message being fetched: the server only needs to know the page is there
      if (msg.t === 'ping') { if (ws.readyState === WebSocket.OPEN) ws.send(encode({ t: 'pong', last: this.lastSeq } satisfies ClientMessage)); return; }
      if (msg.t !== 'large' && !this.fetching) { this.receive(msg); return; }
      if (msg.t === 'large') this.fetching++;
      const m = msg;
      this.inbox = this.inbox.then(async () => {
        if (m.t !== 'large') { this.receive(m); return; }
        try { const big = await this.fetchLarge(m.key); if (big) this.receive(big); } finally { this.fetching--; }
      });
    };
    ws.onclose = () => this.lost(ws);
    // A connection that went half-open never closes by itself: the page notices the silence (heartbeat, issue #38).
    // Timers of a tab in the background run seldom, but the time since the server was last heard is still right.
    this.watchdog ??= setInterval(() => {
      const cur = this.ws;
      if (cur?.readyState === WebSocket.OPEN && Date.now() - this.heardAt > this.pingMs * 2.5) {
        cur.close();
        this.lost(cur);
      }
    }, 1000);
  }

  /** The connection is gone (closed, or silent too long): open requests fail, the page connects again. */
  private lost(ws: WebSocket): void {
    if (this.ws !== ws) return;
    this.ws = null;
    // Given up: whatever might still come on it is not handled twice (the server sends it again on the new connection)
    ws.onmessage = null;
    for (const [, p] of this.pending) p.reject(new Error('The connection to the SOMA server was lost.'));
    this.pending.clear();
    if (this.stopped) return;
    // A render page does not come back: the server has given up its jobs already, it opens a new one when needed
    if (this.role === 'render') { this.stop(); return; }
    this.events.offline();
    // Again soon, then less often
    const delay = Math.min(5000, 250 * 2 ** this.retry++);
    setTimeout(() => { if (!this.stopped) this.open(); }, delay);
  }

  private receive(msg: ServerMessage): void {
    switch (msg.t) {
      case 'welcome':
        this.retry = 0;
        this.pingMs = msg.ping;
        if (this.welcomed) { this.welcomed(msg.env); this.welcomed = null; }
        else if (msg.resumed) this.events.online();
        // The server no longer knows this page (it restarted, too much was lost): only a reload shows the right state
        else { this.stop(); location.reload(); }
        return;
      case 'result': {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.value); else p.reject(new Error(msg.error));
        return;
      }
      case 'event':
        if (msg.seq !== undefined) {
          // Handled already: after a reconnect the server sends everything after the `last` of hello again, and events
          // of the given-up connection that still waited behind a large message come in before that. lastSeq only grows
          // within one page load: a new session (welcome without `resumed`) reloads the page.
          if (msg.seq <= this.lastSeq) return;
          this.lastSeq = msg.seq;
        }
        for (const cb of this.listeners.get(msg.ch) ?? []) {
          try { cb(...msg.args); } catch (e) { console.error(`[soma] listener of ${msg.ch}`, e); }
        }
        return;
      case 'request': void this.answer(msg.id, msg.ch, msg.args); return;
      case 'taken': this.stop(); this.events.stopped('taken'); return;
      case 'refused': this.stop(); this.events.stopped('refused', msg.reason); return;
      case 'large': case 'ping': return; // handled in onmessage
    }
  }

  /**
   * A message the server kept because it is too large for the WebSocket. Tried again a few times; if it cannot be had,
   * the page no longer knows what the server sent and only a reload shows the right state.
   */
  private async fetchLarge(key: string): Promise<ServerMessage | null> {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(new URL(`frame/${key}`, location.href), { cache: 'no-store' });
        if (res.ok) return decode(await res.arrayBuffer()) as ServerMessage;
        // 404: gone on the server (restarted, kept too long): trying again does not help
        if (res.status === 404) attempt = 3;
      } catch { /* network: again */ }
      if (attempt >= 3 || this.stopped) break;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
    console.error('[soma] a large message from the server could not be fetched, reloading');
    if (!this.stopped && this.role === 'main') { this.stop(); location.reload(); }
    return null;
  }

  private async answer(id: number, ch: string, args: unknown[]): Promise<void> {
    let reply: ClientMessage;
    try {
      const fn = this.requestHandlers.get(ch);
      if (!fn) throw new Error(`The page cannot do ${ch}.`);
      reply = { t: 'reply', id, ok: true, value: await fn(...args) };
    } catch (e) { reply = { t: 'reply', id, ok: false, error: e instanceof Error ? e.message : String(e) }; }
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encode(reply));
  }

  private stop(): void {
    this.stopped = true;
    if (this.watchdog) clearInterval(this.watchdog);
    this.ws?.close();
  }
}
