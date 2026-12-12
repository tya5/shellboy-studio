import { type BoundThread, type ThreadContext } from "./owner-context";
import { ReadLease } from "./read-cache";
import { batch, signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel } from "./operations";
import { type ShellboyData, type Handle } from "./store";
import type { Page } from "./protocol";
import type { Outcome, OpError } from "./errors";

type Load<T, H> = (cursor: string | undefined, cancel: Cancel, lease: ReadLease, refresh: boolean) => Promise<Outcome<{ page: Page<T>; header?: H }>>;
type Intent = "more" | "refresh" | "reconcile";
type Session<T, H> = { context?: ThreadContext; load: Load<T, H>; owner: ReturnType<ShellboyData["owner"]["peek"]>; watch?: Handle; stopTransport?: () => void; resumable?: boolean; read?: Cancel; displayed: ReadLease[]; pages: number; cursors: Set<string>; queued: boolean; refs?: number; explicit?: { intent: Intent; done: () => void } };
type Section<T, H> = { context?: ThreadContext; items: readonly T[]; header?: H; cursor?: string; loading: boolean; loadingMore?: boolean; refreshing?: boolean; error?: OpError; complete?: boolean; loaded?: boolean; transportReady?: boolean };
/** The same admission rule backs the visible continuation and its request. */
export function pageContinuationBlock(page: Pick<Section<unknown, unknown>, "transportReady" | "loadingMore" | "refreshing">) {
  if (page.transportReady === false) return "unavailable";
  if (page.loadingMore || page.refreshing) return "busy";
}

/** A qualified Thread or an owner-wide hint source. */
export type HintSource = ThreadContext | ((notify: () => void) => Handle);

/** One visible section. Each hint rebuilds the loaded prefix before publishing it. */
export class PageRun<T, H = never> {
  private readonly stateSignal = signal<Section<T, H>>({ items: [], loading: false });
  /** Rows, header and completeness belong to the last accepted cut, not the current read. */
  readonly state: ReadonlySignal<Section<T, H>> = this.stateSignal;
  private session?: Session<T, H>;

  constructor(private readonly data: ShellboyData, private readonly key: (row: T) => string | number,
    private readonly invalidContinuation: string, private readonly onAccepted?: (cut: Section<T, H>) => void) {}

  observe(hints: HintSource, load: Load<T, H>): () => void {
    if (typeof hints === "function") return this.observeBound(hints, load);
    return this.data.binding.thread(hints, thread => this.observeBound(thread, load), () => {
      throw new Error("Page observer requires its Thread owner");
    });
  }

  /** Identical reads on a Thread entry share one retained cut and one hint subscription. */
  share(context: ThreadContext, load: Load<T, H>, observeHints = true, transport: "session" | "retain-on-disconnect" = "session"): () => void {
    const resumable = transport === "retain-on-disconnect";
    return this.data.binding.thread(context, thread => {
      let session = this.session;
      if (!session?.refs || (!session.resumable && session.owner !== this.data.owner.peek()) || session.context?.threadId !== thread.threadId) {
        this.observeBound(thread, load, observeHints, resumable);
        session = this.session!;
        session.refs = 0;
      }
      session.refs++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (this.session === session && --session.refs! === 0) this.close();
      };
    }, () => { throw new Error("Page observer requires its Thread owner"); });
  }

  private observeBound(hints: BoundThread | ((notify: () => void) => Handle), load: Load<T, H>, observeHints = true, resumable = false): () => void {
    this.close();
    const context = typeof hints === "function" ? undefined : hints;
    const notify = (kind?: "owner" | "data") => {
      if (this.session !== session || (resumable && kind === "owner")) return;
      this.hint();
    };
    const session: Session<T, H> = { context, load, owner: this.data.owner.peek(), displayed: [], pages: 1, cursors: new Set(), queued: false, resumable };
    session.watch = typeof hints === "function" ? hints(notify) : observeHints ? this.data.watchHints(hints.threadId, notify) : undefined;
    this.session = session;
    if (resumable) {
      session.stopTransport = this.data.observePageTransport(event => {
        if (this.session !== session) return;
        this.cancelTransport(session);
        const transportReady = event !== "unavailable";
        if (event === "owner-replaced") {
          for (const lease of session.displayed.splice(0)) lease.close();
          session.cursors.clear();
          session.pages = 1;
          this.stateSignal.value = { context, items: [], loading: false, transportReady: true };
        } else {
          this.stateSignal.value = { ...this.stateSignal.peek(), transportReady };
        }
        if (transportReady) void this.read();
      });
    } else void this.read();
    return () => { if (this.session === session) this.close(); };
  }

  close(): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    // Publish the empty scope before cancellation callbacks can observe the old rows.
    this.stateSignal.value = { items: [], loading: false };
    session.stopTransport?.();
    session.watch?.close();
    for (const lease of session.displayed) lease.close();
    this.cancelTransport(session);
  }

  private cancelTransport(session: Session<T, H>): void {
    const { read, explicit } = session;
    session.read = undefined;
    session.explicit = undefined;
    session.queued = false;
    read?.cancel();
    explicit?.done();
    if (this.session === session && (read || explicit)) {
      this.stateSignal.value = { ...this.stateSignal.peek(), loading: false, loadingMore: false, refreshing: false };
    }
  }

  private hint(): void {
    if (!this.session) return;
    if (this.session.read) this.session.queued = true;
    else void this.read();
  }

  /** Rebuild after an acknowledged mutation, keeping explicit controls busy until it settles. */
  reconcile(): void {
    if (this.session?.explicit || this.stateSignal.peek().loadingMore || this.stateSignal.peek().refreshing) this.hint();
    else void this.request("reconcile");
  }

  more(): Promise<void> { return this.request("more"); }
  refresh(): Promise<void> { return this.request("refresh"); }

  private request(intent: Intent): Promise<void> {
    const session = this.session;
    const page = this.stateSignal.peek();
    if (!session || pageContinuationBlock(page) || (intent === "more" && page.cursor === undefined)) return Promise.resolve();
    if (!session.read) return this.read(intent);
    return new Promise(done => {
      session.explicit = { intent, done };
      this.stateSignal.value = { ...this.stateSignal.peek(), loadingMore: intent === "more", refreshing: intent !== "more" && intent !== undefined };
    });
  }

  private async read(intent?: Intent): Promise<void> {
    const session = this.session;
    if (!session || (session.resumable ? this.stateSignal.peek().transportReady !== true : this.data.owner.peek() !== session.owner)) return;
    if (session.read) return;
    const previous = this.stateSignal.peek();
    const appendCursor = intent === "more" ? previous.cursor : undefined;
    if (intent === "more" && appendCursor === undefined) return;
    const cancel = new Cancel();
    session.read = cancel;
    const lease = new ReadLease(true);
    const off = cancel.add(() => lease.close());
    // Transport activity can gate operations, but must never mark the display stale.
    this.stateSignal.value = { ...previous, loading: true, loadingMore: intent === "more", refreshing: intent !== "more" && intent !== undefined };
    const current = () => this.session === session && session.read === cancel && (session.resumable || this.data.owner.peek() === session.owner);
    const items = appendCursor === undefined ? [] : [...previous.items];
    const ids = new Set(items.map(this.key));
    const cursors = new Set(appendCursor === undefined ? [] : session.cursors);
    let cursor = appendCursor;
    let header = appendCursor === undefined ? undefined : previous.header;
    let readPages = 0;
    const pages = intent === undefined || intent === "reconcile" ? session.pages : 1;
    const fail = (error: OpError, invalidateCursor: boolean) => {
      this.stateSignal.value = { ...previous, cursor: invalidateCursor ? undefined : previous.cursor, loading: false, loadingMore: false, refreshing: false, error };
      lease.close();
    };
    try {
      for (let i = 0; i < pages; i++) {
        if (cursor !== undefined) cursors.add(cursor);
        const result = await session.load(cursor, cancel, lease, intent === "refresh");
        if (!current()) return;
        if (!result.ok) {
          // A cancelled read is not a failure: keep what was shown, as it was.
          if (result.error.kind === "cancelled") { this.stateSignal.value = { ...previous, loading: false, loadingMore: false, refreshing: false }; lease.close(); return; }
          // Only Core can invalidate the continuation of the retained cut.
          const expired = result.error.kind === "owner" && result.error.code === "cursor_expired";
          fail(result.error, expired);
          return;
        }
        readPages++;
        const { page } = result.value;
        if (i === 0 && appendCursor === undefined) header = result.value.header;
        cursor = page.next_cursor;
        if ((cursor !== undefined && cursors.has(cursor)) || page.items.some(row => ids.has(this.key(row)))) {
          fail({ kind: "invalid_response", message: this.invalidContinuation }, false); return;
        }
        for (const row of page.items) { ids.add(this.key(row)); items.push(row); }
        if (cursor === undefined) break;
      }
      session.cursors = cursors;
      session.pages = appendCursor === undefined ? readPages : session.pages + readPages;
      const replaced = appendCursor === undefined ? session.displayed.splice(0) : [];
      session.displayed.push(lease);
      batch(() => {
        this.stateSignal.value = { ...(session.context && { context: session.context }), items, header, loading: false, loadingMore: false, refreshing: false, loaded: true, ...(session.resumable && { transportReady: previous.transportReady }), cursor, complete: cursor === undefined };
        this.onAccepted?.(this.stateSignal.peek());
      });
      for (const old of replaced) old.close();
    } finally {
      off();
      if (!session.displayed.includes(lease)) lease.close();
      if (current()) {
        session.read = undefined;
        // A queued action uses the cut that survived this read, before any hint.
        if (session.explicit) {
          const { intent, done } = session.explicit;
          session.explicit = undefined;
          void this.read(intent).finally(done);
        }
        if (session.queued && !session.read) { session.queued = false; void this.read(); }
      }
    }
  }
}
