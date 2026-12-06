import { batch, computed, signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type ArchiveResult, type Operations, type Outcome, type ThreadSize } from "../../data/src";

export type LargeThreadRow = { thread_id: string; title: string; archived: boolean };

export function largeThreadArchivePublication(rows: ReadonlyMap<string, LargeThreadRow>, id: string, result: Outcome<ArchiveResult>) {
  const row = rows.get(id);
  if (!result.ok) {
    const missing = result.error.kind === "owner" && result.error.code === "thread_not_found";
    const next = missing ? new Map(rows) : undefined;
    next?.delete(id);
    return { rows: next ?? rows, error: result.error.message, missing, archived: false };
  }
  const { archived, already } = result.value;
  if (!(Array.isArray(archived) && archived.includes(id)) && !(Array.isArray(already) && already.includes(id))) return;
  return { rows: !row || row.archived ? rows : new Map(rows).set(id, { ...row, archived: true }), error: undefined, missing: false, archived: true };
}

export class LargeThreadReview {
  readonly rows = signal<ReadonlyMap<string, LargeThreadRow>>(new Map());
  readonly cursor = signal<string>();
  readonly loading = signal(false);
  readonly listError = signal<string>();
  readonly stale = signal(false);
  readonly unreadable = signal<ReadonlySet<string>>(new Set());
  readonly sizes = signal<ReadonlyMap<string, ThreadSize>>(new Map());
  private readonly selectionIntent = signal<ReadonlySet<string>>(new Set());
  readonly selected = computed(() => new Set([...this.selectionIntent.value].filter(id => this.rows.value.has(id))));
  readonly pending = signal<{ threadId?: string; name?: string; stopping?: boolean; finishBeforeStop?: boolean }>();
  readonly error = signal<string>();
  private readonly loaded = signal(false);
  readonly hasSnapshot: ReadonlySignal<boolean> = this.loaded;
  readonly complete = computed(() => this.loaded.value && !this.cursor.value && !this.stale.value && this.rows.value.size === this.sizes.value.size);
  private awaitingRefresh = new Map<string, ThreadSize>();
  private actionsDuringPage?: Map<string, "missing" | "archived">;
  private readonly visitedCursors = new Set<string>();
  private attempt?: ReturnType<Operations["threadSize"]>;
  private readonly reads = new Cancel();

  constructor(private readonly ops: Pick<Operations, "threadSize" | "threadList">,
              private readonly hint: ReadonlySignal<number>, private readonly instance: string,
              private readonly epoch: string, private readonly current: () => boolean) {
    let known = hint.peek();
    this.reads.add(hint.subscribe(next => {
      if (known !== next) { known = next; this.stale.value = true; }
    }));
  }

  private live() { return !this.reads.cancelled && this.current(); }
  retire() {
    this.stop();
    this.reads.cancel();
    this.awaitingRefresh.clear();
  }
  stop() {
    const pending = this.pending.peek();
    if (!pending || pending.stopping) return;
    this.pending.value = { ...pending, stopping: true };
    const attempt = this.attempt;
    void attempt?.stop()?.then(result => {
      if (!result.ok && this.live() && this.attempt === attempt)
        this.pending.value = { ...pending, stopping: true, finishBeforeStop: true };
    });
  }
  select(id: string, checked: boolean) {
    if (!this.rows.peek().has(id)) return;
    const ids = new Set(this.selectionIntent.peek());
    if (checked) ids.add(id); else ids.delete(id);
    this.selectionIntent.value = ids;
  }
  remove(id: string, publishedRows?: ReadonlyMap<string, LargeThreadRow>) {
    if (!this.live()) return;
    this.awaitingRefresh.delete(id);
    this.actionsDuringPage?.set(id, "missing");
    batch(() => {
      if (publishedRows) this.rows.value = publishedRows;
      else if (this.rows.peek().has(id)) {
        const rows = new Map(this.rows.peek());
        rows.delete(id);
        this.rows.value = rows;
      }
      const sizes = new Map(this.sizes.peek());
      if (sizes.delete(id)) this.sizes.value = sizes;
      const unreadable = new Set(this.unreadable.peek());
      if (unreadable.delete(id)) this.unreadable.value = unreadable;
      const selected = new Set(this.selectionIntent.peek());
      if (selected.delete(id)) this.selectionIntent.value = selected;
    });
  }

  settleArchive(id: string, result: Outcome<ArchiveResult>) {
    if (!this.live()) return;
    const publication = largeThreadArchivePublication(this.rows.peek(), id, result);
    if (!publication) return;
    batch(() => {
      this.error.value = publication.error;
      if (publication.missing) this.remove(id, publication.rows);
      else if (publication.archived) this.archived(id, publication.rows);
    });
  }

  archived(id: string, publishedRows?: ReadonlyMap<string, LargeThreadRow>) {
    if (!this.live()) return;
    if (this.actionsDuringPage?.get(id) !== "missing") this.actionsDuringPage?.set(id, "archived");
    const row = this.rows.peek().get(id);
    if (publishedRows) this.rows.value = publishedRows;
    else if (row && !row.archived) this.rows.value = new Map(this.rows.peek()).set(id, { ...row, archived: true });
  }

  consultFacts() {
    if (!this.live() || !this.loaded.peek()) return;
    const sizes = this.sizes.peek(), unreadable = this.unreadable.peek();
    return {
      stale: this.stale.peek(), complete: this.complete.peek(), more: !!this.cursor.peek(),
      rows: [...this.rows.peek().keys()].map(id => ({ id, observation: sizes.get(id), unreadable: unreadable.has(id) })),
    };
  }

  refresh() { if (!this.pending.peek()) return this.page(true); }
  more() { if (!this.pending.peek() && this.cursor.peek()) return this.page(false); }

  private async page(first: boolean): Promise<readonly string[] | undefined> {
    if (!this.live() || this.loading.peek()) return;
    const cursor = first ? undefined : this.cursor.peek();
    const startedAt = this.hint.peek();
    const actions = this.actionsDuringPage = new Map<string, "missing" | "archived">();
    this.loading.value = true;
    this.listError.value = undefined;
    try {
      const out = await this.ops.threadList({ archived: "include", order: "created", limit: 50,
        ...(cursor ? { cursor } : {}) }, { selectedInstance: this.instance, cancel: this.reads });
      if (!this.live()) return;
      if (!out.ok) {
        if (out.error.kind !== "cancelled") this.listError.value = out.error.message;
        return;
      }
      const { items, next_cursor: next } = out.value;
      if (next && (next === cursor || !first && this.visitedCursors.has(next))) {
        this.listError.value = "Core returned a repeated Thread list cursor.";
        return;
      }
      const stale = startedAt !== this.hint.peek() || !first && this.stale.peek();
      if (first) {
        this.visitedCursors.clear();
        for (const [id, size] of this.sizes.peek()) this.awaitingRefresh.set(id, size);
      }
      if (next) this.visitedCursors.add(next);
      const rows = first ? new Map<string, LargeThreadRow>() : new Map(this.rows.peek());
      const sizes = first ? new Map<string, ThreadSize>() : new Map(this.sizes.peek());
      const ids: string[] = [];
      for (const item of items) {
        const action = actions.get(item.thread_id);
        if (action === "missing") continue;
        if (!rows.has(item.thread_id)) ids.push(item.thread_id);
        rows.set(item.thread_id, { thread_id: item.thread_id, title: item.title, archived: action === "archived" || !!item.archived_at });
        const size = this.awaitingRefresh.get(item.thread_id);
        if (size) { sizes.set(item.thread_id, size); this.awaitingRefresh.delete(item.thread_id); }
      }
      if (!next && !stale) this.awaitingRefresh.clear();
      batch(() => {
        this.rows.value = rows;
        this.sizes.value = sizes;
        this.cursor.value = next;
        this.loaded.value = true;
        if (!next && !stale) this.selectionIntent.value = new Set([...this.selectionIntent.peek()].filter(id => rows.has(id)));
        if (first) {
          this.unreadable.value = new Set();
          this.stale.value = stale;
        }
      });
      return ids;
    } finally { this.actionsDuringPage = undefined; this.loading.value = false; }
  }

  async measure(all: boolean): Promise<void> {
    if (this.pending.peek() || this.loading.peek() || !this.live()) return;
    let ids: readonly string[] = [...this.rows.peek().keys()].filter(id => all || this.selected.peek().has(id));
    if (!ids.length && !(all && this.cursor.peek())) return;
    const active = () => this.live() && !this.pending.peek()?.stopping;
    this.error.value = undefined;
    this.pending.value = {};
    try {
      while (active()) {
        for (const id of ids) {
          if (!active()) return;
          const row = this.rows.peek().get(id);
          if (!row) continue;
          this.pending.value = { threadId: id, name: row.title || id };
          const attempt = this.attempt = this.ops.threadSize(id, this.instance, this.epoch, this.reads);
          const result = await attempt.promise;
          this.attempt = undefined;
          if (!this.live()) return;
          if (!result.ok) {
            if (!active()) return;
            this.error.value = result.error.message;
            if (result.error.kind !== "owner" && result.error.kind !== "invalid_response") return;
            if (result.error.kind === "owner" && result.error.code === "thread_not_found") this.remove(id);
            else {
              this.unreadable.value = new Set(this.unreadable.peek()).add(id);
              const remaining = new Map(this.sizes.peek());
              if (remaining.delete(id)) this.sizes.value = remaining;
            }
            continue;
          }
          if (!result.value) return;
          const unreadable = new Set(this.unreadable.peek());
          if (unreadable.delete(id)) this.unreadable.value = unreadable;
          if (this.rows.peek().has(id)) this.sizes.value = new Map(this.sizes.peek()).set(id, result.value);
        }
        if (!active() || !all || !this.cursor.peek()) return;
        this.pending.value = {};
        const page = await this.page(false);
        if (!page) return;
        ids = page;
      }
    } finally { this.pending.value = undefined; }
  }
}
