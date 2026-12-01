import { formatNumber, formatTokens, type Sum, type Translate } from "../../../ui-core/src";

export function tokenTotal(t: Translate, sum: Sum, incomplete: boolean, language: string, compact = false): string {
  if (sum.overflow) return t("common.inconsistent");
  if (sum.known === undefined) return t("analytics.noValue");
  const value = compact ? formatTokens(sum.known) : formatNumber(sum.known, language);
  return incomplete || sum.unknown > 0 ? t("usage.minimum", { value }) : value;
}

export function excludedUsageLabel(t: Translate, n: number): string {
  return t(n === 1 ? "usage.excludedOne" : "usage.excluded", { n });
}
