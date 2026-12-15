import { computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type Operations, type ShellboyData, type ThreadHandle } from "../../data/src";
import type { Route } from "./route";
import { type ConversationWindow } from "./window";

const empty: ReadonlyMap<string, number> = new Map();

/** Keep only the accepted visible cut and its marks. Never retain a family or prefetch a hidden cut. */
export function observeHistoryBranchMarks(data: ShellboyData, ops: Operations, route: ReadonlySignal<Route>,
  handle: ReadonlySignal<ThreadHandle | undefined>, reader: ReadonlySignal<ConversationWindow | undefined>, anchorsByRow: ReadonlySignal<ReadonlyMap<string, readonly string[]>>) {
  const changed = signal(0);
  const published = signal<{ scope: string; marks: ReadonlyMap<string, number> }>();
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
    const visible = win.measuredRequestNodes;
    if (!win.acceptedView.isCurrent(cut) || visible?.generation !== cut.generation || visible.ids.size === 0) return undefined;
    const ids = new Set<string>();
    const anchors = anchorsByRow.value;
    page: for (const row of visible.ids) for (const id of anchors.get(row) ?? [row]) {
      ids.add(id);
      if (ids.size === 200) break page;
    }
    return JSON.stringify([key, cut.epoch, cut.revision, changed.value, [...ids]]);
  });
  const unsubscribe = data.link.subscribe(event => {
    const thread = handle.peek();
    if (!scope.peek() || !thread || event.kind !== "frame") return;
    const frame = event.frame;
    if (frame.t === "resync" || (frame.t === "changed" && frame.thread_ids.includes(thread.threadId))) changed.value++;
  });
  const publish = (scope: string, marks: ReadonlyMap<string, number>) => {
    const prior = published.peek();
    if ((!prior && marks.size === 0) || (prior?.scope === scope && prior.marks.size === marks.size
      && [...marks].every(([id, count]) => prior.marks.get(id) === count))) return;
    published.value = { scope, marks };
  };
  const stop = effect(() => {
    const request = demand.value;
    const thread = handle.peek(), key = scope.peek();
    if (!key) { published.value = undefined; return; }
    if (!request || !thread) { published.value = undefined; return; }
    const [, , , , ids] = JSON.parse(request) as [string, number, number, number, string[]];
    const prior = published.peek();
    const keep = new Map<string, number>();
    if (prior?.scope === key) for (const id of ids) {
      const count = prior.marks.get(id);
      if (count !== undefined) keep.set(id, count);
    }
    publish(key, keep);
    const cancel = new Cancel();
    untracked(async () => {
      const out = await ops.historyBranchMarks(thread.context, ids, { cancel });
      if (!cancel.cancelled && demand.peek() === request && out.ok) publish(key, out.value);
    });
    return () => cancel.cancel();
  });
  const value = computed(() => {
    const cut = published.value;
    return cut && cut.scope === scope.value ? cut.marks : empty;
  });
  return { value, close: () => { stop(); unsubscribe(); } };
}
