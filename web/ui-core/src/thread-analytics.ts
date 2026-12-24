import { computed, effect, signal, untracked } from "@preact/signals-core";
import { Cancel, type Outcome, type OwnerView, type ThreadReadOutcome, type ShellboyData, type ThreadContext } from "../../data/src";
import type { CompactListResult } from "../../data/src/protocol";
import { settleCompactions, type CompactionRead } from "./thread-compactions";
import { usageFacts, type UsageFacts } from "./usage";

type ReadableOwner = Extract<OwnerView, { state: "connected" }>;
type Receipt = { owner: ReadableOwner };
type State = { usage?: UsageFacts; compactions: CompactionRead; owner?: OwnerView;
  pending?: Receipt | undefined; again?: boolean; closed?: boolean;
  status: { loading: boolean; usageLoaded: boolean; usageFailed: boolean } };
type Event = { type: "owner" | "hint"; owner: ReadableOwner | undefined } | { type: "close" }
  | { type: "completed"; receipt: Receipt; owner: ReadableOwner | undefined; usage?: UsageFacts; recent: Outcome<CompactListResult> };
export const initialThreadAnalytics: State = { compactions: { failed: false }, status: { loading: true, usageLoaded: false, usageFailed: false } };

export function transitionThreadAnalytics(state: State, event: Event): State {
  if (state.closed) return state;
  if (event.type === "close") return { ...initialThreadAnalytics, closed: true };
  if (event.type !== "completed") {
    if (!event.owner) return initialThreadAnalytics;
    if (event.type === "owner" && state.owner === event.owner) return state;
    if (state.pending?.owner === event.owner) return state.again ? state : { ...state, again: true };
    return { ...(state.owner === event.owner ? state : initialThreadAnalytics), owner: event.owner, pending: { owner: event.owner }, again: false };
  }
  if (state.pending !== event.receipt) return state;
  if (event.receipt.owner !== event.owner) return initialThreadAnalytics;
  return { ...state, ...(event.usage && { usage: event.usage }), compactions: settleCompactions(state.compactions, event.recent),
    pending: state.again ? { owner: event.owner } : undefined, again: false,
    status: { loading: false, usageLoaded: state.status.usageLoaded || !!event.usage,
      usageFailed: !event.usage } };
}

type UsageGet = ShellboyData["operations"]["usageGet"];
export type ThreadUsageRead = (context: ThreadContext, query: Parameters<UsageGet>[1], read?: Parameters<UsageGet>[2]) => Promise<ThreadReadOutcome<Record<string, unknown>>>;

export function observeThreadAnalytics(data: Pick<ShellboyData, "availability" | "connection" | "owner" | "ownerContext" | "watchHints"> & { operations: Pick<ShellboyData["operations"], "compactList"> & { usageGet: ThreadUsageRead } }, context: ThreadContext) {
  if (data.ownerContext !== context.owner) throw new Error("Analytics requires its Thread owner");
  const { threadId } = context;
  const state = signal(initialThreadAnalytics);
  const readable = computed(() => {
    const owner = data.owner.value;
    return data.connection.value === "open" && owner.state === "connected" ? owner : undefined;
  });
  const output = computed(() => state.value.owner === readable.value ? state.value : initialThreadAnalytics);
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
    ]).then(([totals, recent]) => advance({ type: "completed", receipt, owner: readable.peek(),
      ...(totals.ok && { usage: usageFacts(totals.value) }),
      recent,
    }));
  };
  const hints = data.watchHints(threadId, kind => {
    if (kind === "data") advance({ type: "hint", owner: readable.peek() });
  });
  const stop = effect(() => { const owner = readable.value; untracked(() => advance({ type: "owner", owner })); });
  return { context, availability: data.availability, usage: computed(() => output.value.usage), compactions: computed(() => output.value.compactions),
    status: computed(() => output.value.status),
    /** Reads again after a failed read, as a hint would: its Section's Retry (#603). */
    retry: () => advance({ type: "hint", owner: readable.peek() }),
    close: () => { stop(); advance({ type: "close" }); hints?.close(); } };
}
