// The one spelling of a size setting (Studio issue 669): what the field shows is what it accepts, and nothing is rounded.
// `formatBytes` is for measured sizes only; it rounds, so its text must never become a setting.
const UNITS = [["GiB", 1024 ** 3], ["MiB", 1024 ** 2], ["KiB", 1024], ["B", 1]] as const;

/** An integer Studio can hold without losing a digit. */
const exact = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;

/**
 * The largest unit that writes the size exactly with at most one decimal; otherwise a smaller one, at last whole bytes.
 * Undefined for a value that is no exact size here, so it is never shown as another number.
 */
export function exactSize(bytes: number): string | undefined {
  if (!exact(bytes)) return undefined;
  // The only exact single decimal of a binary unit is .5: a tenth of 1024 is no whole byte.
  const [name, unit] = UNITS.find(([, unit]) => bytes >= unit && bytes % (unit / 2) === 0) ?? UNITS[3];
  return `${bytes / unit} ${name}`;
}

export type SizeError = "size" | "size-fraction" | "size-large";

/** Bare whole bytes, or an amount with B, KiB, MiB or GiB. A fraction must come out as a whole byte. */
export function parseSize(text: string): { ok: true; value: number } | { ok: false; error: SizeError } {
  const [, whole, fraction = "", name] = /^(\d+)(?:\.(\d+))?[ \t]*(B|KiB|MiB|GiB)?$/i.exec(text.trim()) ?? [];
  if (whole === undefined || fraction && !name) return { ok: false, error: "size" };
  const unit = UNITS.find(([unit]) => unit.toLowerCase() === (name ?? "B").toLowerCase())![1];
  const scaled = BigInt(whole + fraction) * BigInt(unit), scale = 10n ** BigInt(fraction.length);
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER) * scale) return { ok: false, error: "size-large" };
  if (scaled % scale) return { ok: false, error: "size-fraction" };
  return { ok: true, value: Number(scaled / scale) };
}
