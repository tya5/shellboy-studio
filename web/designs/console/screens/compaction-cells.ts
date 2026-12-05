import { formatTokens, type CompactionEvent, type Translate } from "../../../ui-core/src";

const kinds = new Map<string, Parameters<Translate>[0]>([
  ["automatic_reduction", "compact.automatic"],
  ["summary", "compact.summaryKind"],
  ["spill", "compact.spill"],
  ["restore", "compact.restore"],
  ["compact", "compact.compactKind"],
]);

export function compactionKindLabel(t: Translate, kind: string): string | undefined {
  const key = kinds.get(kind);
  return key === undefined ? undefined : t(key);
}

export function compactionInputLabel(t: Translate, event: CompactionEvent): string {
  const dash = t("compact.noInput");
  if (!event.triggerApplies && !event.afterApplies) return dash;
  const unavailable = t("common.notReadable");
  const before = !event.triggerApplies ? dash : event.triggerInput === undefined ? unavailable : formatTokens(event.triggerInput);
  const after = !event.afterApplies ? dash : event.afterPending ? t("compact.notYet")
    : event.afterInput === undefined ? unavailable : formatTokens(event.afterInput);
  return t("threadSettings.inputRange", { before, after });
}
