import { cappedBadgeCount, countSpelling, describeCount, fullCount, narrowCount, phraseSpelling, type CountFact } from "./spelling";
export { countFact, hiddenCount, type CountFact, type ExactCountFact } from "./spelling";
import type { ComponentChildren } from "preact";
import "./style.css";

import { formatBytes } from "../../../../../ui-core/src/format";

/** Keep high-capacity storage totals within the same short size slot. */
export function ByteSizeValue({ bytes }: { bytes?: number }) {
  const size = bytes === undefined ? undefined : bytes < 1024 ** 4 ? formatBytes(bytes)
    : bytes < 1024 ** 5 ? `${Math.floor(bytes / 1024 ** 4 * 10) / 10} TiB`
    : `${Math.floor(bytes / 1024 ** 5 * 10) / 10} PiB`;
  return <span data-stable-value="size" title={bytes === undefined ? undefined : formatBytes(bytes)}>{size}</span>;
}

export function StableValue({ kind, value, className }: { kind: "status" | "elapsed"; value?: ComponentChildren; className?: string }) {
  return <span data-stable-value={kind} class={className} title={typeof value === "string" ? value : undefined}>{value}</span>;
}

/** A localized wall-clock time is a complete value, not an elapsed caption. */
export function ClockTimeValue({ iso, value }: { iso: string; value: string }) {
  return <time data-stable-value="clock-time" dateTime={iso}>{value}</time>;
}

export function CountBadge({ count, className = "count", reserve = false }: { count?: CountFact; className?: string; reserve?: boolean }) {
  const text = reserve ? "9+" : cappedBadgeCount(count);
  return text ? <span class={reserve ? "count thread-item-pending-sizer" : className} data-count-badge={reserve ? undefined : ""} aria-hidden={reserve || undefined} title={reserve ? undefined : fullCount(count)}>{text}</span> : null;
}

export function CountValue({ fact, className, locale = "en", caption, numeralOnly = false, narrowCap }: { fact?: CountFact; className?: string; locale?: string; caption?: (numeral: string) => string; numeralOnly?: boolean; narrowCap?: 99 }) {
  const { text: numeral } = countSpelling(fact, locale);
  const text = numeral === undefined || numeralOnly ? numeral : caption?.(numeral) ?? numeral;
  const description = describeCount(fact, locale, caption);
  const narrow = narrowCount(fact, locale, narrowCap);
  const namesMatch = description === text && narrow === undefined;
  return <span class={className} data-stable-value="count" title={description}
    role={namesMatch ? undefined : "img"} aria-label={namesMatch ? undefined : description}>{narrow ? <><span data-count-wide="">{text}</span><span data-count-narrow="" hidden>{narrow}</span></> : text}</span>;
}

/** Inline prose keeps its sentence layout; each count still has a full localized tooltip. */
export function CountPhrase({ pattern, facts, lowerBound, locale = "en" }: { lowerBound?: (numeral: string) => string; pattern: string; facts: Readonly<Record<string, CountFact>>; locale?: string }) {
  return <>{pattern.split(/(\{\w+\})/g).map((part, i) => {
    const fact = part.startsWith("{") ? facts[part.slice(1, -1)] : undefined;
    if (!fact) return part;
    const { text, full } = phraseSpelling(fact, locale, lowerBound);
    return <span key={i} title={full} aria-label={full === text ? undefined : full} role={full === text ? undefined : "img"}>{text}</span>;
  })}</>;
}
