import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type Operations, type ShellboyData, type ThreadHandle } from "../../data/src";
import type { Route } from "./route";
import { type ConversationWindow } from "./window";

export interface HistoryViewportSpan {
  readonly rowKey: string;
  readonly firstOrdinal: number;
  readonly lastOrdinal: number;
}
/** Internal adapter input; the Core codec will translate it to the published wire contract. */
export interface HistorySpanDemand {
  readonly revision: number;
  readonly spans: readonly HistoryViewportSpan[];
}

type RowMark = { nodeId: string; branches: number };
const empty: ReadonlyMap<string, RowMark> = new Map();

/** Keep only the accepted visible cut and its marks. Never retain a family or prefetch a hidden cut. */
export function observeHistoryBranchMarks(data: ShellboyData, ops: Operations, route: ReadonlySignal<Route>,
  handle: ReadonlySignal<ThreadHandle | undefined>, reader: ReadonlySignal<ConversationWindow | undefined>) {
  const changed = signal(0);
  const published = signal<{ scope: string; marks: ReadonlyMap<string, RowMark> }>();
  const scope = computed(() => {
    const owner = data.owner.value;
    const thread = handle.value;
    return route.value.view === "conversation" && thread && owner.state === "connected" && owner.info.instance_id
      ? JSON.stringify([owner.info.instance_id, thread.threadId]) : undefined;
  });
  const demand = computed(() => {
    const win = reader.value;
    const key = scope.value;
    if (!win || !key || data.connection.value !== "open") return undefined;
    const cut = win.acceptedView.current;
    win.acceptedView.currentCapability;
    const visible = win.measuredBranchSpans;
    if (!win.acceptedView.isCurrent(cut) || !visible || visible.generation !== cut.generation) return undefined;
    return JSON.stringify([key, cut.epoch, changed.value, visible.demand]);
  });
  const unsubscribe = data.link.subscribe(event => {
    const thread = handle.peek();
    if (!scope.peek() || !thread || event.kind !== "frame") return;
    const frame = event.frame;
    if (frame.t === "resync" || (frame.t === "changed" && frame.thread_ids.includes(thread.threadId))) changed.value++;
  });
  const stop = effect(() => {
    const request = demand.value;
    const thread = handle.peek(), key = scope.peek();
    if (!key || !request || !thread) { published.value = undefined; return; }
    const [, epoch, , { revision, spans }] = JSON.parse(request) as [string, number, number, HistorySpanDemand];
    const identity = JSON.stringify([key, epoch, revision, spans]);
    if (published.peek()?.scope !== identity) published.value = undefined;
    const cancel = new Cancel();
    untracked(async () => {
      const out = await ops.historySpanMarks(thread.context, revision, spans, { cancel });
      if (cancel.cancelled || demand.peek() !== request || !out.ok) return;
      const marks = new Map<string, RowMark>();
      out.value?.forEach((facts, index) => {
        const anchor = facts.at(-1);
        if (anchor) marks.set(spans[index]!.rowKey, { nodeId: anchor.nodeId, branches: facts.reduce((total, fact) => total + fact.branches, 0) });
      });
      published.value = { scope: identity, marks };
    });
    return () => cancel.cancel();
  });
  const value = computed(() => {
    const cut = published.value;
    return cut?.marks ?? empty;
  });
  return { value, close: () => { stop(); unsubscribe(); } };
}
