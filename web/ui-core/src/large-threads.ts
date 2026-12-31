import { displayThreadTitle } from "./threads";
import { refusalWords } from "./refusal-words";
import type { Translate as RefusalTranslate } from "./i18n";
import { batch, computed, signal, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type ArchiveResult, type Operations, type Outcome, type ThreadSize, type ThreadSummary } from "../../data/src";
import { PageRun, pageContinuationBlock, type PageRunStore } from "../../data/src/page-run";
import { peekOwnerInfo, type OwnerSource } from "./owner-connection";

export type LargeThreadRow = { thread_id: string; title: string; archived: boolean };
type Disposition = { kind: "missing" | "archived"; seq: number };
export type LargeThreadsStore = PageRunStore & OwnerSource & { readonly listHint: ReadonlySignal<number>; readonly coreManagement: ReadonlySignal<boolean> };

/**
 * The Large Threads list on a kept PageRun (Studio #670): its rows stay over a loss and a new instance of the same
 * data directory, unconfirmed until the current instance's first page, and go for another data directory. A size
 * stays with its Thread ID in the same data directory until a complete, unchanged list proves the row gone; it
 * authorises nothing. Nothing is measured, exported, archived or deleted unless `confirmed`.
 */
export class LargeThreadReview {
  private readonly pages: PageRun<ThreadSummary>;
  /** Exact archive and removal facts the accepted cut may not show yet, by the action sequence that made them. */
  private readonly dispositions = signal<ReadonlyMap<string, Disposition>>(new Map());
  private readonly measured = signal<ReadonlyMap<string, ThreadSize>>(new Map());
  readonly rows: ReadonlySignal<ReadonlyMap<string, LargeThreadRow>>;
  readonly cursor: ReadonlySignal<string | undefined>;
  /** The lifecycle refuses More now (lost, or an unconfirmed cut): the control shows that answer (Studio #668). */
  readonly moreBlock: ReadonlySignal<ReturnType<typeof pageContinuationBlock>>;
  readonly loading: ReadonlySignal<boolean>;
  readonly listError: ReadonlySignal<string | undefined>;
  /** The list changed since the shown cut was read; Refresh is the person's. */
  readonly stale = signal(false);
  readonly unreadable = signal<ReadonlySet<string>>(new Set());
  readonly sizes: ReadonlySignal<ReadonlyMap<string, ThreadSize>>;
  private readonly selectionIntent = signal<ReadonlySet<string>>(new Set());
  readonly selected: ReadonlySignal<ReadonlySet<string>>;
  readonly pending = signal<{ threadId?: string; name?: string; stopping?: boolean; finishBeforeStop?: boolean }>();
  readonly error = signal<string>();
  /** The shown data directory's lifetime: a move replaces it, and the Consult form's message ends with it. */
  readonly directory = signal<object>({});
  readonly hasSnapshot: ReadonlySignal<boolean>;
  readonly readable: ReadonlySignal<boolean>;
  /** The shown cut is the current instance's and Core management is live: the one proof every action asks. */
  readonly confirmed: ReadonlySignal<boolean>;
  readonly complete: ReadonlySignal<boolean>;
  private attempt?: ReturnType<Operations["threadSize"]>;
  private walk?: Cancel;
  private seq = 0;
  private started?: { cancel: Cancel; hint: number; seq: number };
  private readonly reads = new Cancel();

  constructor(private readonly data: LargeThreadsStore, private readonly ops: Pick<Operations, "threadSize" | "threadList" | "threadContext">, private readonly translate: () => RefusalTranslate) {
    this.pages = new PageRun<ThreadSummary>(data, row => row.thread_id, "Core returned a repeated Thread list cursor.", (cut, read) => this.accepted(cut.cursor, read.firstPage));
    const state = this.pages.state;
    this.rows = computed(() => {
      const dispositions = this.dispositions.value;
      const rows = new Map<string, LargeThreadRow>();
      for (const item of state.value.items) {
        const disposition = dispositions.get(item.thread_id)?.kind;
        if (disposition !== "missing") rows.set(item.thread_id, { thread_id: item.thread_id, title: displayThreadTitle(this.translate(), item) ?? item.title, archived: disposition === "archived" || !!item.archived_at });
      }
      return rows;
    });
    this.cursor = computed(() => state.value.cursor);
    this.moreBlock = computed(() => pageContinuationBlock(state.value));
    this.loading = computed(() => state.value.loading || state.value.loadingMore === true);
    this.listError = computed(() => state.value.error && refusalWords(this.translate(), "read", state.value.error));
    this.hasSnapshot = computed(() => state.value.loaded === true);
    this.readable = computed(() => state.value.transportReady === true);
    this.confirmed = computed(() => { const s = state.value; return s.loaded === true && s.stale !== true && s.transportReady === true && data.coreManagement.value; });
    this.sizes = computed(() => {
      const rows = this.rows.value, sizes = new Map<string, ThreadSize>();
      for (const [id, size] of this.measured.value) if (rows.has(id)) sizes.set(id, size);
      return sizes;
    });
    this.selected = computed(() => new Set([...this.selectionIntent.value].filter(id => this.rows.value.has(id))));
    this.complete = computed(() => this.hasSnapshot.value && !this.cursor.value && !this.stale.value && this.rows.value.size === this.sizes.value.size);
    let known = data.listHint.peek();
    this.reads.add(data.listHint.subscribe(next => {
      if (known !== next) { known = next; this.stale.value = true; }
    }));
    // A loss, a return or another owner ends a measurement walk; the person starts it again. Another data directory
    // is another set of Threads: its sizes, selection, exact facts and messages go with the rows the run drops.
    this.reads.add(data.observePageTransport(event => {
      if (event !== "available") this.endWalk();
      if (event === "owner-moved") batch(() => {
        this.measured.value = new Map();
        this.unreadable.value = new Set();
        this.selectionIntent.value = new Set();
        this.dispositions.value = new Map();
        this.error.value = undefined;
        this.directory.value = {};
      });
    }));
    this.reads.add(this.pages.observe(() => ({ close() {} }), async (cursor, cancel) => {
      if (this.started?.cancel !== cancel) this.started = { cancel, hint: data.listHint.peek(), seq: this.seq };
      const out = await this.ops.threadList({ archived: "include", order: "created", limit: 50, ...(cursor ? { cursor } : {}) }, { cancel });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    }, { keep: true }));
  }

  /** Inside the lifecycle's publication of an accepted read, so nothing between shows a half-settled list. */
  private accepted(cursor: string | undefined, first: boolean) {
    const started = this.started;
    const changed = started !== undefined && started.hint !== this.data.listHint.peek();
    if (first) {
      this.stale.value = changed;
      this.unreadable.value = new Set();
      // Facts made before this read began are in its answer.
      if (started) this.dispositions.value = new Map([...this.dispositions.peek()].filter(([, d]) => d.seq > started.seq));
    }
    // Only a complete, unchanged list proves a row gone; a row beyond the pages read keeps its size, hidden.
    if (cursor === undefined && !changed && !this.stale.peek()) {
      const rows = this.rows.peek();
      this.measured.value = new Map([...this.measured.peek()].filter(([id]) => rows.has(id)));
      this.selectionIntent.value = new Set([...this.selectionIntent.peek()].filter(id => rows.has(id)));
    }
  }

  retire() {
    this.stop();
    this.walk?.cancel();
    this.reads.cancel();
    this.pages.close();
  }
  stop() {
    const pending = this.pending.peek();
    if (!pending || pending.stopping) return;
    this.pending.value = { ...pending, stopping: true };
    const attempt = this.attempt;
    void attempt?.stop()?.then(result => {
      if (!result.ok && !this.reads.cancelled && this.attempt === attempt)
        this.pending.value = { ...pending, stopping: true, finishBeforeStop: true };
    });
  }
  private endWalk() {
    if (!this.walk || this.walk.cancelled) return;
    this.walk.cancel();
    void this.attempt?.stop();
  }
  select(id: string, checked: boolean) {
    if (!this.rows.peek().has(id)) return;
    const ids = new Set(this.selectionIntent.peek());
    if (checked) ids.add(id); else ids.delete(id);
    this.selectionIntent.value = ids;
  }
  get snapshot() {
    return { rows: this.rows.value, sizes: this.sizes.value, unreadable: this.unreadable.value,
      selected: this.selected.value, pending: this.pending.value, loading: this.loading.value,
      complete: this.complete.value, stale: this.stale.value, cursor: this.cursor.value,
      error: this.error.value, listError: this.listError.value, confirmed: this.confirmed.value, loaded: this.hasSnapshot.value, moreBlock: this.moreBlock.value, readable: this.readable.value };
  }

  remove(id: string) {
    if (!this.reads.cancelled) batch(() => this.setMembership(id, "missing"));
  }

  settleArchive(id: string, result: Outcome<ArchiveResult>) {
    if (this.reads.cancelled) return;
    if (!result.ok) {
      batch(() => {
        this.error.value = refusalWords(this.translate(), "thread.archive", result.error);
        if (result.error.kind === "owner" && result.error.code === "thread_not_found") this.setMembership(id, "missing");
      });
      return;
    }
    // Core names every Thread it archived, the children included (Studio issue 587).
    const { archived, already } = result.value;
    const ids = [archived, already].flatMap(part => Array.isArray(part) ? part : []);
    if (!ids.includes(id)) return;
    batch(() => {
      this.error.value = undefined;
      for (const each of ids) this.setMembership(each, "archived");
    });
  }

  private setMembership(id: string, kind: "missing" | "archived") {
    const known = this.dispositions.peek().get(id);
    if (kind === "archived" && known?.kind === "missing") return;
    this.dispositions.value = new Map(this.dispositions.peek()).set(id, { kind, seq: ++this.seq });
    if (kind === "archived") return;
    const measured = new Map(this.measured.peek());
    if (measured.delete(id)) this.measured.value = measured;
    const unreadable = new Set(this.unreadable.peek());
    if (unreadable.delete(id)) this.unreadable.value = unreadable;
    const selected = new Set(this.selectionIntent.peek());
    if (selected.delete(id)) this.selectionIntent.value = selected;
  }

  consultFacts() {
    if (this.reads.cancelled || !this.confirmed.peek()) return;
    const sizes = this.sizes.peek(), unreadable = this.unreadable.peek();
    return {
      stale: this.stale.peek(), complete: this.complete.peek(), more: !!this.cursor.peek(),
      rows: [...this.rows.peek().keys()].map(id => ({ id, observation: sizes.get(id), unreadable: unreadable.has(id) })),
    };
  }

  /** Retry and Refresh read the loaded depth again; a failed or late read leaves rows, sizes and count as they are. */
  refresh() { if (!this.pending.peek()) return this.pages.refreshPrefix(); }
  more() { if (!this.pending.peek() && this.cursor.peek()) return this.pages.more(); }

  async measure(all: boolean): Promise<void> {
    const owner = peekOwnerInfo(this.data);
    const instance = owner?.instance_id, epoch = owner?.operation_epoch;
    if (this.pending.peek() || this.loading.peek() || this.reads.cancelled || !this.confirmed.peek() || !instance || !epoch) return;
    let ids: readonly string[] = [...this.rows.peek().keys()].filter(id => all || this.selected.peek().has(id));
    if (!ids.length && !(all && this.cursor.peek())) return;
    const walk = this.walk = new Cancel();
    const active = () => !walk.cancelled && !this.reads.cancelled && !this.pending.peek()?.stopping;
    this.error.value = undefined;
    this.pending.value = {};
    try {
      while (active()) {
        for (const id of ids) {
          if (!active()) return;
          const row = this.rows.peek().get(id);
          if (!row) continue;
          this.pending.value = { threadId: id, name: row.title || id };
          const attempt = this.attempt = this.ops.threadSize(this.ops.threadContext(id), instance, epoch, walk);
          const result = await attempt.promise;
          this.attempt = undefined;
          if (walk.cancelled || this.reads.cancelled) return;
          if (!result.ok) {
            if (!active()) return;
            this.error.value = refusalWords(this.translate(), "read", result.error);
            if (result.error.kind !== "owner" && result.error.kind !== "invalid_response") return;
            if (result.error.kind === "owner" && result.error.code === "thread_not_found") this.remove(id);
            else {
              this.unreadable.value = new Set(this.unreadable.peek()).add(id);
              const remaining = new Map(this.measured.peek());
              if (remaining.delete(id)) this.measured.value = remaining;
            }
            continue;
          }
          if (!result.value) return;
          const unreadable = new Set(this.unreadable.peek());
          if (unreadable.delete(id)) this.unreadable.value = unreadable;
          if (this.rows.peek().has(id)) this.measured.value = new Map(this.measured.peek()).set(id, result.value);
        }
        const cursor = this.cursor.peek();
        if (!active() || !all || !cursor) return;
        this.pending.value = {};
        const before = new Set(this.rows.peek().keys());
        await this.pages.more();
        if (this.pages.state.peek().error || this.cursor.peek() === cursor) return;
        ids = [...this.rows.peek().keys()].filter(id => !before.has(id));
      }
    } finally { if (this.walk === walk) this.walk = undefined; this.pending.value = undefined; }
  }
}
