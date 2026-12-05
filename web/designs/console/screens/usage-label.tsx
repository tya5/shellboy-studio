import { formatNumber, formatTokens, type Sum, type Translate } from "../../../ui-core/src";

export function tokenTotal(t: Translate, sum: Sum, incomplete: boolean, language: string) {
  if (sum.overflow) return t("common.inconsistent");
  if (sum.known === undefined) return t("analytics.noValue");
  return tokenAmount(t, sum.known, language, incomplete || sum.unknown > 0);
}

export function exactTokens(value: number, language: string): string {
  return formatNumber(value, language, { maximumSignificantDigits: 21 });
}

export function tokenAmount(t: Translate, amount: number, language: string, lowerBound = false) {
  const label = (value: string) => lowerBound ? t("usage.minimum", { value }) : value;
  const exact = label(exactTokens(amount, language));
  return <span title={exact} aria-label={exact}>{label(formatTokens(amount, lowerBound))}</span>;
}

export function excludedUsageLabel(t: Translate, n: number): string {
  return t(n === 1 ? "usage.excludedOne" : "usage.excluded", { n });
}
