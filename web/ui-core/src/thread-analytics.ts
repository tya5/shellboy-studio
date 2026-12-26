import { computed, signal } from "@preact/signals-core";
import { Cancel, type Outcome, type PageTransport, type ThreadReadOutcome, type ShellboyData, type ThreadContext } from "../../data/src";
import type { CompactListResult } from "../../data/src/protocol";
import { readFailed } from "./accepted-page";
import { settleCompactions, type CompactionRead } from "./thread-compactions";
import { usageFacts, type UsageFacts } from "./usage";

type Receipt = { readonly read: true };
type State = { usage?: UsageFacts; compactions: CompactionRead; readable: boolean;
  pending?: Receipt | undefined; again?: boolean; closed?: boolean;
  status: { loading: boolean; usageLoaded: boolean; usageFailed: boolean } };
/**
 * `transport` is the store's qualified owner lifecycle (Studio #668); `hint` is a data change or the section's Retry.
 * `completed` carries the accepted usage, or the error of a read that gave none.
 */
type Event = { type: "transport"; event: PageTransport } | { type: "hint" } | { type: "close" }
  | { type: "completed"; receipt: Receipt; usage?: UsageFacts; error?: unknown; recent: Outcome<CompactListResult> };
export const initialThreadAnalytics: State = { compactions: { failed: false }, readable: false, status: { loading: true, usageLoaded: false, usageFailed: false } };
const INVALID_USAGE = "invalid-usage";

/**
 * The Thread's usage over the owner's lifecycle (Studio issue 603). The accepted usage stays over a lost connection and
 * over a new instance of the same data directory until that instance's answer replaces it; another data directory drops
 * it. A cancelled or unanswered read is no result: the first load stays loading, and the return asks again once.
 */
export function transitionThreadAnalytics(state: State, event: Event): State {
  if (state.closed) return state;
  const read = (next: State): State => ({ ...next, readable: true, pending: { read: true }, again: false });
  switch (event.type) {
    case "close": return { ...initialThreadAnalytics, closed: true };
    case "transport":
      switch (event.event) {
        case "unavailable": return { ...state, readable: false, pending: undefined, again: false };
        case "available": return state.readable && state.pending ? state : read(state);
        case "returned":
        case "owner-replaced": return read(state);
        case "owner-moved": return read(initialThreadAnalytics);
      }
    case "hint":
      if (!state.readable) return state;
      return state.pending ? state.again ? state : { ...state, again: true } : read(state);
    case "completed": {
      if (state.pending !== event.receipt) return state;
      const next = { ...state, compactions: settleCompactions(state.compactions, event.recent), pending: state.again ? { read: true } as const : undefined, again: false };
      if (event.usage) return { ...next, usage: event.usage, status: { loading: false, usageLoaded: true, usageFailed: false } };
      return readFailed(event.error) ? { ...next, status: { ...state.status, loading: false, usageFailed: true } } : next;
    }
  }
}

type UsageGet = ShellboyData["operations"]["usageGet"];
export type ThreadUsageRead = (context: ThreadContext, query: Parameters<UsageGet>[1], read?: Parameters<UsageGet>[2]) => Promise<ThreadReadOutcome<Record<string, unknown>>>;

export function observeThreadAnalytics(data: Pick<ShellboyData, "observePageTransport" | "ownerContext" | "watchHints"> & { operations: Pick<ShellboyData["operations"], "compactList"> & { usageGet: ThreadUsageRead } }, context: ThreadContext) {
  if (data.ownerContext !== context.owner) throw new Error("Analytics requires its Thread owner");
  const { threadId } = context;
  const state = signal(initialThreadAnalytics);
  let cancel: Cancel | undefined;
  const advance = (event: Event) => {
    const before = state.peek();
    const next = transitionThreadAnalytics(before, event);
    state.value = next;
    if (before.pending === next.pending) return;
    cancel?.cancel();
    cancel = undefined;
    const receipt = next.pending;
    if (!receipt) return;
    const ownCancel = cancel = new Cancel();
    void Promise.all([
      data.operations.usageGet(context, {}, { cancel: ownCancel }),
      data.operations.compactList(context, { limit: 3 }, { cancel: ownCancel }),
    ]).then(([totals, recent]) => {
      const usage = totals.ok ? usageFacts(totals.value) : undefined;
      advance({ type: "completed", receipt, recent, ...(usage ? { usage } : { error: totals.ok ? INVALID_USAGE : totals.error }) });
    });
  };
  const hints = data.watchHints(threadId, kind => {
    if (kind === "data") advance({ type: "hint" });
  });
  const stopTransport = data.observePageTransport(event => advance({ type: "transport", event }));
  return { context, usage: computed(() => state.value.usage), compactions: computed(() => state.value.compactions),
    status: computed(() => state.value.status),
    /** Reads again after a failed read, as a hint would: its Section's Retry (#603). */
    retry: () => advance({ type: "hint" }),
    close: () => { stopTransport(); advance({ type: "close" }); hints?.close(); } };
}
