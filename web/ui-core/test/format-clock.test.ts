import { describe, expect, it } from "vitest";
import { formatClock } from "../src/format";

const timeParts = (date: Date, timeZone: string, seconds = false) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" as const } : {}),
    hourCycle: "h23",
  }).formatToParts(date);
  return parts.filter(part => part.type === "hour" || part.type === "minute" || (seconds && part.type === "second"))
    .map(part => part.value).join(":");
};
const dateParts = (date: Date, language: string, timeZone: string, year: boolean) => {
  const parts = new Intl.DateTimeFormat(language, {
    timeZone,
    month: "numeric",
    day: "numeric",
    ...(year ? { year: "numeric" as const } : {}),
  }).formatToParts(date);
  return parts.map(part => part.value).join("");
};

describe("formatClock", () => {
  it("shows the local time today and a localized date outside today", () => {
    const timeZone = "Asia/Tokyo";
    const now = new Date("2026-11-07T00:10:00+09:00");
    const sameDay = new Date("2026-11-07T00:02:00+09:00");
    const previousDay = new Date("2026-11-06T23:50:00+09:00");
    const earlierYear = new Date("2025-11-07T00:02:00+09:00");

    expect(formatClock(sameDay.toISOString(), false, now.getTime(), "en"))
      .toBe(timeParts(sameDay, timeZone));

    const yesterday = formatClock(previousDay.toISOString(), false, now.getTime(), "ja")!;
    expect(yesterday).toContain(dateParts(previousDay, "ja", timeZone, false));
    expect(yesterday).toContain(timeParts(previousDay, timeZone));

    const oldYear = formatClock(earlierYear.toISOString(), false, now.getTime(), "en")!;
    expect(oldYear).toContain(dateParts(earlierYear, "en", timeZone, true));
    expect(oldYear).toContain(timeParts(earlierYear, timeZone));
  });

  it("changes the same instant from time-only to date and time across local midnight", () => {
    const timeZone = "Asia/Tokyo";
    const instant = new Date("2026-11-07T23:50:00+09:00");
    const beforeMidnight = new Date("2026-11-07T23:55:00+09:00");
    const afterMidnight = new Date("2026-11-08T00:05:00+09:00");
    const before = formatClock(instant.toISOString(), false, beforeMidnight.getTime(), "ja")!;
    const after = formatClock(instant.toISOString(), false, afterMidnight.getTime(), "ja")!;

    expect(before).toBe(timeParts(instant, timeZone));
    expect(after).toContain(dateParts(instant, "ja", timeZone, false));
    expect(after).toContain(timeParts(instant, timeZone));
  });
});
