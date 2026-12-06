import { batch, signal } from "@preact/signals-core";
import { Cancel, type Operations, type ShellboyData, type ThreadSize } from "../../data/src";

export class LargeThreadReview {
  readonly list: ReturnType<ShellboyData["trackMeasurementList"]>;
  private stopList?: () => void;
  readonly unreadable = signal<ReadonlySet<string>>(new Set());
  private readonly completedRevision = signal<number>();
  get complete() { return this.completedRevision.value === this.list.revision.value; }
  readonly sizes = signal<ReadonlyMap<string, ThreadSize>>(new Map());
  readonly selected = signal<ReadonlySet<string>>(new Set());
  readonly pending = signal<{ threadId?: string; name?: string; stopping?: boolean; finishBeforeStop?: boolean }>();
  readonly error = signal<string>();
  private attempt?: ReturnType<Operations["threadSize"]>;
  private readonly reads = new Cancel();

  constructor(private readonly ops: Pick<Operations, "threadSize">,
              private readonly data: Pick<ShellboyData, "trackMeasurementList" | "threadRows">,
              private readonly instance: string, private readonly epoch: string, private readonly current: () => boolean) {
    this.list = data.trackMeasurementList();
    this.stopList = this.list.deleted.subscribe(ids => batch(() => {
      if (!ids.length) return;
      const sizes = new Map(this.sizes.peek()), selected = new Set(this.selected.peek()), unreadable = new Set(this.unreadable.peek());
      for (const id of ids) { sizes.delete(id); selected.delete(id); unreadable.delete(id); }
      this.sizes.value = sizes; this.selected.value = selected; this.unreadable.value = unreadable;
    }));
  }

  private live() { return !this.reads.cancelled && this.current(); }
  retire() { this.stop(); this.reads.cancel(); this.stopList?.(); this.list.close(); }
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

  async measure(all: boolean): Promise<void> {
    if (this.pending.peek() || this.list.loading.peek() || !this.live()) return;
    const selected = this.list.ids.peek().filter(id => this.selected.peek().has(id));
    if (!all && !selected.length) return;
    const seen = new Set<string>();
    const active = () => this.live() && !this.pending.peek()?.stopping;
    this.error.value = undefined;
    if (all) this.completedRevision.value = undefined;
    const revision = this.list.revision.peek();
    let complete = true;
    this.pending.value = {};
    let cursor: string | undefined;
    const cursors = new Set<string>();
    try {
      do {
        const page = all ? await this.list.walk(cursor, this.reads) : undefined;
        if (page && !page.ok) { if (page.error.kind !== "cancelled") this.error.value = page.error.message; return; }
        const ids = page?.value.items ?? selected;
        for (const id of ids) {
          const row = this.data.threadRows.peek().get(id);
          if (!all && !row) continue;
          if (!active() || revision !== this.list.revision.peek()) return;
          if (seen.has(id) || !this.list.ids.peek().includes(id)) continue;
          seen.add(id);
          this.pending.value = { threadId: id, name: row?.title || id };
          const attempt = this.attempt = this.ops.threadSize(id, this.instance, this.epoch, this.reads);
          const result = await attempt.promise;
          this.attempt = undefined;
          if (!this.live()) return;
          if (!result.ok) {
            if (!active()) return;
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
          if (this.list.ids.peek().includes(id)) this.sizes.value = new Map(this.sizes.peek()).set(id, result.value);
          if (!active()) return;
        }
        if (!active() || !all) return;
        if (revision !== this.list.revision.peek()) return;
        cursor = page?.value.next_cursor;
        if (!cursor) { if (complete) this.completedRevision.value = revision; return; }
        if (cursors.has(cursor)) return;
        cursors.add(cursor);
      } while (active());
    } finally { this.pending.value = undefined; }
  }
}
