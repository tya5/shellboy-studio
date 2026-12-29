import type { OpError, Outcome, ThreadHandle, ThreadSummary } from "../../data/src";
import { formatRoute, START_ROUTE, type Route } from "./route";

export type Selection<H extends Pick<ThreadHandle, "threadId"> = ThreadHandle> = { route: Route; last?: string; deletedFallback?: ReadonlySet<string>; active?: { handle: H; paused: boolean }; error?: OpError };
export const initialSelection = <H extends Pick<ThreadHandle, "threadId"> = ThreadHandle>(): Selection<H> => ({ route: START_ROUTE });
export const selectedThread = (s: Selection<Pick<ThreadHandle, "threadId">>, newest?: string) => (s.route.view === "enrolled" ? undefined : s.route.threadId) ?? s.last ?? newest;

export function requestedOpen(s: Selection<Pick<ThreadHandle, "threadId">>, route: Route): string | undefined {
  return route.view === "conversation" && s.active?.handle.threadId !== route.threadId ? route.threadId : undefined;
}

export function settleOpen<H extends Pick<ThreadHandle, "threadId">>(s: Selection<H>, out: Outcome<H>) {
  if (!out.ok) return { kind: "refused", state: { ...s, error: out.error } } as const;
  return { kind: "admitted", previous: s.active?.handle,
    state: { ...s, last: out.value.threadId, active: { handle: out.value, paused: false }, error: undefined } } as const;
}

export function applySelectionRoute<H extends Pick<ThreadHandle, "threadId">>(s: Selection<H>, route: Route) {
  return { state: { ...s, route, error: undefined, deletedFallback: route.threadId ? undefined : s.deletedFallback }, clearFocus: formatRoute(s.route) !== formatRoute(route) };
}

export function syncSelection<H extends Pick<ThreadHandle, "threadId">>(s: Selection<H>, id?: string) {
  const active = s.active;
  if (s.route.view !== "conversation") return active && !active.paused
    ? { kind: "pause", handle: active.handle, state: { ...s, active: { ...active, paused: true } } } as const
    : { kind: "unchanged" } as const;
  if (id !== undefined && active?.handle.threadId !== id) return { kind: "open", id } as const;
  const state = id === undefined || id === s.last ? s : { ...s, last: id };
  return active?.paused ? { kind: "resume", handle: active.handle, state: { ...state, active: { ...active, paused: false } } } as const
    : { kind: "remember", state } as const;
}

export function deleteSelection<H extends Pick<ThreadHandle, "threadId">>(s: Selection<H>, selected: string | undefined, deleted: ReadonlySet<string>, fallback?: string) {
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
