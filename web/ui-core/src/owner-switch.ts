import { batch, computed, signal } from "@preact/signals-core";
import { enrolledTransport, type EnrolledRequest } from "../../data/src/enrolled-transport";
import { PageRun } from "../../data/src/page-run";
import type { HistoryItem } from "../../data/src/protocol";
import type { RetainedBudget } from "../../data/src/retained-budget";
import type { OwnerContext, ThreadContext } from "../../data/src/owner-context";
import { ShellboyData, type Handle } from "../../data/src/store";

type HistoryWindow = { readonly items: readonly HistoryItem[]; readonly total: number };

function enrolledHistory(data: ShellboyData) {
  // The non-pageable read contributes one window, not one coverage unit per row.
  const history = new PageRun<HistoryWindow>(data, () => 0, "Invalid enrolled History coverage", undefined,
    windows => windows[0]?.total === 0 && windows[0].items.length === 0);
  const view = computed(() => {
    const { items: [window], ...state } = history.state.value;
    return { ...state, items: window?.items ?? [], complete: state.complete && window?.total === 0 };
  });
  return { history, historyView: view };
}

/** The window selects a store; list and History cuts belong to the shared read owners. */
export class OwnerSwitch {
  readonly remote = signal<OwnerContext | undefined>(undefined);
  readonly selected = signal<OwnerContext | undefined>(undefined);
  readonly thread = signal<ThreadContext | undefined>(undefined);
  readonly session = signal<({ data: ShellboyData; sidebar?: Handle } & ReturnType<typeof enrolledHistory>) | undefined>(undefined);
  readonly signInNeeded = signal(false);

  constructor(private readonly budget: RetainedBudget, private readonly request: EnrolledRequest) {}

  async discover() {
    const result = await this.request("owner", {}) as { owner?: unknown } | undefined;
    if (typeof result?.owner === "string" && !this.remote.peek()) this.remote.value = Object.freeze({ endpoint: result.owner });
  }

  select(owner?: OwnerContext) {
    if (this.selected.peek() === owner) return;
    batch(() => {
      const session = this.session.peek();
      if (!owner) {
        session?.history.cool();
        session?.sidebar?.close();
        if (session) session.sidebar = undefined;
      }
      this.selected.value = owner;
      if (!owner) return;
      if (session) {
        session.sidebar = session.data.trackThreadList();
        session.history.resume();
      } else if (!this.signInNeeded.peek()) this.start(owner);
      else this.refresh();
    });
  }

  private start(owner: OwnerContext) {
    const data = new ShellboyData({ ownerContext: owner, retainedBudget: this.budget,
      connect: endpoint => enrolledTransport(endpoint, this.request, () => {
        if (this.session.peek()?.data !== data) return;
        batch(() => { this.deny(); this.signInNeeded.value = true; });
      }),
    });
    this.session.value = { data, ...enrolledHistory(data), sidebar: data.trackThreadList() };
    data.start();
  }

  private deny() {
    const session = this.session.peek();
    this.session.value = undefined;
    this.thread.value = undefined;
    session?.history.deny();
    session?.data.retireReadOwner();
    session?.sidebar?.close();
  }

  refresh() {
    const session = this.session.peek(), owner = this.selected.peek();
    if (!owner) return;
    if (!session) { this.signInNeeded.value = false; this.start(owner); return; }
    void session.data.refreshThreadList();
    void session.history.refresh();
  }

  open(threadId: string) {
    const session = this.session.peek();
    if (!this.selected.peek() || !session?.data.threadList.peek().items.some(row => row.thread_id === threadId)) return;
    if (this.thread.peek()?.threadId === threadId) { session.history.reread(); return; }
    const { data, history } = session;
    const thread = data.threadContext(threadId);
    batch(() => {
      this.thread.value = thread;
      history.observe(thread, async (_cursor, cancel, lease) => {
        const args = { before: 49, after: 0, excerpt_chars: 4000 };
        const out = await data.operations.historyWindow(thread, args, { cancel, retain: { scope: threadId, lease } });
        return out.ok ? { ok: true, value: { page: { items: [{ items: out.value.items, total: out.value.total }] } } } : out;
      });
    });
  }
}
