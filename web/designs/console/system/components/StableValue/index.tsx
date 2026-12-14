import type { ComponentChildren } from "preact";
import "./style.css";

export function StableValue({ kind, value, className }: { kind: "status" | "elapsed"; value?: ComponentChildren; className?: string }) {
  return <span data-stable-value={kind} class={className} title={typeof value === "string" ? value : undefined}>{value}</span>;
}

const countPayload = Symbol("count payload");
export type CountFact = { readonly [countPayload]: { readonly count: number; readonly exact: boolean } };

export function countFact(count: number, exact = true): CountFact {
  return { [countPayload]: { count, exact } };
}

/** Continuation needs the exact total, never the lower bound or formatted text. */
export function hiddenCount(shown: number, known: number, fact?: CountFact): CountFact | undefined {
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

export function cappedBadgeCount(fact: CountFact | undefined): string | undefined {
  return fact && fact[countPayload].count >= 10 ? "9+" : fullCount(fact);
}

export function CountBadge({ count, className = "count" }: { count?: CountFact; className?: string }) {
  const text = cappedBadgeCount(count);
  return text ? <span class={className} data-count-badge="" title={fullCount(count)}>{text}</span> : null;
}

const compactOptions = { notation: "compact", maximumFractionDigits: 1, roundingMode: "floor" } as const;

function countSpelling(fact: CountFact | undefined, locale: string) {
  const raw = fact?.[countPayload];
  const full = fullCount(fact, locale, false);
  const text = raw && raw.count >= 1_000 ? `${raw.count.toLocaleString(locale, compactOptions)}${raw.exact ? "" : "+"}` : full;
  return { full, text };
}

export function CountValue({ fact, className, locale = "en", caption, numeralOnly = false, narrowCap }: { fact?: CountFact; className?: string; locale?: string; caption?: (numeral: string) => string; numeralOnly?: boolean; narrowCap?: 99 }) {
  const { text: numeral } = countSpelling(fact, locale);
  const text = numeral === undefined || numeralOnly ? numeral : caption?.(numeral) ?? numeral;
  const description = describeCount(fact, locale, caption);
  const raw = fact?.[countPayload];
  const narrow = narrowCap && raw && raw.count > narrowCap ? `${narrowCap.toLocaleString(locale)}+` : undefined;
  const namesMatch = description === text && narrow === undefined;
  return <span class={className} data-stable-value="count" title={description}
    role={namesMatch ? undefined : "img"} aria-label={namesMatch ? undefined : description}>{narrow ? <><span data-count-wide="">{text}</span><span data-count-narrow="" hidden>{narrow}</span></> : text}</span>;
}

/** Inline prose keeps its sentence layout; each count still has a full localized tooltip. */
export function CountPhrase({ pattern, facts, lowerBound, locale = "en" }: { lowerBound?: (numeral: string) => string; pattern: string; facts: Readonly<Record<string, CountFact>>; locale?: string }) {
  return <>{pattern.split(/(\{\w+\})/g).map((part, i) => {
    const fact = part.startsWith("{") ? facts[part.slice(1, -1)] : undefined;
    if (!fact) return part;
    const spelling = countSpelling(fact, locale);
    const format = (value?: string) => !fact[countPayload].exact && lowerBound && value ? lowerBound(value.slice(0, -1)) : value;
    const text = format(spelling.text);
    const full = format(spelling.full);
    return <span key={i} title={full} aria-label={full === text ? undefined : full} role={full === text ? undefined : "img"}>{text}</span>;
  })}</>;
}
