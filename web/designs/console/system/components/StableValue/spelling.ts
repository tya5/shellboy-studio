import type { CountEvidence } from "../../../../../ui-core/src/accepted-page";

const countPayload = Symbol("count payload");
export type CountFact = { readonly [countPayload]: { readonly count: number; readonly exact: boolean } };

export type ExactCountFact = CountFact & { readonly [countPayload]: { readonly exact: true } };

/**
 * The constructor for an owner count: it takes only accepted evidence (`countFromCut`), and unknown
 * evidence gives no fact (Studio issue 558).
 */
export function countFact(evidence: { readonly count: number; readonly exact: true }): ExactCountFact;
export function countFact(evidence: NonNullable<CountEvidence>): CountFact;
export function countFact(evidence: CountEvidence): CountFact | undefined;
/** @deprecated A raw number is not owner evidence: pass `CountEvidence`, or `localCount` for a UI-local count. The remaining sites are listed in count-slots-allowlist.txt (Studio issue 558). */
export function countFact(count: number, exact?: true): ExactCountFact;
/** @deprecated See the evidence overload (Studio issue 558). */
export function countFact(count: number, exact: boolean): CountFact;
export function countFact(count: number | CountEvidence, exact = true): CountFact | undefined {
  if (typeof count === "number") return { [countPayload]: { count, exact } };
  return count && { [countPayload]: { count: count.count, exact: count.exact } };
}

/** An exact count the UI owns itself, such as the active filter count; never an owner count. */
export function localCount(count: number): ExactCountFact {
  return { [countPayload]: { count, exact: true } };
}

/** Continuation needs the exact total, never the lower bound or formatted text. */
export function hiddenCount(shown: number, known: number, fact?: CountFact): ExactCountFact | undefined {
  const value = fact?.[countPayload];
  const hidden = Math.max(known, value?.exact ? value.count : 0) - shown;
  return hidden > 0 ? countFact(hidden) : undefined;
}

/** Only shared renderers may turn a count fact into display text. */
export function fullCount(fact: CountFact | undefined, locale?: string, positiveOnly = true): string | undefined {
  if (!fact) return undefined;
  const { count, exact } = fact[countPayload];
  if (positiveOnly && !count) return undefined;
  return `${locale ? count.toLocaleString(locale) : count}${exact ? "" : "+"}`;
}

export function describeCount(fact: CountFact | undefined, locale = "en", caption?: (numeral: string) => string, lowerBound?: (caption: string) => string): string | undefined {
  const full = fullCount(fact, locale, false);
  if (full === undefined) return undefined;
  if (fact && !fact[countPayload].exact && lowerBound) {
    const numeral = full.slice(0, -1);
    return lowerBound(caption?.(numeral) ?? numeral);
  }
  return caption?.(full) ?? full;
}

export const maxBadgeSpelling = "9+";

export function cappedBadgeCount(fact: CountFact | undefined): string | undefined {
  return fact && fact[countPayload].count >= 10 ? maxBadgeSpelling : fullCount(fact);
}

const compactOptions = { notation: "compact", maximumFractionDigits: 1, roundingMode: "floor" } as const;

export function countSpelling(fact: CountFact | undefined, locale: string) {
  const raw = fact?.[countPayload];
  const full = fullCount(fact, locale, false);
  const text = raw && raw.count >= 1_000 ? `${raw.count.toLocaleString(locale, compactOptions)}${raw.exact ? "" : "+"}` : full;
  return { full, text };
}

export function phraseSpelling(fact: CountFact, locale: string, lowerBound?: (numeral: string) => string) {
  const { text, full } = countSpelling(fact, locale);
  if (!fact[countPayload].exact && lowerBound) {
    return { text: text && lowerBound(text.slice(0, -1)), full: full && lowerBound(full.slice(0, -1)) };
  }
  return { text, full };
}
