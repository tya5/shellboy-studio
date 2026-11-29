import { effect, untracked } from "@preact/signals-core";
import { LIST_READ_SCOPE } from "./read-cache";
import { PageRun } from "./page-run";
import type { NamedRecipient, PendingReply } from "./protocol";
import type { ShellboyData } from "./store";

/** The visible recipient directory and the per-name prefixes on the Inbox route. */
export class NamedInbox {
  readonly names: PageRun<NamedRecipient>;
  private readonly groups = new Map<string, PageRun<PendingReply>>();
  private readonly hints = new Set<() => void>();
  constructor(private readonly data: ShellboyData) {
    this.names = new PageRun(data, row => row.name, "Invalid recipient continuation");
  }

  private readonly watch = (notify: () => void) => {
    this.hints.add(notify);
    return { close: () => this.hints.delete(notify) };
  };

  observe(): () => void {
    const stopScope = effect(() => {
      const owner = this.data.owner.value;
      if (this.data.connection.value !== "open" || owner.state !== "connected") return;
      untracked(() => this.names.observe(this.watch, async (cursor, cancel, lease) => {
        const out = await this.data.operations.messageRecipients(cursor, { cancel, retain: { scope: LIST_READ_SCOPE, lease } });
        return out.ok ? { ok: true, value: { page: out.value } } : out;
      }));
      return () => {
        this.names.close();
        this.sync([]);
      };
    });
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
    const stopTitles = effect(() => {
      const ids = this.names.state.value.items.flatMap(row => this.group(row.name)?.state.value.items.flatMap(item => item.asked_by ? [item.asked_by] : []) ?? []);
      untracked(() => void this.data.readActiveRows(ids, "named"));
    });
    return () => { stopTitles(); stopGroups(); stopHints(); stopScope(); void this.data.readActiveRows([], "named"); };
  }

  private sync(names: readonly NamedRecipient[]): void {
    const wanted = new Set(names.filter(row => row.name !== "human").map(row => row.name));
    for (const [name, page] of this.groups) if (!wanted.has(name)) {
      this.groups.delete(name);
      page.close();
    }
    for (const name of wanted) if (!this.groups.has(name)) {
      const page = new PageRun<PendingReply>(this.data, row => row.message_id, "Invalid request continuation");
      this.groups.set(name, page);
      page.observe(this.watch, async (cursor, cancel, lease) => {
        const out = await this.data.operations.messageList({ to: name }, cursor, { cancel, retain: { scope: LIST_READ_SCOPE, lease } });
        if (!out.ok) return out;
        return { ok: true, value: { page: out.value } };
      });
    }
  }

  group(name: string): PageRun<PendingReply> | undefined { return this.groups.get(name); }
}
