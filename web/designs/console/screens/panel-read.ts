import type { SectionState } from "../system/section/spec";

type SectionRead = { value: unknown; loading: boolean; error?: unknown };

export function panelReadStatus(resource: SectionRead | undefined, disconnected?: boolean, partial?: boolean) {
  const loaded = resource?.value !== undefined;
  if (!disconnected && !loaded && !partial && resource?.loading) return "loading";
  if (disconnected || resource?.error !== undefined) return loaded ? "refreshFailed" : "unavailable";
}

/** PageRun owns empty eligibility; request activity can only show first loading. */
export function panelPageState(page: { loaded?: boolean; loading: boolean; error?: unknown; emptyAllowed?: boolean } | undefined,
  disconnected: boolean, waiting = page?.loading ?? true): SectionState {
  const read = panelReadStatus({ value: page?.loaded ? true : undefined, loading: waiting, error: page?.error }, disconnected);
  if (read === "refreshFailed") return "stale";
  if (read === "unavailable") return disconnected ? "unavailable" : "failed";
  if (read === "loading") return "loading";
  return page?.emptyAllowed ? "empty" : "ready";
}
