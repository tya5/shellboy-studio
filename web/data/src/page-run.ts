import { batch, signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel } from "./operations";
import type { ShellboyData, Handle, HintWatch } from "./store";
import { RetainedMap, retainedStringBytes } from "./retained-budget";
import type { Page } from "./protocol";
import type { Outcome, OpError } from "./errors";

type Load<T, H> = (cursor: string | undefined, cancel: Cancel) => Promise<Outcome<{ page: Page<T>; header?: H }>>;
type Section<T, H> = { items: readonly T[]; header?: H; cursor?: string; loading: boolean; loadingMore?: boolean; error?: OpError; capped?: boolean; complete?: boolean; loaded?: boolean };
/** A Thread ID (its hints), or a caller-owned hint source for a list that spans Threads. */
export type HintSource = string | ((notify: () => void) => Handle);

type PageSet = { scope: string; reusable: boolean; owner: ReturnType<ShellboyData["owner"]["peek"]>;
  generation: number; keys: Set<string>; dirty: boolean; watch?: Handle };

/** One visible section. Each hint rebuilds the loaded prefix before publishing it. */
export class PageRun<T, H = never> {
  private readonly stateSignal = signal<Section<T, H>>({ items: [], loading: false });
  readonly state: ReadonlySignal<Section<T, H>> = this.stateSignal;
  private session?: {
    load: Load<T, H>; set: PageSet; read?: Cancel; keys: string[]; rerun: boolean;
  };
  private scopes = new Map<string, PageSet>();
  private readonly retained: RetainedMap<string, { page: Page<T>; header?: H }>;
  private generation = 0;

  constructor(private readonly data: ShellboyData, private readonly key: (row: T) => string | number, private readonly invalidContinuation: string) {
    this.retained = new RetainedMap(data.retainedBudget, key => {
      const [scope] = JSON.parse(key) as [string];
      const set = this.scopes.get(scope);
      if (set?.keys.delete(key) && !set.keys.size && this.session?.set !== set) this.drop(set);
    });
  }

  private pageKey(set: PageSet, cursor?: string): string { return JSON.stringify([set.scope, set.generation, cursor]); }

  observe(hints: HintSource, load: Load<T, H>, scope = typeof hints === "string" ? hints : undefined): () => void {
    if (this.session) this.leave(this.session);
    const owner = this.data.owner.peek();
    const id = scope ?? `@${++this.generation}`;
    let set = this.scopes.get(id);
    if (set && set.owner !== owner) { this.drop(set); set = undefined; }
    set ??= { scope: id, reusable: scope !== undefined, owner, generation: ++this.generation, keys: new Set(), dirty: false };
    const saved = set;
    const notify = () => {
      if (this.session?.set !== saved) { this.drop(saved); return; }
      saved.dirty = true;
      if (this.session.read) this.session.rerun = true;
      else void this.read();
    };
    const watch = typeof hints === "string" ? this.data.watchHints(hints, notify) : hints(notify);
    saved.watch?.close();
    saved.watch = watch;
    this.scopes.set(id, saved);
    const session = this.session = { load, set: saved, keys: [], rerun: false };
    this.restore(session);
    return () => { if (this.session === session) this.leave(session); };
  }

  private restore(session: NonNullable<PageRun<T, H>["session"]>): void {
    const items: T[] = [];
    let cursor: string | undefined;
    let header: H | undefined;
    const keys = new Set<string>();
    do {
      const key = this.pageKey(session.set, cursor);
      const entry = this.retained.peek(key);
      if (!entry || keys.has(key)) break;
      if (!keys.size) header = entry.header;
      keys.add(key);
      this.retained.touch(key);
      for (const row of entry.page.items) items.push(row);
      cursor = entry.page.next_cursor;
    } while (cursor !== undefined);
    session.keys = [...keys];
    batch(() => {
      this.retained.select(keys);
      this.stateSignal.value = { items, header, cursor, loading: false, loaded: keys.size > 0, complete: keys.size > 0 && cursor === undefined };
    });
    if (!keys.size || session.set.dirty) void this.read();
  }

  close(): void {
    if (this.session) this.leave(this.session);
    for (const set of this.scopes.values()) this.drop(set);
  }

  private leave(session: NonNullable<PageRun<T, H>["session"]>): void {
    this.session = undefined;
    batch(() => {
      this.stateSignal.value = { items: [], loading: false };
      session.read?.cancel();
      this.retained.select(new Set());
      const { set } = session;
      if (!set.reusable || !set.watch || !set.keys.size || set.dirty || this.data.owner.peek() !== set.owner) this.drop(set);
      else if ("cool" in set.watch) (set.watch as HintWatch).cool();
    });
  }

  private drop(set: PageSet): void {
    this.scopes.delete(set.scope);
    set.watch?.close();
    for (const key of set.keys) this.retained.delete(key);
    set.keys.clear();
  }

  /** Append the next page; resolves when that read settles. */
  more(): Promise<void> {
    const { cursor, loading } = this.stateSignal.peek();
    return cursor !== undefined && !loading ? this.read(this.stateSignal.peek().capped && this.session?.set.dirty ? undefined : cursor) : Promise.resolve();
  }

  private async read(appendCursor?: string): Promise<void> {
    const session = this.session;
    if (!session || this.data.owner.peek() !== session.set.owner) return;
    session.read?.cancel();
    const cancel = new Cancel();
    session.read = cancel;
    const previous = this.stateSignal.peek();
    const generation = appendCursor === undefined ? ++this.generation : session.set.generation;
    this.stateSignal.value = { ...previous, loading: true,
      loadingMore: appendCursor !== undefined, error: undefined };
    const current = () => this.session === session && session.read === cancel && this.data.owner.peek() === session.set.owner;
    const items = appendCursor === undefined ? [] : [...previous.items];
    const ids = new Set(items.map(this.key));
    const cursors = new Set<string>();
    let cursor = appendCursor;
    const staged: typeof session.keys = [];
    const pins: (() => void)[] = [];
    const release = () => batch(() => {
      for (const key of staged.splice(0)) if (!session.set.keys.has(key)) this.retained.delete(key);
      for (const pin of pins.splice(0)) pin();
    });
    const removeCancel = cancel.add(release);
    let header = appendCursor === undefined ? undefined : previous.header;
    const pages = appendCursor === undefined ? Math.max(1, session.keys.length) : 1;
    const fail = (error: OpError, invalidateCursor: boolean) => {
      release();
      session.read = undefined;
      this.stateSignal.value = { ...previous, cursor: invalidateCursor ? undefined : previous.cursor, complete: false, loading: false, loadingMore: false, error };
      this.rerunIfNeeded(session);
    };
    try {
      for (let i = 0; i < pages; i++) {
        if (cursor !== undefined) cursors.add(cursor);
        const key = JSON.stringify([session.set.scope, generation, cursor]);
        const cached = this.retained.peek(key);
        const result = cached ? { ok: true as const, value: cached } : await session.load(cursor, cancel);
        if (!current()) return;
        if (!result.ok) {
          // A cancelled read is not a failure: keep what was shown, as it was.
          if (result.error.kind === "cancelled") { session.read = undefined; this.stateSignal.value = { ...previous, loading: false, loadingMore: false }; this.rerunIfNeeded(session); return; }
          // Only Core can invalidate the continuation of the retained cut.
          const expired = result.error.kind === "owner" && result.error.code === "cursor_expired";
          fail(result.error, expired);
          return;
        }
        const { page } = result.value;
        if (i === 0 && appendCursor === undefined) header = result.value.header;
        cursor = page.next_cursor;
        if ((cursor !== undefined && cursors.has(cursor)) || page.items.some(row => ids.has(this.key(row)))) {
          fail({ kind: "invalid_response", message: this.invalidContinuation }, false); return;
        }
        const bytes = 128 + retainedStringBytes(cursor ?? "")
          + (i === 0 && appendCursor === undefined && header !== undefined ? retainedStringBytes(JSON.stringify(header)) : 0)
          + page.items.reduce((total, row) => total + 96 + retainedStringBytes(JSON.stringify(row)) + retainedStringBytes(String(this.key(row))), 0);
        const pin = this.retained.pin(key);
        if (!cached && !this.retained.set(key, result.value, bytes)) {
          pin();
          release();
          session.read = undefined;
          this.stateSignal.value = { ...previous, capped: true, complete: false, loading: false, loadingMore: false,
            error: { kind: "busy", message: "Retained data budget is full" } };
          return;
        }
        staged.push(key);
        pins.push(pin);
        for (const row of page.items) { ids.add(this.key(row)); items.push(row); }
        if (cursor === undefined) break;
      }
      batch(() => {
        if (appendCursor === undefined) {
          for (const key of session.set.keys) this.retained.delete(key);
          session.set.keys.clear();
          session.keys.length = 0;
          session.set.generation = generation;
          session.set.dirty = session.rerun;
        }
        for (const key of staged.splice(0)) { session.keys.push(key); session.set.keys.add(key); }
        this.retained.select(new Set(session.keys));
        session.read = undefined;
        this.stateSignal.value = { items, ...(header === undefined ? {} : { header }), loading: false, loadingMore: false, loaded: true, cursor, capped: false, complete: cursor === undefined };
      });
      this.rerunIfNeeded(session);
    } finally { removeCancel(); release(); }
  }

  private rerunIfNeeded(session: NonNullable<PageRun<T, H>["session"]>): void {
    if (this.session !== session || !session.rerun) return;
    session.rerun = false;
    void this.read();
  }
}
