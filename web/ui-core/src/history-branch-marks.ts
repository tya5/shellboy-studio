import { computed, effect, signal, untracked } from "@preact/signals-core";
import { Cancel, type Operations, type ShellboyData } from "../../data/src";
import type { ConversationBinding } from "./conversation-binding";

export interface HistoryViewportRange {
  readonly revision: number;
  readonly first: number;
  readonly last: number;
  readonly owners: readonly { ordinal: number; rowKey: string }[];
}

type RowMark = { nodeId: string; branches: number };
type HeldMark = RowMark & { ordinal: number; revision: number };
const empty: ReadonlyMap<string, RowMark> = new Map();

/**
 * Keep only the accepted window's marks; never retain a family or prefetch a hidden cut. The marks of one Thread are one
 * map by row: an answer sets or deletes the marks of the rows it covers and leaves every other row as it was. Nothing
 * else empties it, so a scroll, a new cut or a lost link does not take a mark away (Studio issue 632).
 */
export function observeHistoryBranchMarks(data: ShellboyData, ops: Operations, binding: ConversationBinding) {
  const changed = signal(0);
  const held = signal<{ scope: string; marks: ReadonlyMap<string, HeldMark> }>();
  // The marks belong to a Thread of one data directory; another instance of it is the same history.
  const scope = computed(() => {
    return binding.mounted.value ? JSON.stringify([data.ownerDataDir.value, binding.threadId]) : undefined;
  });
  const demand = computed(() => {
    const win = binding.longReader.value;
    const key = scope.value;
    if (!win || !key || data.connection.value !== "open") return undefined;
    const cut = win.acceptedView.current;
    win.acceptedView.currentCapability;
    const visible = win.measuredBranchRange;
    // The read is named by committed facts only: the saved rows of this revision and a committed change. A new cut of the
    // same revision (a live frame) changes neither, so it asks nothing (Studio issue 750).
    if (!win.acceptedView.isCurrent(cut) || !visible || visible.revision !== cut.revision) return undefined;
    return JSON.stringify([key, cut.epoch, changed.value, visible]);
  });
  const unsubscribe = data.link.subscribe(event => {
    const thread = binding.handle;
    if (!scope.peek() || !thread || event.kind !== "frame") return;
    const frame = event.frame;
    if (frame.t === "resync" || (frame.t === "changed" && frame.thread_ids.includes(thread.threadId))) changed.value++;
  });
  const stop = effect(() => {
    if (!binding.mounted.value) { held.value = undefined; return; }
    const request = demand.value;
    const thread = binding.handle, key = scope.peek();
    if (!key || !request || !thread) return;
    const [, , , { revision, first, last, owners }] = JSON.parse(request) as [string, number, number, HistoryViewportRange];
    const cancel = new Cancel();
    untracked(async () => {
      const out = await ops.historyRangeMarks(thread.context, revision, first, last, { cancel });
      // A stale answer (another revision) says nothing about these rows; the window's next revision asks again.
      if (cancel.cancelled || demand.peek() !== request || !out.ok || out.value === null) return;
      const answered = new Map<string, HeldMark>();
      let owner = -1;
      for (const fact of out.value) {
        while (owners[owner + 1] && owners[owner + 1]!.ordinal <= fact.ordinal) owner++;
        if (owner === -1) continue;
        const { rowKey, ordinal } = owners[owner]!;
        answered.set(rowKey, { nodeId: fact.nodeId, branches: (answered.get(rowKey)?.branches ?? 0) + fact.branches, ordinal, revision });
      }
      // Rows this answer covers take its marks; another row keeps its own while it is in the accepted window of this path.
      const covered = new Set(owners.map(row => row.rowKey));
      const accepted = binding.longReader.peek()?.acceptedView.peek().range;
      const prior = held.peek();
      const marks = new Map<string, HeldMark>();
      if (prior?.scope === key && accepted) for (const [rowKey, mark] of prior.marks) {
        if (!covered.has(rowKey) && mark.revision === revision && mark.ordinal >= accepted.first && mark.ordinal <= accepted.last) marks.set(rowKey, mark);
      }
      for (const [rowKey, mark] of answered) marks.set(rowKey, mark);
      held.value = { scope: key, marks };
    });
    return () => cancel.cancel();
  });
  const value = computed((): ReadonlyMap<string, RowMark> => {
    const cut = held.value;
    return cut && cut.scope === scope.value ? cut.marks : empty;
  });
  return { value, close: () => { stop(); unsubscribe(); } };
}
