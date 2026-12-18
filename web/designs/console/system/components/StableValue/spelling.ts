const countPayload = Symbol("count payload");
export type CountFact = { readonly [countPayload]: { readonly count: number; readonly exact: boolean } };

export type ExactCountFact = CountFact & { readonly [countPayload]: { readonly exact: true } };

export function countFact(count: number, exact?: true): ExactCountFact;
export function countFact(count: number, exact: boolean): CountFact;
export function countFact(count: number, exact = true): CountFact {
  return { [countPayload]: { count, exact } };
}

/** Sum of owner counts; an absent part is unknown, so it makes the sum a lower bound. Absent when every part is unknown. */
export function sumCounts(...facts: readonly (CountFact | undefined)[]): CountFact | undefined {
  if (facts.every(fact => !fact)) return undefined;
  return countFact(facts.reduce((n, fact) => n + (fact?.[countPayload].count ?? 0), 0), facts.every(fact => fact?.[countPayload].exact));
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
