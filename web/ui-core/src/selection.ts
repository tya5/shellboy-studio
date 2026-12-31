import type { OpError, ThreadSummary } from "../../data/src";
import { formatRoute, START_ROUTE, type Route } from "./route";

export type Selection = { route: Route; visit?: object; last?: string; deletedFallback?: ReadonlySet<string>; error?: OpError };
export const initialSelection = (): Selection => ({ route: START_ROUTE });
export const selectedThread = (s: Selection, newest?: string) => (s.route.view === "enrolled" ? undefined : s.route.threadId) ?? s.last ?? newest;

// Replayed addresses preserve the visit; leaving and returning does not.
export function selectAddress(s: Selection, route: Route) {
  return { ...s, route, visit: formatRoute(s.route) === formatRoute(route) && s.route.endpoint === route.endpoint ? s.visit : {} };
}

export function applySelectionRoute(s: Selection, route: Route) {
  return { state: { ...selectAddress(s, route), error: undefined, deletedFallback: route.threadId ? undefined : s.deletedFallback }, clearFocus: formatRoute(s.route) !== formatRoute(route) };
}

export function deleteSelection(s: Selection, selected: string | undefined, deleted: ReadonlySet<string>, fallback?: string) {
  if (!selected || !deleted.has(selected)) return undefined;
  const route: Route | undefined = s.route.view === "conversation" || (s.route.view === "branches" && s.route.threadId === selected)
    ? fallback ? { view: "conversation", threadId: fallback } : { view: "conversation" } : undefined;
  // An unqualified address must not immediately select the deleted row from the last accepted list cut.
  return { state: { ...s, last: fallback, deletedFallback: fallback ? undefined : deleted }, route };
}

type ReadCursor = { thread?: string; node?: string | null };
export function observeSelectionRead(previous: ReadCursor, thread: string | undefined, detail: Pick<ThreadSummary, "thread_id" | "last_end_message"> | undefined) {
  const cursor: ReadCursor = previous.thread === thread ? previous : { thread };
  if (!thread || detail?.thread_id !== thread) return { cursor };
  const node = detail.last_end_message?.node_id ?? null;
  if (node === cursor.node) return { cursor };
  return { cursor: { thread, node }, record: { thread, end: detail.last_end_message, requiresVisibility: cursor.node !== undefined } };
}
