import { batch, computed, effect, signal } from "@preact/signals-core";
import { enrolledTransport, type EnrolledRequest } from "../../data/src/enrolled-transport";
import { PageRun } from "../../data/src/page-run";
import type { HistoryItem } from "../../data/src/protocol";
import type { RetainedBudget } from "../../data/src/retained-budget";
import type { OwnerContext, ThreadContext } from "../../data/src";
import { ShellboyData, type Handle } from "../../data/src/store";
import type { ScreenData } from "./owner-connection";
import { INDEX_RETENTION_REFUSAL } from "../../data/src/store-index";
import type { EnrolledAnswers } from "../../data/src/enrolled-answers";

type HistoryWindow = { readonly items: readonly HistoryItem[]; readonly total: number };

function enrolledHistory(data: ScreenData) {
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
  /** The enrolled Studio named by the bridge's hello: `undefined` before the first hello, `null` when none is enrolled (Studio issue 600). */
  readonly remote = signal<OwnerContext | null | undefined>(undefined);
  readonly selected = signal<OwnerContext | undefined>(undefined);
  private readonly target = signal<{ thread: ThreadContext; admittedBy: "list" | "awaiting" } | undefined>(undefined);
  readonly thread = computed(() => this.target.value?.thread);
  readonly title = computed(() => {
    const target = this.target.value, data = this.session.value?.data;
    if (!data || !target || target.thread.owner !== data.ownerContext) return undefined;
    const rows = target.admittedBy === "awaiting" ? data.awaitingHuman.state.value.items : data.threadList.value.acceptedRows;
    return rows?.find(row => row.thread_id === target.thread.threadId)?.title;
  });
  /** The selected remote owner's store, typed for screens (Studio 558 step 12); the owner switch alone builds it. */
  readonly session = signal<({ data: ScreenData; sidebar?: Handle } & ReturnType<typeof enrolledHistory>) | undefined>(undefined);
  readonly signInNeeded = signal(false);

  constructor(private readonly budget: RetainedBudget, private readonly request: EnrolledRequest) {}

  /** Follow the hello's enrolled Studio. The same value changes nothing; another value (a bridge restarted with another flag) retires the old one. */
  follow(endpoint: string | null) {
    const current = this.remote.peek();
    if (current !== undefined && (current?.endpoint ?? null) === endpoint) return;
    batch(() => {
      if (current) { this.selectLocal(); this.deny(); this.signInNeeded.value = false; }
      this.remote.value = endpoint === null ? null : Object.freeze({ endpoint });
    });
  }

  selectLocal() {
    if (!this.selected.peek()) return;
    batch(() => {
      const session = this.session.peek();
      session?.history.cool();
      session?.sidebar?.close();
      if (session) session.sidebar = undefined;
      this.selected.value = undefined;
    });
  }

  private start(owner: OwnerContext) {
    const data = new ShellboyData({ ownerContext: owner, retainedBudget: this.budget,
      connect: endpoint => enrolledTransport(endpoint, this.request, () => {
        if (this.session.peek()?.data !== data) return;
        batch(() => { this.deny(); this.signInNeeded.value = true; });
      }),
    });
    this.session.value = { data, ...enrolledHistory(data), sidebar: this.selected.peek() === owner ? data.trackThreadList() : undefined };
    data.start();
  }

  enableAwaiting(owner: OwnerContext) {
    if (this.remote.peek() !== owner || this.session.peek()) return;
    batch(() => {
      this.signInNeeded.value = false;
      this.start(owner);
    });
  }

  refreshAwaiting(owner: OwnerContext): void {
    if (this.remote.peek() !== owner) return;
    const data = this.session.peek()?.data;
    if (!data) { this.enableAwaiting(owner); return; }
    if (data.ownerContext === owner && !data.reenterEnrolledReads()) void data.awaitingHuman.refreshPrefix();
  }

  async refreshSection(owner: OwnerContext): Promise<void> {
    if (this.remote.peek() !== owner) return;
    const session = this.session.peek();
    if (!session) { this.enableAwaiting(owner); return; }
    if (session.data.ownerContext !== owner || session.data.reenterEnrolledReads()) return;
    const refreshHistory = this.selected.peek() === owner && this.thread.peek()?.owner === owner;
    await Promise.all([session.data.refreshThreadList(), refreshHistory ? session.history.refresh() : undefined]);
  }

  openAwaiting(thread: ThreadContext): boolean {
    const session = this.session.peek();
    if (!session?.data.acceptedAwaitingThread(thread)) return false;
    batch(() => {
      const switching = this.selected.peek() !== thread.owner;
      this.selected.value = thread.owner;
      if (switching) session.sidebar = session.data.trackThreadList();
      this.openQualified(session, thread, "awaiting", switching);
    });
    return true;
  }

  private deny() {
    const session = this.session.peek();
    this.session.value = undefined;
    this.target.value = undefined;
    session?.history.deny();
    session?.data.retireReadOwner();
    session?.sidebar?.close();
  }

  open(thread: ThreadContext): boolean {
    const session = this.session.peek();
    if (!session || session.data.ownerContext !== thread.owner) return false;
    const list = session.data.threadList.peek();
    if (list.error || !list.acceptedRows?.some(row => row.thread_id === thread.threadId)) return false;
    batch(() => {
      const switching = this.selected.peek() !== thread.owner;
      this.selected.value = thread.owner;
      if (switching) session.sidebar = session.data.trackThreadList();
      this.openQualified(session, thread, "list", switching);
    });
    return true;
  }

  private openQualified({ data, history }: NonNullable<OwnerSwitch["session"]["value"]>, thread: ThreadContext,
    admittedBy: "list" | "awaiting", switching = false) {
    const { threadId } = thread;
    const sameThread = this.thread.peek()?.threadId === threadId;
    this.target.value = { thread, admittedBy };
    if (sameThread) {
      if (!switching || !history.resume()) history.reread();
      return;
    }
    history.observe(thread, async (_cursor, cancel, lease) => {
      const args = { before: 49, after: 0, excerpt_chars: 4000 };
      const out = await data.operations.historyWindow(thread, args, { cancel, retain: { scope: threadId, lease } });
      return out.ok ? { ok: true, value: { page: { items: [{ items: out.value.items, total: out.value.total }] } } } : out;
    });
  }
}

/** The page's binding: the enrolled Studio follows the bridge's hello, and nothing before the first hello (Studio issue 600). */
export function followEnrolledOwner(data: ShellboyData, owners: OwnerSwitch): () => void {
  return effect(() => { const endpoint = data.enrolledOwner.value; if (endpoint !== undefined) owners.follow(endpoint); });
}

/** What the enrolled Studio's own headings mark (Studio issue 608): sign-in needed or unreachable, else nothing. */
export type EnrolledState = "sign_in_needed" | "unavailable" | undefined;

/**
 * The enrolled Studio's state, from the reads that already ran for it: its list, its awaiting read's session and the
 * Inbox's questions. A Studio none of them has read has no known state, and nothing polls for one (Studio issue 608).
 * A read-only Inbox is not a connection state: its own notice stays.
 */
export function enrolledState(owners: OwnerSwitch, answers: Pick<EnrolledAnswers, "permission" | "state"> | undefined): EnrolledState {
  if (!owners.remote.value) return undefined;
  const permission = answers?.permission.value;
  if (owners.signInNeeded.value || permission === "sign_in_needed") return "sign_in_needed";
  const data = owners.session.value?.data, listError = data?.threadList.value.error;
  const listDown = !!listError && listError !== INDEX_RETENTION_REFUSAL;
  const inboxDown = !permission && !!answers?.state.value?.unavailable;
  return listDown || inboxDown || data?.availability.value === "ownerDown" ? "unavailable" : undefined;
}
