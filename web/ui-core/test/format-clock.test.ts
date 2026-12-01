import { describe, expect, it } from "vitest";

// @ts-ignore -- Node built-in; the browser test bundle has no Node type declarations.
import process from "node:process";
process.env.TZ = "Asia/Tokyo";
const { formatClock, formatDayKey } = await import("../src/format");

const dateParts = (date: Date, language: string, year: boolean) => {
  const parts = new Intl.DateTimeFormat(language, {
    month: "numeric",
    day: "numeric",
    ...(year ? { year: "numeric" as const } : {}),
  }).formatToParts(date);
  return parts;
};
const timeParts = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return parts.filter(part => part.type === "hour" || part.type === "minute")
    .map(part => part.value).join(":");
};
const expectDateParts = (date: Date, language: string, expected: [string, string] | [string, string, string]) => {
  const parts = dateParts(date, language, expected.length === 3);
  expect(parts.filter(part => ["year", "month", "day"].includes(part.type))
    .map(part => [part.type, part.value])).toEqual(expected.length === 3
      ? [["month", expected[0]], ["day", expected[1]], ["year", expected[2]]]
      : [["month", expected[0]], ["day", expected[1]]]);
  return parts.map(part => part.value).join("");
};

describe("formatClock", () => {
  it("shows the local time today and a localized date outside today", () => {
    const now = new Date("2026-11-07T00:10:00+09:00");
    const sameDay = new Date("2026-11-07T00:02:00+09:00");
    const previousDay = new Date("2026-11-06T23:50:00+09:00");
    const earlierYear = new Date("2025-11-07T00:02:00+09:00");

    expect(formatClock(sameDay.toISOString(), false, now.getTime(), "en"))
      .toBe(timeParts(sameDay));

    const yesterday = formatClock(previousDay.toISOString(), false, now.getTime(), "ja")!;
    expect(yesterday).toBe(`${expectDateParts(previousDay, "ja", ["11", "6"])} ${timeParts(previousDay)}`);

    const oldYear = formatClock(earlierYear.toISOString(), false, now.getTime(), "en")!;
    expect(oldYear).toBe(`${expectDateParts(earlierYear, "en", ["11", "7", "2025"])} ${timeParts(earlierYear)}`);
  });

  it("changes the same instant from time-only to date and time across local midnight", () => {
    const instant = new Date("2026-11-07T23:50:00+09:00");
    const beforeMidnight = new Date("2026-11-07T23:55:00+09:00");
    const afterMidnight = new Date("2026-11-08T00:05:00+09:00");
    const before = formatClock(instant.toISOString(), false, beforeMidnight.getTime(), "ja")!;
    const after = formatClock(instant.toISOString(), false, afterMidnight.getTime(), "ja")!;

    expect(before).toBe(timeParts(instant));
    expect(after).toBe(`${expectDateParts(instant, "ja", ["11", "7"])} ${timeParts(instant)}`);
  });
});

it("formats calendar bucket days in the requested language", () => {
  const day = new Date("2026-11-07T00:00:00Z");
  for (const language of ["en", "ja"]) {
    expect(formatDayKey("2026-11-07", language)).toBe(new Intl.DateTimeFormat(language, {
      month: "short", day: "numeric", timeZone: "UTC",
    }).format(day));
  }
});
