import type { NamedWatch } from "./named-request-cut";
// Transport adapter: the only module that knows about WebSocket. The Tauri IPC adapter
// of the desktop app implements the same `Transport` interface.
import { parseServerFrame, type ClientFrame, type ServerFrame } from "./protocol";

export type EnrolledChanges = { baseline: boolean; reset: boolean; reconcile: boolean; threadIds: readonly string[]; named?: { request: NamedWatch; result: unknown } };

/** What Studio's own words say this browser needs before it can connect (Studio issue 762). */
export type ConnectionRefusal = "token" | "signedOut";

export interface TransportHandlers {
  onEnrolledChanges?(changes: EnrolledChanges): void;
  onOpen(): void;
  onFrame(frame: ServerFrame): void;
  onClose(): void;
  /** Studio answered that it refuses this browser. Holds until `onOpen`. */
  onRefused(refusal: ConnectionRefusal): void;
  /** A frame that could not be decoded; reported, never dropped silently. `call` is the call it answered. */
  onInvalidFrame(reason: string, call?: number): void;
}

export interface Transport {
  /** Scoped grant admission must run for every query; display retention is not reuse. */
  readonly authorizeEachRead?: true;
  /** The route serves only the owner's flat Thread list (no roots read), so the sidebar stays flat. */
  readonly flatThreadList?: true;
  /** Begin connecting (and reconnecting) until `stop`. Calling twice is an error. */
  start(handlers: TransportHandlers): void;
  /** False when nothing was sent (not open). True means handed to the socket. */
  send(frame: ClientFrame): boolean;
  stop(): void;
}

/** The subset of the browser WebSocket used here (property handlers, like the browser). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

export interface TimerApi {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/** What came back to the question why an attempt did not open; undefined when the read failed. */
export type WhyReply = { status: number; words: string } | undefined;
/** Asks over HTTP, where the browser shows the answer a WebSocket hides. Only reads; the transport decides what a reply means. */
export type AskWhy = (signal: AbortSignal, reply: (reply: WhyReply) => void) => void;

export interface WebSocketTransportOptions {
  url: string | (() => string);
  createSocket?: (url: string) => SocketLike;
  /** Only the page's own connection asks; without it a failed attempt says nothing more. */
  askWhy?: AskWhy;
  timers?: TimerApi;
  /** Reconnect delay doubles from `initialMs` to `maxMs` (limits, not latency claims). */
  backoff?: { initialMs: number; maxMs: number };
}

const OPEN = 1;
/** A question without an answer ends here, so the next attempt that does not open can ask again. */
const QUESTION_MS = 10000;

interface BrowserGlobals {
  WebSocket?: new (url: string) => SocketLike;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (h: unknown) => void;
  location?: { protocol: string; host: string };
}
const g = globalThis as unknown as BrowserGlobals;

const browserTimers: TimerApi = { set: (fn, ms) => g.setTimeout?.(fn, ms), clear: h => g.clearTimeout?.(h) };

export class Reconnect {
  private pending?: { handle?: unknown };
  private delay: number;

  constructor(readonly timers: TimerApi = browserTimers,
    private readonly bounds = { initialMs: 1000, maxMs: 10000 }) {
    this.delay = bounds.initialMs;
  }

  cancel(): void {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) this.timers.clear(pending.handle);
  }

  reset(): void {
    this.cancel();
    this.delay = this.bounds.initialMs;
  }

  schedule(attempt: () => void): void {
    if (this.pending) return;
    const ticket: { handle?: unknown } = {};
    this.pending = ticket;
    const wait = this.delay;
    this.delay = Math.min(wait * 2, this.bounds.maxMs);
    ticket.handle = this.timers.set(() => {
      if (this.pending !== ticket) return;
      this.pending = undefined;
      attempt();
    }, wait);
  }
}

/** `ws(s)://<host>/ws` for the page that served the app. Browser-only helper. */
export function defaultBridgeUrl(): string {
  if (!g.location) throw new Error("no location: pass an explicit bridge url");
  return `${g.location.protocol === "https:" ? "wss" : "ws"}://${g.location.host}/ws`;
}

export class WebSocketTransport implements Transport {
  private handlers: TransportHandlers | undefined;
  private socket: SocketLike | undefined;
  private readonly reconnect: Reconnect;
  private stopped = false;
  /** The one open question why an attempt did not open. It lives on while later attempts start. */
  private question: { abort: AbortController; deadline: unknown } | undefined;
  constructor(private readonly opts: WebSocketTransportOptions) {
    this.reconnect = new Reconnect(opts.timers, opts.backoff);
  }

  start(handlers: TransportHandlers): void {
    if (this.handlers) throw new Error("transport already started");
    this.handlers = handlers;
    this.stopped = false;
    this.reconnect.reset();
    this.connect();
  }

  send(frame: ClientFrame): boolean {
    if (!this.socket || this.socket.readyState !== OPEN) return false;
    this.socket.send(JSON.stringify(frame));
    return true;
  }

  stop(): void {
    this.stopped = true;
    this.reconnect.reset();
    this.dropQuestion();
    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
      this.handlers?.onClose();
    }
    this.handlers = undefined;
  }

  private ask(): void {
    const { askWhy, timers = browserTimers } = this.opts;
    if (!askWhy || this.question) return;
    const abort = new AbortController();
    const question = { abort, deadline: timers.set(() => { if (this.question === question) this.dropQuestion(); }, QUESTION_MS) };
    this.question = question;
    askWhy(abort.signal, reply => {
      if (this.question !== question) return;
      this.retireQuestion();
      // Only Studio's own words count: any other answer (a proxy's sign-in page, a redirect, 5xx) says nothing.
      const refusal = reply?.status !== 401 ? undefined : reply.words === "no session" ? "token" : reply.words === "signed_out" ? "signedOut" : undefined;
      if (refusal) this.handlers?.onRefused(refusal);
    });
  }

  private retireQuestion(): typeof this.question {
    const question = this.question;
    this.question = undefined;
    if (question) (this.opts.timers ?? browserTimers).clear(question.deadline);
    return question;
  }

  /** Retire it unanswered. */
  private dropQuestion(): void {
    this.retireQuestion()?.abort.abort();
  }

  private connect(): void {
    const { url, createSocket } = this.opts;
    const target = typeof url === "function" ? url() : url;
    const socket = createSocket
      ? createSocket(target)
      : (() => {
          if (!g.WebSocket) throw new Error("no WebSocket: pass createSocket");
          return new g.WebSocket(target);
        })();
    this.socket = socket;
    let opened = false;
    socket.onopen = () => {
      if (this.stopped || this.socket !== socket) return;
      opened = true;
      this.reconnect.reset();
      this.dropQuestion();
      this.handlers?.onOpen();
    };
    let quarantined = false;
    socket.onmessage = (event) => {
      if (quarantined || this.stopped || this.socket !== socket) return;
      if (typeof event.data !== "string") {
        this.handlers?.onInvalidFrame("binary frame");
        return;
      }
      const parsed = parseServerFrame(event.data);
      if (parsed.ok) this.handlers?.onFrame(parsed.frame);
      else if (parsed.code === "frame_too_large") {
        // Quarantine this generation before invoking an observer that can reenter.
        quarantined = true;
        socket.onmessage = null;
        try {
          this.handlers?.onInvalidFrame(parsed.reason);
        } finally {
          // A callback may stop/restart or replace the current socket.
          if (!this.stopped && this.socket === socket) {
            const close = socket.onclose;
            socket.onmessage = null;
            try { socket.close(); } finally { close?.(); }
          }
        }
      } else this.handlers?.onInvalidFrame(parsed.reason, parsed.call);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      try {
        this.handlers?.onClose();
      } finally {
        if (!this.stopped && this.socket === undefined) {
          if (!opened) this.ask();
          this.reconnect.schedule(() => {
            if (!this.stopped && this.socket === undefined) this.connect();
          });
        }
      }
    };
    socket.onerror = () => {
      // `close` follows an error; reconnection is driven from there.
    };
  }
}
