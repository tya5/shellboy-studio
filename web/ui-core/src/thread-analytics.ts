import { computed, effect, signal, untracked } from "@preact/signals-core";
import { Cancel, type OwnerView, type ShellboyData } from "../../data/src";
import { readCompactionEvent, type CompactionEvent } from "./analytics";
import { usageFacts, type UsageFacts } from "./usage";

type Receipt = { owner: OwnerView };
type State = { usage?: UsageFacts; compactions?: readonly CompactionEvent[]; owner?: OwnerView;
  pending?: Receipt | undefined; again?: boolean; closed?: boolean;
  status: { loading: boolean; usageLoaded: boolean; usageFailed: boolean; compactionsFailed: boolean } };
type Event = { type: "refresh"; owner: OwnerView } | { type: "close" }
  | { type: "completed"; receipt: Receipt; owner: OwnerView; usage?: UsageFacts; compactions?: readonly CompactionEvent[] };
export const initialThreadAnalytics: State = { status: { loading: true, usageLoaded: false, usageFailed: false, compactionsFailed: false } };

export function transitionThreadAnalytics(state: State, event: Event): State {
  if (state.closed) return state;
  if (event.type === "close") return { ...initialThreadAnalytics, closed: true };
  if (event.type === "refresh") {
    if (state.pending?.owner === event.owner) return state.again ? state : { ...state, again: true };
    return { ...(state.owner === event.owner ? state : initialThreadAnalytics), owner: event.owner, pending: { owner: event.owner }, again: false };
  }
  if (state.pending !== event.receipt) return state;
  if (event.receipt.owner !== event.owner) return initialThreadAnalytics;
  return { ...state, ...(event.usage && { usage: event.usage }), ...(event.compactions && { compactions: event.compactions }),
    pending: state.again ? { owner: event.owner } : undefined, again: false,
    status: { loading: false, usageLoaded: state.status.usageLoaded || !!event.usage,
      usageFailed: !event.usage, compactionsFailed: !event.compactions } };
}

export function observeThreadAnalytics(data: ShellboyData, threadId: string) {
  const state = signal(initialThreadAnalytics);
  const output = computed(() => state.value.owner === data.owner.value ? state.value : initialThreadAnalytics);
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
      data.operations.usageGet({ thread_id: threadId }, { cancel: ownCancel }),
      data.operations.compactList({ thread_id: threadId, limit: 3 }, { cancel: ownCancel }),
    ]).then(([totals, recent]) => advance({ type: "completed", receipt, owner: data.owner.peek(),
      ...(totals.ok && totals.value.thread_id === threadId && { usage: usageFacts(totals.value) }),
      ...(recent.ok && Array.isArray(recent.value.items) && { compactions: recent.value.items.slice(0, 3).flatMap(item => readCompactionEvent(item) ?? []) }),
    }));
  };
  const refresh = () => advance({ type: "refresh", owner: data.owner.peek() });
  const hints = data.watchHints(threadId, refresh);
  const stop = effect(() => { const owner = data.owner.value; untracked(() => advance({ type: "refresh", owner })); });
  return { usage: computed(() => output.value.usage), compactions: computed(() => output.value.compactions),
    status: computed(() => output.value.status), close: () => { stop(); advance({ type: "close" }); hints?.close(); } };
}
