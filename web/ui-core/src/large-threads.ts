import { signal } from "@preact/signals-core";
import { Cancel, type Operations, type ShellboyData, type ThreadSize } from "../../data/src";

export class LargeThreadReview {
  readonly ids = signal<readonly string[]>([]);
  readonly unreadable = signal<ReadonlySet<string>>(new Set());
  readonly complete = signal(false);
  readonly sizes = signal<ReadonlyMap<string, ThreadSize>>(new Map());
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly pending = signal<{ threadId?: string; name?: string; stopping?: boolean; finishBeforeStop?: boolean }>();
  readonly loading = signal(false);
  readonly more = signal(false);
  readonly error = signal<string>();
  private attempt?: ReturnType<Operations["threadSize"]>;
  private rankingVersion = 0;
  private cursor?: string;
  private readonly reads = new Cancel();

  constructor(private readonly ops: Pick<Operations, "threadSize">,
              private readonly data: Pick<ShellboyData, "readMeasurementPage" | "threadRows">,
              private readonly instance: string, private readonly epoch: string, private readonly current: () => boolean) {}

  private live() { return !this.reads.cancelled && this.current(); }
  retire() { this.reads.cancel(); }
  invalidateRanking() { this.rankingVersion++; this.complete.value = false; }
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
    const ids = new Set(this.selected.peek());
    if (checked) ids.add(id); else ids.delete(id);
    this.selected.value = ids;
  }

  async page(first = false): Promise<boolean> {
    if (!this.live() || this.loading.peek()) return false;
    this.loading.value = true;
    this.error.value = undefined;
    const cursor = first ? undefined : this.cursor;
    try {
      const result = await this.data.readMeasurementPage(cursor, this.reads);
      if (!this.live()) return false;
      if (!result.ok) { this.error.value = result.error.message; return false; }
      if (cursor && result.value.next_cursor === cursor) return false;
      this.ids.value = result.value.items;
      this.cursor = result.value.next_cursor;
      this.more.value = !!this.cursor;
      return true;
    } finally { this.loading.value = false; }
  }

  async measure(all: boolean): Promise<void> {
    if (this.pending.peek() || this.loading.peek() || !this.live()) return;
    const selected = this.selected.peek();
    if (!all && !selected.size) return;
    const seen = new Set<string>();
    const active = () => this.live() && !this.pending.peek()?.stopping;
    this.error.value = undefined;
    if (all) this.complete.value = false;
    const rankingVersion = this.rankingVersion;
    let complete = true;
    this.pending.value = {};
    try {
      if (all && !(await this.page(true))) return;
      do {
        const ids = all ? this.ids.peek() : [...selected];
        for (const id of ids) {
          const row = this.data.threadRows.peek().get(id);
          if (!all && !row) continue;
          if (!active()) return;
          if (seen.has(id)) continue;
          seen.add(id);
          this.pending.value = { threadId: id, name: row?.title || id };
          const attempt = this.attempt = this.ops.threadSize(id, this.instance, this.epoch, this.reads);
          const result = await attempt.promise;
          this.attempt = undefined;
          if (!active()) return;
          if (!result.ok) {
            this.error.value = result.error.message;
            if (result.error.kind !== "owner" && result.error.kind !== "invalid_response") return;
            complete = false;
            this.unreadable.value = new Set(this.unreadable.peek()).add(id);
            const remaining = new Map(this.sizes.peek());
            if (remaining.delete(id)) this.sizes.value = remaining;
            continue;
          }
          if (!result.value) return;
          const unreadable = new Set(this.unreadable.peek());
          if (unreadable.delete(id)) this.unreadable.value = unreadable;
          this.sizes.value = new Map(this.sizes.peek()).set(id, result.value);
        }
        if (!active() || !all) return;
        if (!this.more.peek()) { this.complete.value = complete && rankingVersion === this.rankingVersion; return; }
        if (!(await this.page())) return;
      } while (active());
    } finally { this.pending.value = undefined; }
  }
}
