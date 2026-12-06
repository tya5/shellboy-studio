import { signal } from "@preact/signals-core";
import { Cancel, PAGE_LIMIT, type Operations, type ThreadSize, type ThreadSummary } from "../../data/src";

export class LargeThreadReview {
  readonly rows = signal<readonly ThreadSummary[]>([]);
  readonly sizes = signal<ReadonlyMap<string, ThreadSize>>(new Map());
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly pending = signal<{ threadId?: string; name?: string; stopping?: boolean }>();
  readonly loading = signal(false);
  readonly more = signal(false);
  readonly error = signal<string>();
  private cursor?: string;
  private readonly reads = new Cancel();

  constructor(private readonly ops: Pick<Operations, "threadList" | "threadSize">,
              private readonly instance: string, private readonly current: () => boolean) {}

  private live() { return !this.reads.cancelled && this.current(); }
  retire() { this.reads.cancel(); }
  stop() {
    const pending = this.pending.peek();
    if (pending) this.pending.value = { ...pending, stopping: true };
  }
  select(id: string, checked: boolean) {
    if (this.pending.peek()) return;
    const ids = new Set(this.selected.peek());
    if (checked) ids.add(id); else ids.delete(id);
    this.selected.value = ids;
  }

  async page(): Promise<boolean> {
    if (!this.live() || this.loading.peek()) return false;
    this.loading.value = true;
    this.error.value = undefined;
    const cursor = this.cursor;
    try {
      const result = await this.ops.threadList({ archived: "include", order: "created", limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) }, { cancel: this.reads });
      if (!this.live()) return false;
      if (!result.ok) { this.error.value = result.error.message; return false; }
      if (cursor && result.value.next_cursor === cursor) return false;
      const previous = this.rows.peek();
      const ids = new Set(previous.map(row => row.thread_id));
      this.rows.value = [...previous, ...result.value.items.filter(row => !ids.has(row.thread_id))];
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
    this.pending.value = {};
    try {
      do {
        for (const row of this.rows.peek()) {
          if (!active()) return;
          if ((!all && !selected.has(row.thread_id)) || seen.has(row.thread_id)) continue;
          seen.add(row.thread_id);
          this.pending.value = { threadId: row.thread_id, name: row.title || row.thread_id };
          const result = await this.ops.threadSize(row.thread_id, this.instance, this.reads);
          if (!this.live()) return;
          if (!result.ok) { this.error.value = result.error.message; return; }
          if (!result.value) return;
          this.sizes.value = new Map(this.sizes.peek()).set(row.thread_id, result.value);
        }
        if (!active() || !all || !this.more.peek() || !(await this.page())) return;
      } while (active());
    } finally { this.pending.value = undefined; }
  }
}
