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
export function hiddenCount(shown: number, known: number, fact?: CountFact): number | undefined {
  const value = fact?.[countPayload];
  const hidden = Math.max(known, value?.exact ? value.count : 0) - shown;
  return hidden > 0 ? hidden : undefined;
}

/** Only shared renderers may turn a count fact into display text. */
export function fullCount(fact: CountFact | undefined, locale?: string, positiveOnly = true): string | undefined {
  if (!fact) return undefined;
  const { count, exact } = fact[countPayload];
  if (positiveOnly && !count) return undefined;
  return `${locale ? count.toLocaleString(locale) : count}${exact ? "" : "+"}`;
}

export function cappedBadgeCount(fact: CountFact | undefined): string | undefined {
  return fact && fact[countPayload].count >= 10 ? "9+" : fullCount(fact);
}

export function CountBadge({ count, className = "count" }: { count?: CountFact; className?: string }) {
  const text = cappedBadgeCount(count);
  return text ? <span class={className} data-count-badge="" title={fullCount(count)}>{text}</span> : null;
}

const compactOptions = { notation: "compact", maximumFractionDigits: 1, roundingMode: "floor" } as const;

export function CountValue({ fact, className, locale = "en", caption }: { fact?: CountFact; className?: string; locale?: string; caption?: (numeral: string) => string }) {
  const raw = fact?.[countPayload];
  const full = fullCount(fact, locale, false);
  const numeral = raw && raw.count >= 1_000 ? `${raw.count.toLocaleString(locale, compactOptions)}${raw.exact ? "" : "+"}` : full;
  const text = numeral === undefined ? undefined : caption?.(numeral) ?? numeral;
  const description = full === undefined ? undefined : caption?.(full) ?? full;
  return <span class={className} data-stable-value="count" title={description}
    role={description === text ? undefined : "img"} aria-label={description === text ? undefined : description}>{text}</span>;
}
