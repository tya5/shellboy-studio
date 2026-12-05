import { CompactValue } from "../system/components/CompactValue";
import { formatNumber, formatTokens, type Sum, type Translate } from "../../../ui-core/src";

export function tokenTotal(t: Translate, sum: Sum, incomplete: boolean, language: string) {
  if (sum.overflow) return t("common.inconsistent");
  if (sum.known === undefined) return t("analytics.noValue");
  return tokenAmount(t, sum.known, language, incomplete || sum.unknown > 0);
}

export function tokenAmount(t: Translate, amount: number, language: string, lowerBound = false) {
  const label = (value: string) => lowerBound ? t("usage.minimum", { value }) : value;
  const exact = label(formatNumber(amount, language, { maximumSignificantDigits: 21 }));
  return <CompactValue exact={exact} compact={label(formatTokens(amount, lowerBound))} />;
}

export function excludedUsageLabel(t: Translate, n: number): string {
  return t(n === 1 ? "usage.excludedOne" : "usage.excluded", { n });
}
