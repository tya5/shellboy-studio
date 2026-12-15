import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type Operations, type ShellboyData, type ThreadHandle } from "../../data/src";
import type { Route } from "./route";
import { type ConversationWindow } from "./window";

export interface HistoryViewportRange {
  readonly revision: number;
  readonly first: number;
  readonly last: number;
  readonly owners: readonly { ordinal: number; rowKey: string }[];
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
    const visible = win.measuredBranchRange;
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
    const [, epoch, , { revision, first, last, owners }] = JSON.parse(request) as [string, number, number, HistoryViewportRange];
    const identity = JSON.stringify([key, epoch, revision, first, last, owners]);
    const cut = reader.peek()?.acceptedView.peek();
    if (published.peek()?.scope !== identity) published.value = undefined;
    const cancel = new Cancel();
    untracked(async () => {
      // Local staging only: the exact #697 codec replaces this #691 read and ordinal join before publication.
      const out = await ops.historySpanMarks(thread.context, revision, [{ firstOrdinal: first, lastOrdinal: last }], { cancel });
      if (cancel.cancelled || demand.peek() !== request || !out.ok) return;
      const facts = new Map(out.value?.[0]?.map(fact => [fact.nodeId, fact]));
      const ordered = [];
      if (facts.size) for (const row of cut?.rows ?? []) {
        const fact = row.node_id ? facts.get(row.node_id) : undefined;
        const ordinal = row.selection?.ordinal;
        if (fact && ordinal !== undefined) ordered.push({ ...fact, ordinal });
      }
      ordered.sort((a, b) => a.ordinal - b.ordinal);
      const marks = new Map<string, RowMark>();
      let owner = -1;
      for (const fact of ordered) {
        while (owners[owner + 1] && owners[owner + 1]!.ordinal <= fact.ordinal) owner++;
        if (owner === -1) continue;
        const { rowKey } = owners[owner]!;
        marks.set(rowKey, { nodeId: fact.nodeId, branches: (marks.get(rowKey)?.branches ?? 0) + fact.branches });
      }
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
