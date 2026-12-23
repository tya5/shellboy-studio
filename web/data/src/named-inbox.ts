import { effect, signal, untracked } from "@preact/signals-core";
import { LIST_READ_SCOPE } from "./read-cache";
import { PageRun } from "./page-run";
import type { NamedRecipient, PendingReply } from "./protocol";
import type { ShellboyData } from "./store";

/** The visible recipient directory and the per-name prefixes on the Inbox route. */
export class NamedInbox {
  readonly names: PageRun<NamedRecipient>;
  readonly groupMembership = signal(0);
  private readonly groups = new Map<string, PageRun<PendingReply>>();
  private readonly hints = new Set<() => void>();
  constructor(private readonly data: ShellboyData) {
    this.names = new PageRun(data, row => row.name, "Invalid recipient continuation");
  }

  private readonly watch = (notify: () => void) => {
    this.hints.add(notify);
    return { close: () => this.hints.delete(notify) };
  };

  /**
   * The runs stay bound over owner changes (Studio issue 590): a disconnect or a new instance of the same data
   * directory keeps the shown recipients and requests, unconfirmed, until the new owner's first pages; another
   * data directory empties them.
   */
  observe(): () => void {
    this.names.observe(this.watch, async (cursor, cancel, lease) => {
      const out = await this.data.operations.messageRecipients(cursor, { cancel, retain: { scope: LIST_READ_SCOPE, lease } });
      return out.ok ? { ok: true, value: { page: out.value } } : out;
    }, { keep: true });
    const stopScope = () => { this.names.close(); this.sync([]); };
    let lastHint = this.data.listHint.peek();
    const stopHints = effect(() => {
      const hint = this.data.listHint.value;
      if (hint === lastHint) return;
      lastHint = hint;
      untracked(() => { for (const notify of [...this.hints]) notify(); });
    });
    const stopGroups = effect(() => {
      const names = this.names.state.value.items;
      untracked(() => this.sync(names));
    });
    const inbox = this;
    const stopTitles = this.data.trackInboxTitles(function* () {
      for (const row of inbox.names.state.value.items) {
        for (const item of inbox.group(row.name)?.state.value.items ?? []) if (item.asked_by) yield item.asked_by;
      }
    });
    return () => { stopTitles(); stopGroups(); stopHints(); stopScope(); };
  }

  private sync(names: readonly NamedRecipient[]): void {
    const wanted = new Set(names.filter(row => row.name !== "human").map(row => row.name));
    let changed = false;
    for (const [name, page] of this.groups) if (!wanted.has(name)) {
      this.groups.delete(name);
      page.close();
      changed = true;
    }
    for (const name of wanted) if (!this.groups.has(name)) {
      const page = new PageRun<PendingReply>(this.data, row => row.message_id, "Invalid request continuation");
      this.groups.set(name, page);
      changed = true;
      page.observe(this.watch, async (cursor, cancel, lease) => {
        const out = await this.data.operations.namedReplyList(name, cursor, { cancel, retain: { scope: LIST_READ_SCOPE, lease } });
        if (!out.ok) return out;
        return { ok: true, value: { page: out.value } };
      }, { keep: true });
    }
    if (changed) this.groupMembership.value++;
  }

  group(name: string): PageRun<PendingReply> | undefined { this.groupMembership.value; return this.groups.get(name); }
}
