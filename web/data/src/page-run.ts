import { batch, signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel } from "./operations";
import type { ShellboyData, Handle, HintWatch } from "./store";
import { RetainedMap, retainedStringBytes } from "./retained-budget";
import { readPages, type PageStep } from "./page-reader";
import type { Page } from "./protocol";
import type { Outcome, OpError } from "./errors";

type Load<T, H> = (cursor: string | undefined, cancel: Cancel) => Promise<Outcome<{ page: Page<T>; header?: H }>>;
type Section<T, H> = { items: readonly T[]; header?: H; cursor?: string; loading: boolean; loadingMore?: boolean; error?: OpError; capped?: boolean; complete?: boolean; loaded?: boolean };
/** A Thread ID (its hints), or a caller-owned hint source for a list that spans Threads. */
export type HintSource = string | ((notify: () => void) => Handle);

type PageSet = { scope: string; reusable: boolean; owner: ReturnType<ShellboyData["owner"]["peek"]>;
  generation: number; depth: number; keys: Set<string>; dirty: boolean; watch?: Handle };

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

  private pageKey(set: PageSet, cursor: string | undefined, generation: number): string { return JSON.stringify([set.scope, generation, cursor]); }

  observe(hints: HintSource, load: Load<T, H>, scope = typeof hints === "string" ? hints : undefined): () => void {
    if (this.session) this.leave(this.session);
    const owner = this.data.owner.peek();
    const id = scope ?? `@${++this.generation}`;
    let set = this.scopes.get(id);
    if (set && set.owner !== owner) { this.drop(set); set = undefined; }
    set ??= { scope: id, reusable: scope !== undefined, owner, generation: ++this.generation, depth: 1, keys: new Set(), dirty: false };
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
    void this.read();
    return () => { if (this.session === session) this.leave(session); };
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
    const { set } = session;
    const replace = appendCursor === undefined && set.dirty;
    const generation = replace ? ++this.generation : set.generation;
    this.stateSignal.value = { ...previous, loading: true,
      loadingMore: appendCursor !== undefined, error: undefined };
    const current = () => this.session === session && session.read === cancel && this.data.owner.peek() === session.set.owner;
    const items = appendCursor === undefined ? [] : [...previous.items];
    const ids = new Set(items.map(this.key));
    const staged: typeof session.keys = [];
    const pins: (() => void)[] = [];
    const release = () => batch(() => {
      for (const key of staged.splice(0)) if (!session.set.keys.has(key)) this.retained.delete(key);
      for (const pin of pins.splice(0)) pin();
    });
    const removeCancel = cancel.add(release);
    let header = appendCursor === undefined ? undefined : previous.header;
    const pages = appendCursor === undefined ? set.depth : 1;
    const fail = (error: OpError, invalidateCursor: boolean) => {
      release();
      session.read = undefined;
      this.stateSignal.value = { ...previous, cursor: invalidateCursor ? undefined : previous.cursor, complete: false, loading: false, loadingMore: false, error };
      this.rerunIfNeeded(session);
    };
    const publish = (error: OpError | undefined, next: string | undefined) => batch(() => {
      if (replace) {
        for (const key of set.keys) this.retained.delete(key);
        set.keys.clear();
        set.generation = generation;
        set.dirty = session.rerun;
      }
      if (appendCursor === undefined) session.keys.length = 0;
      for (const key of staged.splice(0)) { session.keys.push(key); set.keys.add(key); }
      set.depth = Math.max(set.depth, session.keys.length);
      this.retained.select(new Set(session.keys));
      session.read = undefined;
      this.stateSignal.value = { items, header, loading: false, loadingMore: false, loaded: true, cursor: next, capped: !!error, complete: !error && next === undefined, error };
    });
    try {
      const invalid: OpError = { kind: "invalid_response", message: this.invalidContinuation };
      const read = readPages(appendCursor, pages, (input, i) => {
        const key = this.pageKey(set, input, generation);
        const cached = this.retained.peek(key);
        const admit = (result: Outcome<{ page: Page<T>; header?: H }>): PageStep<string> => {
          if (!current()) return { kind: "cancelled" };
          if (!result.ok) return result.error.kind === "cancelled" ? { kind: "cancelled" } : { kind: "failed", error: result.error };
          const { page } = result.value;
          if (page.items.some(row => ids.has(this.key(row)))) return { kind: "failed", error: invalid };
          const bytes = 128 + retainedStringBytes(page.next_cursor ?? "")
            + (result.value.header === undefined ? 0 : retainedStringBytes(JSON.stringify(result.value.header)))
            + page.items.reduce((total, row) => total + 96 + retainedStringBytes(JSON.stringify(row)) + retainedStringBytes(String(this.key(row))), 0);
          const pin = this.retained.pin(key);
          if (!cached && !this.retained.set(key, result.value, bytes)) { pin(); return { kind: "pressure" }; }
          if (i === 0 && appendCursor === undefined) header = result.value.header;
          staged.push(key);
          pins.push(pin);
          for (const row of page.items) { ids.add(this.key(row)); items.push(row); }
          return { kind: "admitted", next: page.next_cursor };
        };
        return cached ? admit({ ok: true, value: cached }) : session.load(input, cancel).then(admit);
      }, invalid);
      const result = "kind" in read ? read : await read;
      if (!current()) return;
      if (session.rerun && result.kind === "prefix" && result.pressure) {
        release();
        session.read = undefined;
        this.rerunIfNeeded(session);
        return;
      }
      if (result.kind === "failed") {
        fail(result.error, result.error.kind === "owner" && result.error.code === "cursor_expired");
        return;
      }
      session.read = undefined;
      if (result.kind === "cancelled") this.stateSignal.value = { ...previous, loading: false, loadingMore: false };
      else {
        const error = result.pressure ? { kind: "busy" as const, message: "Retained data budget is full" } : undefined;
        if (error && !result.length) this.stateSignal.value = { ...previous, capped: true, complete: false, loading: false, loadingMore: false, error };
        else publish(error, result.next);
      }
      this.rerunIfNeeded(session);
    } finally { removeCancel(); release(); }
  }

  private rerunIfNeeded(session: NonNullable<PageRun<T, H>["session"]>): void {
    if (this.session !== session || !session.rerun) return;
    session.rerun = false;
    void this.read();
  }
}
