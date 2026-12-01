import { ReadLease } from "./read-cache";
import { computed, signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel } from "./operations";
import { type ShellboyData, type Handle } from "./store";
import type { Page } from "./protocol";
import type { Outcome, OpError } from "./errors";

type Load<T, H> = (cursor: string | undefined, cancel: Cancel, lease: ReadLease, refresh: boolean) => Promise<Outcome<{ page: Page<T>; header?: H }>>;
type Intent = "more" | "refresh" | "reconcile";
type Session<T, H> = { load: Load<T, H>; owner: ReturnType<ShellboyData["owner"]["peek"]>; watch?: Handle; read?: Cancel; displayed: ReadLease[]; pages: number; cursors: Set<string>; queued: boolean; explicit?: { intent: Intent; done: () => void } };
type Section<T, H> = { items: readonly T[]; header?: H; cursor?: string; loading: boolean; loadingMore?: boolean; refreshing?: boolean; error?: OpError; complete?: boolean; loaded?: boolean };
/** A Thread ID (its hints), or a caller-owned hint source for a list that spans Threads. */
export type HintSource = string | ((notify: () => void) => Handle);

/** One visible section. Each hint rebuilds the loaded prefix before publishing it. */
export class PageRun<T, H = never> {
  private readonly stateSignal = signal<Section<T, H>>({ items: [], loading: false });
  readonly state: ReadonlySignal<Section<T, H>> = this.stateSignal;
  /** True for a loaded cut whose current read ended without error or continuation work. */
  readonly settled = computed(() => {
    const state = this.state.value;
    return state.loaded === true && !state.loading && !state.loadingMore && !state.refreshing && !state.error;
  });
  /** True only for a successfully settled cut that reached the end of the list. */
  readonly complete = computed(() => this.state.value.complete === true);
  /** True only when this accepted cut is both settled and terminal. */
  readonly settledComplete = computed(() => {
    const state = this.state.value;
    return this.settled.value && state.complete === true && state.cursor === undefined;
  });
  private session?: Session<T, H>;

  constructor(private readonly data: ShellboyData, private readonly key: (row: T) => string | number, private readonly invalidContinuation: string) {}

  observe(hints: HintSource, load: Load<T, H>): () => void {
    this.close();
    const notify = () => {
      if (this.session !== session) return;
      this.hint();
    };
    const session: Session<T, H> = { load, owner: this.data.owner.peek(), displayed: [], pages: 1, cursors: new Set(), queued: false };
    session.watch = typeof hints === "string" ? this.data.watchHints(hints, notify) : hints(notify);
    this.session = session;
    void this.read();
    return () => { if (this.session === session) this.close(); };
  }

  close(): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    // Publish the empty scope before cancellation callbacks can observe the old rows.
    this.stateSignal.value = { items: [], loading: false };
    session.watch?.close();
    for (const lease of session.displayed) lease.close();
    session.read?.cancel();
    session.explicit?.done();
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
    const { cursor, loadingMore, refreshing } = this.stateSignal.peek();
    if (!session || session.explicit || loadingMore || refreshing || (intent === "more" && cursor === undefined)) return Promise.resolve();
    if (!session.read) return this.read(intent);
    return new Promise(done => {
      session.explicit = { intent, done };
      this.stateSignal.value = { ...this.stateSignal.peek(), loadingMore: intent === "more", refreshing: intent !== "more" && intent !== undefined };
    });
  }

  private async read(intent?: Intent): Promise<void> {
    const session = this.session;
    if (!session || this.data.owner.peek() !== session.owner) return;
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
    const current = () => this.session === session && session.read === cancel && this.data.owner.peek() === session.owner;
    const items = appendCursor === undefined ? [] : [...previous.items];
    const ids = new Set(items.map(this.key));
    const cursors = new Set(appendCursor === undefined ? [] : session.cursors);
    let cursor = appendCursor;
    let header = appendCursor === undefined ? undefined : previous.header;
    let readPages = 0;
    const pages = intent === undefined || intent === "reconcile" ? session.pages : 1;
    const fail = (error: OpError, invalidateCursor: boolean) => {
      this.stateSignal.value = { ...previous, cursor: invalidateCursor ? undefined : previous.cursor, complete: false, loading: false, loadingMore: false, refreshing: false, error };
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
      this.stateSignal.value = { items, header, loading: false, loadingMore: false, refreshing: false, loaded: true, cursor, complete: cursor === undefined };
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
