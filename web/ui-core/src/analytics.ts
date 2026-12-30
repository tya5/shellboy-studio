// Cost and compaction facts from `usage.get` (grouped) and `compact.list`. Sums keep the owner's
// known/unknown/overflow distinction: missing usage is never zero and nothing is estimated.
// Field shapes observed on Shellboy v0.10.0.

const obj = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** One owner counter: `known_sum`, `unknown_count`, `overflow`. */
export interface Sum {
  /** Sum of the values reported. Undefined when none was reported or the sum overflowed. */
  known: number | undefined;
  unknown: number;
  overflow: boolean;
}

export const EMPTY_SUM: Sum = { known: undefined, unknown: 0, overflow: false };

export function readSum(v: unknown): Sum {
  const m = obj(v);
  const value = num(m?.known_sum);
  const overflow = m?.overflow === true || (value !== undefined && !Number.isSafeInteger(value));
  return { known: overflow ? undefined : value, unknown: num(m?.unknown_count) ?? 0, overflow };
}

export function addSum(a: Sum, b: Sum): Sum {
  const known = a.known === undefined ? b.known : b.known === undefined ? a.known : a.known + b.known;
  const overflow = a.overflow || b.overflow || (known !== undefined && !Number.isSafeInteger(known));
  return { known: overflow ? undefined : known, unknown: a.unknown + b.unknown, overflow };
}

/** Input includes cached input (Shellboy's normalized usage). */
export interface TokenParts {
  input: Sum;
  cached: Sum;
  output: Sum;
}

export const EMPTY_PARTS: TokenParts = { input: EMPTY_SUM, cached: EMPTY_SUM, output: EMPTY_SUM };

const addParts = (a: TokenParts, b: TokenParts): TokenParts => ({
  input: addSum(a.input, b.input),
  cached: addSum(a.cached, b.cached),
  output: addSum(a.output, b.output),
});

export const partsIncomplete = (p: TokenParts): boolean =>
  [p.input, p.cached, p.output].some((s) => s.unknown > 0 || s.overflow);

export type Split = { uncached: number; cached: number; output: number; inconsistent: false } | { uncached: undefined; cached: number | undefined; output: number | undefined; inconsistent: boolean };

/** Uncached input needs both input and cached. A provider reporting cached over input is not repaired. */
export function splitParts(p: TokenParts): Split {
  const input = p.input.known;
  const cached = p.cached.known;
  const output = p.output.known;
  if (input !== undefined && cached !== undefined && cached <= input && output !== undefined)
    return { uncached: input - cached, cached, output, inconsistent: false };
  return { uncached: undefined, cached, output, inconsistent: input !== undefined && cached !== undefined && cached > input };
}

/** Weights for effective tokens. They are the reader's own, per browser, and are not prices. */
export interface Weights {
  cached: number;
  output: number;
}

export const DEFAULT_WEIGHTS: Weights = { cached: 0.1, output: 5 };

/** uncached + cached x n + output x m. Undefined when a needed counter is missing. */
export function effectiveTokens(p: TokenParts, w: Weights): number | undefined {
  if (partsIncomplete(p)) return undefined;
  const s = splitParts(p);
  if (s.uncached === undefined) return undefined;
  return s.uncached + s.cached * w.cached + s.output * w.output;
}

/** Keep a known contribution separate from the number of requests it leaves out. */
function knownUsage(value: number | undefined, ...unknown: number[]) {
  return { value: value !== undefined && Number.isFinite(value) ? value : undefined, excluded: Math.max(0, ...unknown) };
}

interface CachePairs { input: bigint; cached: bigint; count: number; excluded: number; inconsistent: boolean }

function readCachePairs(value: unknown): CachePairs | undefined {
  const cache = obj(value);
  const input = str(cache?.paired_input_tokens);
  const cached = str(cache?.paired_cached_tokens);
  const excluded = num(cache?.unknown_pair_count);
  const count = num(cache?.paired_count);
  if (count === undefined || input === undefined || cached === undefined || !/^\d{1,39}$/.test(input) || !/^\d{1,39}$/.test(cached) || excluded === undefined) return;
  return { input: BigInt(input), cached: BigInt(cached), count, excluded, inconsistent: BigInt(cached) > BigInt(input) };
}

function pairedUsage(p: TokenParts, excluded = 0, pairs?: CachePairs) {
  const missing = knownUsage(undefined, excluded, pairs?.excluded ?? 0, p.input.unknown, p.cached.unknown).excluded;
  if (pairs && !pairs.count) return { input: undefined, cached: undefined, excluded: missing };
  if (pairs) return { input: Number(pairs.input), cached: Number(pairs.cached), excluded: missing };
  return { input: missing ? undefined : p.input.known, cached: missing ? undefined : p.cached.known, excluded: missing };
}

/** The denominator is the input of the very same requests as the numerator. */
export function cacheRate(p: TokenParts, excluded = 0, pairs?: CachePairs) {
  const pair = pairedUsage(p, excluded, pairs);
  const { input, cached } = pair;
  return knownUsage(!pairs?.inconsistent && input !== undefined && cached !== undefined && input > 0 && cached >= 0 && cached <= input ? cached / input : undefined, pair.excluded);
}

export function usageCache(p: TokenParts, cache: unknown) {
  return cacheRate(p, num(obj(cache)?.unknown_pair_count), readCachePairs(cache));
}

function knownSplit(p: TokenParts, excluded = 0, pairs?: CachePairs) {
  const pair = pairedUsage(p, excluded, pairs);
  const uncached = pairs ? pairs.count && !pairs.inconsistent ? Number(pairs.input - pairs.cached) : undefined
    : pair.input !== undefined && pair.cached !== undefined && pair.cached <= pair.input ? pair.input - pair.cached : undefined;
  return { ...knownUsage(uncached, pair.excluded), cached: p.cached.known, output: p.output.known,
    inconsistent: !!pairs?.inconsistent || (pair.input !== undefined && pair.cached !== undefined && pair.cached > pair.input) };
}

export interface UsageGroup {
  key: string;
  /** Conversation requests in the terminal states completed, failed and incomplete. */
  conversation: TokenParts;
  requests: number;
  /** Summary requests of compactions. */
  summary: TokenParts;
  compactions: number;
  summaryRequests: number;
  mapRequests: number;
  reduceRequests: number;
  /** Requests whose input is known, and the sum behind the mean. Percentiles don't merge across windows. */
  inputKnown: number;
  inputMeanSum: number;
  inputMax: number | undefined;
  /** Terminal requests without a cached/input pair. */
  unknownPairs: number;
  cachePairs?: CachePairs;
}

const TERMINAL = ["completed", "failed", "incomplete"];

export function terminalUsage(value: unknown) {
  const attempts = obj(value) ?? {};
  let conversation = EMPTY_PARTS;
  let requests = 0;
  for (const state of TERMINAL) {
    const a = obj(attempts[state]);
    if (!a) continue;
    requests += num(a.count) ?? 0;
    conversation = addParts(conversation, { input: readSum(a.input_tokens), cached: readSum(a.cached_tokens), output: readSum(a.output_tokens) });
  }
  return { conversation, requests };
}

export function readTokenParts(value: unknown): TokenParts {
  const p = obj(value);
  return { input: readSum(p?.input_tokens), cached: readSum(p?.cached_tokens), output: readSum(p?.output_tokens) };
}

export function readGroup(item: unknown): UsageGroup | undefined {
  const it = obj(item);
  const key = str(it?.key);
  if (!it || !key) return undefined;
  const { conversation, requests } = terminalUsage(it.model_attempts);
  const c = obj(it.compaction) ?? {};
  const perRequest = obj(it.input_per_request) ?? {};
  const inputKnown = num(perRequest.known_count) ?? 0;
  return {
    key,
    conversation,
    requests,
    summary: readTokenParts(c),
    compactions: num(c.compactions) ?? 0,
    summaryRequests: num(c.requests) ?? 0,
    mapRequests: num(c.map_requests) ?? 0,
    reduceRequests: num(c.reduce_requests) ?? 0,
    inputKnown,
    inputMeanSum: (num(perRequest.mean) ?? 0) * inputKnown,
    inputMax: num(perRequest.max),
    unknownPairs: num(obj(it.cache)?.unknown_pair_count) ?? 0,
    cachePairs: readCachePairs(it.cache),
  };
}

/** The same group can recur in several scan windows; counters add, percentiles and ratios don't. */
export function mergeGroups(a: UsageGroup, b: UsageGroup): UsageGroup {
  const aPairs = a.cachePairs;
  const bPairs = b.cachePairs;
  return {
    key: a.key,
    conversation: addParts(a.conversation, b.conversation),
    requests: a.requests + b.requests,
    summary: addParts(a.summary, b.summary),
    compactions: a.compactions + b.compactions,
    summaryRequests: a.summaryRequests + b.summaryRequests,
    mapRequests: a.mapRequests + b.mapRequests,
    reduceRequests: a.reduceRequests + b.reduceRequests,
    inputKnown: a.inputKnown + b.inputKnown,
    inputMeanSum: a.inputMeanSum + b.inputMeanSum,
    inputMax: a.inputMax === undefined ? b.inputMax : b.inputMax === undefined ? a.inputMax : Math.max(a.inputMax, b.inputMax),
    unknownPairs: a.unknownPairs + b.unknownPairs,
    cachePairs: aPairs && bPairs ? { input: aPairs.input + bPairs.input, cached: aPairs.cached + bPairs.cached, count: aPairs.count + bPairs.count, inconsistent: aPairs.inconsistent || bPairs.inconsistent, excluded: aPairs.excluded + bPairs.excluded } : !a.requests ? bPairs : !b.requests ? aPairs : undefined,
  };
}

export const meanInput = (g: UsageGroup): number | undefined => (g.inputKnown > 0 ? g.inputMeanSum / g.inputKnown : undefined);

export function totalGroups(groups: readonly UsageGroup[]): UsageGroup | undefined {
  if (groups.length === 0) return undefined;
  return groups.reduce((a, b) => mergeGroups(a, b));
}

/** What one walk really covered, added up from each scan window's own report. */
export interface WalkCoverage {
  windows: number;
  matchedAttempts: number;
  matchedCompactions: number;
  excludedTime: number;
  unknownTimeCompactions: number;
  malformedCompactions: number;
  scannedCandidates: number;
  elapsedMs: number;
  scopeIncomplete?: boolean;
}

export const EMPTY_COVERAGE: WalkCoverage = { windows: 0, matchedAttempts: 0, matchedCompactions: 0, excludedTime: 0, unknownTimeCompactions: 0, malformedCompactions: 0, scannedCandidates: 0, elapsedMs: 0 };

export function addCoverage(c: WalkCoverage, page: Record<string, unknown>): WalkCoverage {
  return {
    windows: c.windows + 1,
    ...(c.scopeIncomplete || page.scope_complete === false ? { scopeIncomplete: true } : {}),
    matchedAttempts: c.matchedAttempts + (num(page.matched_attempts) ?? 0),
    matchedCompactions: c.matchedCompactions + (num(page.matched_compactions) ?? 0),
    excludedTime: c.excludedTime + (num(page.excluded_time_count) ?? 0),
    unknownTimeCompactions: c.unknownTimeCompactions + (num(page.unknown_time_compaction_records) ?? 0),
    malformedCompactions: c.malformedCompactions + (num(page.malformed_compaction_records) ?? 0),
    scannedCandidates: c.scannedCandidates + (num(page.scanned_candidates) ?? 0),
    elapsedMs: c.elapsedMs + (num(page.elapsed_ms) ?? 0),
  };
}

// ---- the period ----

export const PERIODS = [1, 7, 14, 31] as const;
export type PeriodDays = (typeof PERIODS)[number];

const pad = (n: number): string => String(n).padStart(2, "0");

/** `+09:00` from minutes east of UTC: the owner buckets days by this fixed offset. */
export function zoneOf(offsetMinutes: number): string {
  const abs = Math.abs(offsetMinutes);
  return `${offsetMinutes < 0 ? "-" : "+"}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

const dayKey = (ms: number, offsetMinutes: number): string => new Date(ms + offsetMinutes * 60_000).toISOString().slice(0, 10);

const DAY_MS = 86_400_000;

export function presetDuration(period: Period & { kind: "days" | "rolling" }): number {
  return (period.kind === "rolling" ? 1 : period.days) * DAY_MS;
}

export interface Period {
  days: PeriodDays;
  since: string;
  until: string;
  zone: string;
  /** Fixed offset captured with the interval, used by hourly projections. */
  offsetMinutes: number;
  /** Every calendar day of the period, oldest first. */
  dayKeys: string[];
}

/** The stored days preference does not change the length of a rolling selection. */
export function periodBucket(period: Pick<Period, "days"> & { kind: "days" | "rolling" }): "hour" | "day" {
  return period.kind === "rolling" || period.days === 1 ? "hour" : "day";
}

/** Browser calendar day at the same fixed offset used by Analytics periods. */
export function calendarDayBounds(nowMs: number, offsetMinutes: number) {
  const offsetMs = offsetMinutes * 60_000;
  const start = Math.floor((nowMs + offsetMs) / DAY_MS) * DAY_MS - offsetMs;
  return { start, end: start + DAY_MS };
}

/** From the start of the first calendar day to now, in the reader's offset. Always within the owner's 31 days. */
export function periodOf(days: PeriodDays, nowMs: number, offsetMinutes: number): Period {
  const { start: startOfToday } = calendarDayBounds(nowMs, offsetMinutes);
  const start = startOfToday - (days - 1) * DAY_MS;
  const dayKeys: string[] = [];
  for (let i = 0; i < days; i++) dayKeys.push(dayKey(start + i * DAY_MS, offsetMinutes));
  return { days, since: new Date(start).toISOString(), until: new Date(nowMs).toISOString(), zone: zoneOf(offsetMinutes), offsetMinutes, dayKeys };
}

/** `until` is exclusive, so a read ending on a boundary last covered the preceding bucket. */
export function lastReadBucket(period: Period & { kind: "days" | "rolling" }): { start: number; key: string } {
  const hourly = periodBucket(period) === "hour";
  const size = hourly ? HOUR_MS : DAY_MS;
  const offset = period.offsetMinutes * 60_000;
  const start = Math.floor((Date.parse(period.until) - 1 + offset) / size) * size - offset;
  return { start, key: hourly ? hourKey(start, period.offsetMinutes, period.zone) : dayKey(start, period.offsetMinutes) };
}

/** Extend the accepted period without changing the bounds of already-read buckets. */
export function extendPeriod<P extends Period>(period: P, now: number): P {
  const offset = period.offsetMinutes * 60_000;
  const dayKeys = [...period.dayKeys];
  const today = Math.floor((now - 1 + offset) / DAY_MS);
  for (let day = Math.floor((Date.parse(period.until) - 1 + offset) / DAY_MS) + 1; day <= today; day++) {
    const key = dayKey(day * DAY_MS - offset, period.offsetMinutes);
    if (key !== dayKeys.at(-1)) dayKeys.push(key);
  }
  return { ...period, until: new Date(now).toISOString(), dayKeys };
}

// ---- chart scale ----

/** The smallest of 1, 2, 5 x 10^k at or above the value. */
export function niceMax(value: number): number {
  if (!(value > 0)) return 1;
  const base = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 5, 10]) if (step * base >= value) return step * base;
  return 10 * base;
}

// ---- compaction events ----

const compactionInputCount = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;

export interface CompactionEvent {
  id: string;
  at: string | undefined;
  /** Owner words: automatic_reduction, manual kinds, spill, ... */
  kind: string;
  reason: string | undefined;
  state: string | undefined;
  /** Input tokens that triggered it; only automatic events report this. */
  triggerInput: number | undefined;
  triggerApplies: boolean;
  autoAt: number | undefined;
  /** Input tokens of the first request after adoption. */
  afterInput: number | undefined;
  afterAttempt: string | undefined;
  /** True when the owner carries the key: an adopted summary, not inherited by a fork. */
  afterApplies: boolean;
  afterPending: boolean;
  summary: TokenParts | undefined;
  summaryRequests: number | undefined;
  sourceCharacters: number | undefined;
  summaryCharacters: number | undefined;
}

export function readCompactionEvent(item: unknown): CompactionEvent | undefined {
  const it = obj(item);
  const id = str(it?.event_id) ?? str(it?.attempt_id) ?? str(it?.operation_id);
  if (!it || !id) return undefined;
  const metrics = obj(it.metrics) ?? {};
  const trigger = obj(it.trigger);
  const usage = obj(metrics.summary_usage);
  return {
    id,
    at: str(it.at),
    kind: str(it.kind) ?? "unknown",
    reason: str(it.reason) ?? undefined,
    state: str(it.state),
    triggerInput: compactionInputCount(trigger?.input_tokens),
    triggerApplies: trigger ? Object.hasOwn(trigger, "input_tokens") : Object.hasOwn(it, "trigger"),
    autoAt: num(trigger?.auto_at_tokens),
    afterInput: compactionInputCount(it.post_compaction_input_tokens),
    afterAttempt: str(it.post_compaction_attempt_id),
    afterApplies: Object.hasOwn(it, "post_compaction_input_tokens"),
    afterPending: it.post_compaction_input_tokens === null,
    summary: usage ? { input: readSum(usage.input_tokens), cached: readSum(usage.cached_tokens), output: readSum(usage.output_tokens) } : undefined,
    summaryRequests: num(usage?.requests),
    sourceCharacters: num(metrics.source_characters),
    summaryCharacters: num(metrics.summary_characters),
  };
}

// ---- what the charts draw ----

export interface DayFacts {
  key: string;
  /** The owner returned this day. Otherwise every value is absent, and absent isn't zero. */
  recorded: boolean;
  uncached: number | undefined;
  cached: number | undefined;
  output: number | undefined;
  summaryUncached: number | undefined;
  summaryCached: number | undefined;
  summaryOutput: number | undefined;
  /** Conversation plus summary requests, with the reader's weights. */
  effective: number | undefined;
  effectiveLowerBound: boolean;
  summaryEffective: number | undefined;
  rate: ReturnType<typeof cacheRate>;
  compactions: number;
  requests: number;
  /** Some records had no value, so sums are lower bounds. */
  incomplete: boolean;
  excluded: number;
  /** A provider reported more cached than input; the split isn't drawn. */
  inconsistent: boolean;
}

function effectiveBound(p: TokenParts, w: Weights, requests: number, excluded = 0, pairs?: CachePairs) {
  const split = knownSplit(p, excluded, pairs);
  const { cached, output } = p;
  const values = [split.value, cached.known, output.known];
  const value = values.some(n => n !== undefined) ? (split.value ?? 0) + (cached.known ?? 0) * w.cached + (output.known ?? 0) * w.output : undefined;
  const known = knownUsage(value, split.excluded, output.unknown);
  return { value: requests ? known.value : undefined, excluded: known.excluded,
    lowerBound: requests > 0 && (known.excluded > 0 || values.some(n => n === undefined) || partsIncomplete(p)) };
}

function combineEffective(parts: readonly ReturnType<typeof effectiveBound>[]) {
  const values = parts.flatMap(part => part.value === undefined ? [] : [part.value]);
  const value = values.reduce((sum, n) => sum + n, 0);
  return { value: values.length && Number.isFinite(value) ? value : undefined, lowerBound: parts.some(part => part.lowerBound), excluded: parts.reduce((sum, part) => sum + part.excluded, 0) };
}

function summaryEffectiveOf(g: UsageGroup, w: Weights) {
  return effectiveBound(g.summary, w, g.summaryRequests);
}

export function groupEffective(g: UsageGroup, w: Weights) {
  return combineEffective([
    effectiveBound(g.conversation, w, g.requests, g.unknownPairs, g.cachePairs),
    summaryEffectiveOf(g, w),
  ]);
}

export const groupIncomplete = (g: UsageGroup): boolean =>
  partsIncomplete(g.conversation) || (g.summaryRequests > 0 && partsIncomplete(g.summary)) || g.unknownPairs > 0;

export function dayFacts(dayKeys: readonly string[], groups: ReadonlyMap<string, UsageGroup>, w: Weights): DayFacts[] {
  return dayKeys.map((key) => {
    const g = groups.get(key);
    if (!g) return { key, recorded: false, uncached: undefined, cached: undefined, output: undefined, summaryUncached: undefined, summaryCached: undefined, summaryOutput: undefined, effective: undefined, effectiveLowerBound: false, summaryEffective: undefined, rate: knownUsage(undefined), compactions: 0, requests: 0, incomplete: false, excluded: 0, inconsistent: false };
    const c = knownSplit(g.conversation, g.unknownPairs, g.cachePairs);
    const s = knownSplit(g.summary);
    const effective = groupEffective(g, w);
    return {
      key,
      recorded: true,
      uncached: c.value,
      cached: c.cached,
      output: c.output,
      summaryUncached: s.value,
      summaryCached: s.cached,
      summaryOutput: s.output,
      effective: effective.value,
      effectiveLowerBound: effective.lowerBound,
      summaryEffective: g.summaryRequests ? summaryEffectiveOf(g, w).value : 0,
      rate: cacheRate(g.conversation, g.unknownPairs, g.cachePairs),
      compactions: g.compactions,
      requests: g.requests,
      incomplete: groupIncomplete(g),
      excluded: effective.excluded,
      inconsistent: c.inconsistent || s.inconsistent,
    };
  });
}

export interface PeriodTotals {
  effective: number | undefined;
  effectiveLowerBound: boolean;
  summaryEffective: number | undefined;
  summaryEffectiveLowerBound: boolean;
  rate: ReturnType<typeof cacheRate>;
  compactions: number;
  summaryRequests: number;
  requests: number;
  incomplete: boolean;
  excluded: number;
  days: number;
}

export function periodTotals(groups: ReadonlyMap<string, UsageGroup>, w: Weights): PeriodTotals {
  const all = [...groups.values()];
  const total = totalGroups(all);
  if (!total) return { effective: undefined, effectiveLowerBound: false, summaryEffective: undefined, summaryEffectiveLowerBound: false, rate: knownUsage(undefined), compactions: 0, summaryRequests: 0, requests: 0, incomplete: false, excluded: 0, days: 0 };
  const effective = combineEffective(all.map(group => groupEffective(group, w)));
  const summary = combineEffective(all.map(group => summaryEffectiveOf(group, w)));
  return {
    effective: effective.value,
    effectiveLowerBound: effective.lowerBound,
    summaryEffective: summary.value,
    summaryEffectiveLowerBound: summary.lowerBound,
    rate: cacheRate(total.conversation, total.unknownPairs, total.cachePairs),
    compactions: total.compactions,
    summaryRequests: total.summaryRequests,
    requests: total.requests,
    incomplete: all.some(groupIncomplete),
    excluded: effective.excluded,
    days: all.length,
  };
}

/** Raw token parts without overlaps. Unknown counters are not zero. */
export function rankingParts(group: UsageGroup) {
  const c = knownSplit(group.conversation, group.unknownPairs, group.cachePairs);
  const s = group.summary;
  const sum = (a: number | undefined, b: number | undefined) => {
    const n = (a ?? 0) + (b ?? 0);
    return (a !== undefined || b !== undefined) && Number.isSafeInteger(n) ? n : undefined;
  };
  return [knownUsage(group.requests ? sum(c.value, c.output) : 0, c.excluded, group.conversation.output.unknown),
    knownUsage(group.requests ? c.cached : 0, group.conversation.cached.unknown),
    knownUsage(group.summaryRequests ? sum(s.input.known, s.output.known) : 0, s.input.unknown, s.output.unknown)] as const;
}

const HOUR_MS = 3_600_000;

type Interval = Pick<Period, "since" | "until" | "zone" | "offsetMinutes">;

export function rollingBounds(untilMs: number, offsetMinutes: number): Interval {
  return { since: new Date(untilMs - DAY_MS).toISOString(), until: new Date(untilMs).toISOString(), zone: zoneOf(offsetMinutes), offsetMinutes };
}

export function rollingPeriod(untilMs: number, offsetMinutes: number) {
  return hourlyPeriod(rollingBounds(untilMs, offsetMinutes));
}

function hourKey(start: number, offsetMinutes: number, zone: string): string {
  return new Date(start + offsetMinutes * 60_000).toISOString().slice(0, 19) + zone;
}

export function hourlyPeriod({ since, until, offsetMinutes, zone }: Interval) {
  const sinceMs = Date.parse(since);
  const untilMs = Date.parse(until);
  const offset = offsetMinutes * 60_000;
  const local = (ms: number) => new Date(ms + offset).toISOString();
  const hours = [];
  for (let start = Math.floor((sinceMs + offset) / HOUR_MS) * HOUR_MS - offset; start < untilMs; start += HOUR_MS) {
    const since = Math.max(start, sinceMs);
    const until = Math.min(start + HOUR_MS, untilMs);
    hours.push({ key: hourKey(start, offsetMinutes, zone), label: local(start).slice(11, 16),
      since: local(since).slice(0, -1) + zone, until: local(until).slice(0, -1) + zone, partial: until - since < HOUR_MS });
  }
  return { since, until, zone, offsetMinutes, hours };
}

/** Use the exact Overview rolling bounds for the ordinary period-based usage walks. */
export function rollingUsagePeriod(untilMs: number, offsetMinutes: number, days: PeriodDays): Period {
  const interval = rollingBounds(untilMs, offsetMinutes);
  const dayKeys: string[] = [];
  const offsetMs = offsetMinutes * 60_000;
  const startDay = Math.floor((Date.parse(interval.since) + offsetMs) / DAY_MS) * DAY_MS - offsetMs;
  for (let day = startDay; day < Date.parse(interval.until); day += DAY_MS) dayKeys.push(dayKey(day, offsetMinutes));
  return { days, since: interval.since, until: interval.until, zone: interval.zone, offsetMinutes, dayKeys };
}

export function hourlyTotals(groups: readonly UsageGroup[]) {
  const total = totalGroups(groups);
  const split = total && knownSplit(total.conversation, total.unknownPairs, total.cachePairs);
  return { requests: total && Number.isSafeInteger(total.requests) ? total.requests : undefined,
    uncached: split?.value, share: total && cacheRate(total.conversation, total.unknownPairs, total.cachePairs).value, excluded: split?.excluded ?? 0 };
}

/** Exact change needs a reported pair; only the relative change needs a nonzero baseline. */
export function usageChange(current: number | undefined, previous: number | undefined) {
  if (current === undefined || previous === undefined || !Number.isSafeInteger(current) || !Number.isSafeInteger(previous) || current < 0 || previous < 0) return undefined;
  const difference = current - previous;
  return { difference, ratio: previous > 0 ? difference / previous : undefined };
}
