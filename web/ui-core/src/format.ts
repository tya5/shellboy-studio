// Formatting of measured values. No estimates: an absent value stays absent for the caller.

export function formatTokens(n: number, lowerBound = false): string {
  if (Math.abs(n) < 1000) return String(lowerBound ? Math.floor(n) : Math.round(n));
  const units = ["k", "M", "B", "T"];
  let value = n;
  let unit = -1;
  while (Math.abs(value) >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  let digits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(value))));
  const scale = 10 ** digits;
  let rounded = lowerBound ? Math.floor(value * scale) / scale : Number(value.toFixed(digits));
  if (Math.abs(rounded) >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
    digits = Math.max(0, 2 - Math.floor(Math.log10(Math.abs(value))));
    const nextScale = 10 ** digits;
    rounded = lowerBound ? Math.floor(value * nextScale) / nextScale : Number(value.toFixed(digits));
  }
  return `${rounded}${units[unit]}`;
}

const trim = (x: number): string => {
  const s = x.toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
};

export function formatDuration(ms: number): string {
  if (ms < 0) return "0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  if (m < 60) return `${m}m ${total % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** A count that may be a lower bound: `17+` when not exact (zero stays zero). */
export function formatCount(c: { count: number; exact: boolean } | undefined): number | `${number}+` | undefined {
  if (!c) return undefined;
  return c.exact || c.count === 0 ? c.count : `${c.count}+`;
}

export function elapsedSeconds(iso: string | undefined, nowMs: number): number | undefined {
  const at = parseTime(iso);
  return at === undefined ? undefined : Math.max(0, Math.floor((nowMs - at) / 1000));
}

export function formatAge(iso: string | undefined, nowMs: number): string | undefined {
  const s = elapsedSeconds(iso, nowMs);
  if (s === undefined) return undefined;
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export const parseTime = (iso: string | undefined): number | undefined => {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? undefined : t;
};

const pad = (n: number): string => String(n).padStart(2, "0");

/** Stable local calendar-day key for the existing display clock. */
export function localDateKey(nowMs: number): string {
  const date = new Date(nowMs);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language, options).format(value);
}

export function formatDate(value: number | Date, language: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(language, options).format(value);
}

/** An instant as the UI language writes a date and time: the one shared time value (Section's `time`, Studio issue 658). */
export function formatDateTime(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });
}

/** Calendar bucket keys are not instants in the viewer's time zone. */
export function formatDayKey(key: string, language: string): string {
  return formatDate(new Date(`${key}T00:00:00Z`), language, { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Local wall-clock time today; otherwise the UI-language date followed by that time. */
export function formatClock(
  iso: string | undefined,
  seconds = false,
  now: number | string = Date.now(),
  language: string = "en",
): string | undefined {
  const at = parseTime(iso);
  if (at === undefined) return undefined;
  const date = new Date(at);
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const time = seconds ? `${hm}:${pad(date.getSeconds())}` : hm;
  const todayKey = typeof now === "number" ? localDateKey(now) : now;
  if (localDateKey(at) === todayKey) return time;
  const todayYear = Number(todayKey.slice(0, 4));
  const datePart = formatDate(date, language, {
    month: "numeric",
    day: "numeric",
    ...(date.getFullYear() !== todayYear ? { year: "numeric" } : {}),
  });
  return `${datePart} ${time}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KiB`;
  if (n < 1024 ** 3) return `${trim(n / (1024 * 1024))} MiB`;
  return `${trim(n / 1024 ** 3)} GiB`;
}

/** Last path segment, for the breadcrumb. */
export function folderName(cwd: string | undefined): string | undefined {
  if (!cwd) return undefined;
  const parts = cwd.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1];
}

/** One readable line from Markdown text, for previews in lists and cards. */
export function plainExcerpt(text: string | undefined): string | undefined {
  if (!text) return undefined;
  return text
    .replace(/```[^\n]*\n?/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+|>\s?)/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
