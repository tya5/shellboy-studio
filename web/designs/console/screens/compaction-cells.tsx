import { CompactValue } from "../system/components/CompactValue";
import { formatNumber, formatTokens, type CompactionEvent, type Translate } from "../../../ui-core/src";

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

function compactionInputLabel(t: Translate, event: CompactionEvent, format: (value: number) => string): string {
  const dash = t("compact.noInput");
  if (!event.triggerApplies && !event.afterApplies) return dash;
  const unavailable = t("common.notReadable");
  const before = !event.triggerApplies ? dash : event.triggerInput === undefined ? unavailable : format(event.triggerInput);
  const after = !event.afterApplies ? dash : event.afterPending ? t("compact.notYet")
    : event.afterInput === undefined ? unavailable : format(event.afterInput);
  return t("threadSettings.inputRange", { before, after });
}

export function CompactionInputCell({ t, event, language }: { t: Translate; event: CompactionEvent; language: string }) {
  return <CompactValue compact={compactionInputLabel(t, event, formatTokens)}
    exact={compactionInputLabel(t, event, value => formatNumber(value, language))} />;
}
