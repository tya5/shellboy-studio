import { displayThreadTitle } from "./threads";
import type { Translate } from "./i18n";
import type { EnrolledRoute, Route } from "./route";
import { threadCategory } from "./status";
import { batch, computed, effect, signal, untracked } from "@preact/signals-core";
import { enrolledTransport, type EnrolledRequest } from "../../data/src/enrolled-transport";
import type { TimerApi } from "../../data/src/transport";
import { PageRun } from "../../data/src/page-run";
import type { HistoryItem } from "../../data/src/protocol";
import type { RetainedBudget } from "../../data/src/retained-budget";
import type { OwnerContext, ThreadContext } from "../../data/src";
import { ShellboyData } from "../../data/src/store";
import { INDEX_RETENTION_REFUSAL } from "../../data/src/store-index";
import type { ScreenData } from "./owner-connection";
import { cutHeld } from "./sidebar";

type HistoryWindow = { readonly items: readonly HistoryItem[]; readonly total: number };

function enrolledHistory(data: ScreenData) {
  // The non-pageable read contributes one window, not one coverage unit per row.
  const history = new PageRun<HistoryWindow>(data, () => 0, "Invalid enrolled History coverage", undefined,
    windows => windows[0]?.total === 0 && windows[0].items.length === 0);
  const view = computed(() => {
    const { items: [window], ...state } = history.state.value;
    const complete = state.complete && window?.total === 0;
    return { ...state, items: window?.items ?? [], total: window?.total, complete, confirmedEmpty: complete && state.transportReady === true && state.emptyAllowed === true };
  });
  return { history, historyView: view };
}

/** The window selects a store; list and History cuts belong to the shared read owners. */
export class OwnerSwitch {
  /** The enrolled Studio named by the bridge's hello: `undefined` before the first hello, `null` when none is enrolled (Studio issue 600). */
  readonly remote = signal<OwnerContext | null | undefined>(undefined);
  /** The enrolled Studio's session; the route supplies the History demand. */
  readonly session = signal<({ data: ScreenData } & ReturnType<typeof enrolledHistory>) | undefined>(undefined);

  conversationState(route: EnrolledRoute): EnrolledState {
    if (!route.endpoint || !route.threadId) return "unavailable";
    const enrollment = this.remote.value;
    if (enrollment === undefined) return undefined;
    if (enrollment?.endpoint !== route.endpoint) return "unavailable";
    const history = this.session.value?.historyView.value;
    const error = history?.context?.threadId === route.threadId ? history?.error : undefined;
    return this.state.value ?? (error?.kind === "bridge" && error.code === "unavailable" ? "unavailable" : undefined);
  }

  conversationHeading(route: EnrolledRoute, t: Translate) {
    const data = this.session.value?.data;
    if (!data || data.ownerContext.endpoint !== route.endpoint) return {};
    const rows = data.threadList.value.acceptedRows;
    const child = [...data.childMembership.value.values()].some(cut => cut.rows.some(row => row.thread_id === route.threadId));
    const row = rows?.find(row => row.thread_id === route.threadId) ?? (child ? data.threadRows.value.get(route.threadId) : undefined)
      ?? data.awaitingHuman.state.value.items.find(row => row.thread_id === route.threadId);
    return { title: displayThreadTitle(t, row), category: threadCategory(row?.activity) };
  }

  /** Inbox may label its asking Thread from current same-owner list evidence, without starting a list or detail read. */
  listedQuestionTitle(endpoint: string, threadId: string, t: Translate): string | undefined {
    const data = this.session.value?.data;
    if (data?.ownerContext.endpoint !== endpoint) return undefined;
    return displayThreadTitle(t, data.listedThreadTitleRow(threadId));
  }

  /** Initial clicks prove the row; historical address entries authorize via the enrolled read itself. */
  routeFor(thread: ThreadContext, awaiting = false): EnrolledRoute | undefined {
    const data = this.session.peek()?.data;
    if (!(awaiting ? data?.acceptedAwaitingThread(thread) : data?.acceptsListedThread(thread))) return undefined;
    return { view: "enrolled", threadId: thread.threadId, endpoint: thread.owner.endpoint };
  }

  bindConversation(readRoute: () => Route): () => void {
    return effect(() => {
      const route = readRoute();
      const enrollment = this.remote.value;
      const denied = this.signInNeeded.value;
      if (route.view !== "enrolled" || !route.threadId || !enrollment || route.endpoint !== enrollment.endpoint || denied) return;
      return untracked(() => {
        this.enableAwaiting(enrollment);
        const session = this.session.peek();
        if (!session || session.data.ownerContext !== enrollment) return;
        const { data, history } = session;
        const thread = data.threadContext(route.threadId);
        return history.observe(thread, async (_cursor, cancel, lease) => {
          const args = { before: 49, after: 0, excerpt_chars: 4000, items: false };
          const out = await data.operations.historyWindow(thread, args, { cancel, retain: { scope: thread.threadId, lease } });
          return out.ok ? { ok: true, value: { page: { items: [{ items: out.value.items, total: out.value.total }] } } } : out;
        });
      });
    });
  }

  readonly signInNeeded = signal(false);

  /**
   * The enrolled Studio's last answer (Studio issue 608): one value, written only here, where every enrolled
   * request passes. `undefined` until the current endpoint answers, and after a `ready` answer.
   */
  readonly state = signal<EnrolledState>(undefined);
  /**
   * The enrolled Studio's Thread list, from each accepted cut (Studio issue 654): which cuts admit nothing (`roots`, and the
   * child pages by key), and its level's mark. The mark is the Studio's last answer, else unreachable while any shown cut is held.
   * This Studio's own retention refusal says nothing about the other Studio: its note stands in place of the list, without a
   * mark (`bounded`, Studio issue 619).
   */
  readonly list = computed<{ mark: EnrolledState; roots: boolean; pages: ReadonlySet<string>; bounded: boolean }>(() => {
    const data = this.session.value?.data;
    const cut = data?.listMembership.value;
    const bounded = cut?.error === INDEX_RETENTION_REFUSAL;
    const roots = !bounded && cutHeld(cut);
    const pages = new Set<string>();
    for (const [key, page] of data?.childMembership.value ?? []) if (cutHeld(page)) pages.add(key);
    return { mark: this.state.value ?? (roots || pages.size ? "unavailable" : undefined), roots, pages, bounded };
  });
  /** Every enrolled request goes through this function; the session's transport and the Inbox both use it. */
  readonly request: EnrolledRequest;

  constructor(private readonly budget: RetainedBudget, request: EnrolledRequest, private readonly timers?: TimerApi) {
    const answered: EnrolledRequest = async (path, body, signal) => {
      const enrollment = this.remote.peek();
      const reply = await request(path, body, signal);
      // Cancellation includes an Inbox answer whose question, grant or session has already ended.
      // An earlier enrollment (even of the same endpoint) likewise cannot change reachability.
      if (signal?.aborted || !enrollment || this.remote.peek() !== enrollment) return reply;
      // A tree read's answer belongs only to its cut; the watch owns enrollment reachability. Once the flat list has an
      // accepted cut, its answer is that cut's alone as well (Studio issue 619); before, it follows #608. Needs you's list
      // is not such a read.
      const listRead = path === "thread-tree" || path === "thread-list" && (body as { awaiting_human?: boolean }).awaiting_human !== true
        && this.session.peek()?.data.threadList.peek().acceptedRows !== undefined;
      if (path !== "changes" && path !== "question-changes" && !listRead) {
        const next = answerState(path, reply, enrollment.endpoint);
        if (next !== "unchanged") this.state.value = next;
      }
      return reply;
    };
    if (request.watchDenial) answered.watchDenial = request.watchDenial;
    this.request = answered;
  }

  /** Follow the hello's enrolled Studio. The same value changes nothing; another value (a bridge restarted with another flag) retires the old one. */
  follow(endpoint: string | null, retireOpen?: (endpoint: string) => void) {
    const current = this.remote.peek();
    if (current !== undefined && (current?.endpoint ?? null) === endpoint) return;
    batch(() => {
      if (current) { retireOpen?.(current.endpoint); this.deny(); this.signInNeeded.value = false; }
      this.state.value = undefined;
      this.remote.value = endpoint === null ? null : Object.freeze({ endpoint });
    });
  }

  private start(owner: OwnerContext) {
    const data = new ShellboyData({ ownerContext: owner, retainedBudget: this.budget,
      connect: endpoint => enrolledTransport(endpoint, this.request, () => {
        if (this.session.peek()?.data !== data) return;
        batch(() => { this.state.value = "sign_in_needed"; this.deny(); this.signInNeeded.value = true; });
      }, reachable => {
        if (this.session.peek()?.data === data) this.state.value = reachable ? undefined : "unavailable";
      }, this.timers),
    });
    this.session.value = { data, ...enrolledHistory(data) };
    data.start();
  }

  enableAwaiting(owner: OwnerContext, intent?: "recheck") {
    if (this.remote.peek() !== owner || this.session.peek() || (this.signInNeeded.peek() && intent !== "recheck")) return;
    batch(() => {
      this.signInNeeded.value = false;
      this.start(owner);
    });
  }

  refreshAwaiting(owner: OwnerContext): void {
    if (this.remote.peek() !== owner) return;
    const data = this.session.peek()?.data;
    if (!data) { this.enableAwaiting(owner, "recheck"); return; }
    if (data.ownerContext === owner) void data.awaitingHuman.refreshPrefix();
  }

  private deny() {
    const session = this.session.peek();
    this.session.value = undefined;
    session?.history.deny();
    session?.data.retireReadOwner();
  }

}

/** The page's binding: the enrolled Studio follows the bridge's hello, and nothing before the first hello (Studio issue 600). */
export function followEnrolledOwner(data: ShellboyData, owners: OwnerSwitch, retireOpen?: (endpoint: string) => void): () => void {
  return effect(() => { const endpoint = data.enrolledOwner.value; if (endpoint !== undefined) untracked(() => owners.follow(endpoint, retireOpen)); });
}

/** What the enrolled Studio's own headings mark (Studio issue 608): sign-in needed or unreachable, else nothing. */
export type EnrolledState = "sign_in_needed" | "unavailable" | undefined;

/** What an answer to the current endpoint writes: a state, or `"unchanged"` when it says nothing about reachability. */
function answerState(path: string, reply: unknown, endpoint: string): EnrolledState | "unchanged" {
  const answer = reply as { owner?: unknown; state?: unknown } | undefined;
  if (answer?.owner !== endpoint) {
    // A History refusal by the enrolled Core (a deleted Thread) looks the same as no answer; the watch reports a real outage.
    return path === "history" ? "unchanged" : "unavailable";
  }
  if (answer.state === "ready") return undefined;
  if (answer.state === "sign_in_needed") return "sign_in_needed";
  // The local bridge can return these without contacting the enrolled Studio.
  if (answer.state === "read_only" || answer.state === "grant_changed"
    || (path === "answer" && answer.state === "not_applied")) return "unchanged";
  return "unavailable";
}
