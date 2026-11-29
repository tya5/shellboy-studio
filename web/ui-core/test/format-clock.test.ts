import { describe, expect, it } from "vitest";
import { formatClock } from "../src/format";

const timePart = (date: Date, seconds = false) =>
  `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}${seconds ? `:${String(date.getSeconds()).padStart(2, "0")}` : ""}`;
const datePart = (date: Date, language: string, year: boolean) => {
  const parts = new Intl.DateTimeFormat(language, {
    month: "numeric",
    day: "numeric",
    ...(year ? { year: "numeric" as const } : {}),
  }).formatToParts(date);
  return parts.map(part => part.value).join("");
};

describe("formatClock", () => {
  it("shows only time today and a localized date across local-day and year boundaries", () => {
    const now = new Date(2026, 10, 7, 0, 10, 0);
    const sameDay = new Date(2026, 10, 7, 0, 2, 0);
    const previousDay = new Date(2026, 10, 6, 23, 50, 0); // Less than 24 hours before now.
    const earlierYear = new Date(2025, 10, 7, 0, 2, 0);

    expect(formatClock(sameDay.toISOString(), false, now.getTime(), "en"))
      .toBe(timePart(sameDay));

    const yesterday = formatClock(previousDay.toISOString(), false, now.getTime(), "ja")!;
    expect(yesterday).toContain(datePart(previousDay, "ja", false));
    expect(yesterday.endsWith(timePart(previousDay))).toBe(true);

    const oldYear = formatClock(earlierYear.toISOString(), false, now.getTime(), "en")!;
    expect(oldYear).toContain(datePart(earlierYear, "en", true));
    expect(oldYear.endsWith(timePart(earlierYear))).toBe(true);
  });
});
