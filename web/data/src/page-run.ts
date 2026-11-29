import { ReadLease } from "./read-cache";
import { signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel } from "./operations";
import { type ShellboyData, type Handle } from "./store";
import type { Page } from "./protocol";
import type { Outcome, OpError } from "./errors";

type Load<T, H> = (cursor: string | undefined, cancel: Cancel, lease: ReadLease) => Promise<Outcome<{ page: Page<T>; header?: H }>>;
type Section<T, H> = { items: readonly T[]; header?: H; cursor?: string; loading: boolean; loadingMore?: boolean; error?: OpError; complete?: boolean; loaded?: boolean };
/** A Thread ID (its hints), or a caller-owned hint source for a list that spans Threads. */
export type HintSource = string | ((notify: () => void) => Handle);

/** One visible section. Each hint rebuilds the loaded prefix before publishing it. */
export class PageRun<T, H = never> {
  private readonly stateSignal = signal<Section<T, H>>({ items: [], loading: false });
  readonly state: ReadonlySignal<Section<T, H>> = this.stateSignal;
  private session?: { load: Load<T, H>; owner: ReturnType<ShellboyData["owner"]["peek"]>; watch?: Handle; read?: Cancel; displayed: ReadLease[]; pages: number; queued: boolean; more?: () => void };

  constructor(private readonly data: ShellboyData, private readonly key: (row: T) => string | number, private readonly invalidContinuation: string) {}

  observe(hints: HintSource, load: Load<T, H>): () => void {
    this.close();
    const notify = () => {
      if (this.session !== session) return;
      if (session.read) session.queued = true;
      else void this.read();
    };
    const watch = typeof hints === "string" ? this.data.watchHints(hints, notify) : hints(notify);
    const session: { load: Load<T, H>; owner: ReturnType<ShellboyData["owner"]["peek"]>; watch?: Handle; read?: Cancel; displayed: ReadLease[]; pages: number; queued: boolean; more?: () => void } = { load, owner: this.data.owner.peek(), watch, displayed: [], pages: 1, queued: false };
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
    session.more?.();
  }

  /** Append the next page; resolves when that read settles. */
  more(): Promise<void> {
    const session = this.session;
    const { cursor } = this.stateSignal.peek();
    if (!session || cursor === undefined || session.more) return Promise.resolve();
    if (!session.read) return this.read(cursor);
    return new Promise(resolve => { session.more = resolve; });
  }

  private async read(appendCursor?: string): Promise<void> {
    const session = this.session;
    if (!session || this.data.owner.peek() !== session.owner) return;
    session.read?.cancel();
    const cancel = new Cancel();
    session.read = cancel;
    const lease = new ReadLease();
    const off = cancel.add(() => lease.close());
    const previous = this.stateSignal.peek();
    // Transport activity can gate operations, but must never mark the display stale.
    this.stateSignal.value = { ...previous, loading: true, loadingMore: appendCursor !== undefined };
    const current = () => this.session === session && session.read === cancel && this.data.owner.peek() === session.owner;
    const items = appendCursor === undefined ? [] : [...previous.items];
    const ids = new Set(items.map(this.key));
    const cursors = new Set<string>();
    let cursor = appendCursor;
    let header = appendCursor === undefined ? undefined : previous.header;
    let readPages = 0;
    const pages = appendCursor === undefined ? session.pages : 1;
    const fail = (error: OpError, invalidateCursor: boolean) => {
      session.read = undefined;
      this.stateSignal.value = { ...previous, cursor: invalidateCursor ? undefined : previous.cursor, complete: false, loading: false, loadingMore: false, error };
      lease.close();
    };
    let settled = false;
    try {
      for (let i = 0; i < pages; i++) {
        if (cursor !== undefined) cursors.add(cursor);
        const result = await session.load(cursor, cancel, lease);
        if (!current()) return;
        if (!result.ok) {
          // A cancelled read is not a failure: keep what was shown, as it was.
          if (result.error.kind === "cancelled") { session.read = undefined; this.stateSignal.value = { ...previous, loading: false, loadingMore: false }; lease.close(); return; }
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
      session.read = undefined;
      session.pages = appendCursor === undefined ? readPages : session.pages + readPages;
      const replaced = appendCursor === undefined ? session.displayed.splice(0) : [];
      session.displayed.push(lease);
      this.stateSignal.value = { items, header, loading: false, loadingMore: false, loaded: true, cursor, complete: cursor === undefined };
      for (const old of replaced) old.close();
      settled = true;
    } finally {
      off();
      if (!session.displayed.includes(lease)) lease.close();
      if (this.session === session && !session.read) {
        // A cancelled replacement has no new cut. After a successful one,
        // serve the explicit continuation before processing coalesced hints.
        if (session.more && (settled || !session.queued)) {
          const done = session.more;
          session.more = undefined;
          const { cursor } = this.stateSignal.peek();
          if (cursor !== undefined) void this.read(cursor).finally(done);
          else done();
        }
        if (session.queued && !session.read) { session.queued = false; void this.read(); }
      }
    }
  }
}
