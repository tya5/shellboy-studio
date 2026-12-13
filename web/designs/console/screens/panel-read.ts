import { pageContinuationBlock } from "../../../data/src";
import type { SectionListRow } from "../system/components/Section";
import type { Translate } from "../../../ui-core/src/i18n";
type SectionRead = { value: unknown; loading: boolean; error?: unknown };

export function panelReadStatus(resource: SectionRead | undefined, disconnected?: boolean, partial?: boolean) {
  const loaded = resource?.value !== undefined;
  if (!disconnected && !loaded && !partial && resource?.loading) return "loading";
  if (disconnected || resource?.error !== undefined) return loaded ? "refreshFailed" : "unavailable";
}

export function panelContinuation(t: Translate, page: Parameters<typeof pageContinuationBlock>[0]) {
  const block = pageContinuationBlock(page);
  return { disabled: block !== undefined, disabledReason: block === undefined ? undefined : t(block === "unavailable" ? "common.notReadable" : "common.loadingRows") };
}


export function panelStatus(resource: SectionRead | undefined, disconnected: boolean | undefined, partial: boolean | undefined, loading: string, unavailable?: string, refreshFailed?: string) {
  const state = panelReadStatus(resource, disconnected, partial);
  return state && { loading, unavailable, refreshFailed }[state];
}

export function panelList(t: Translate, id: string, rows: readonly SectionListRow[], count?: number | string, continuation?: import("preact").ComponentChildren) {
  return { id, rows, count: typeof count === "number" ? count : undefined, continuation, showAll: (n?: number) => n === undefined ? t("panel.showList") : t("panel.showAll", { n }), back: t("panel.listBack") };
}
