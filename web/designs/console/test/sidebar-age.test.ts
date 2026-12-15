import { expect, it } from "vitest";
import { formatSidebarAge } from "../screens/sidebar-age";

it.each([
  [-1, "0s"], [0, "0s"], [59, "59s"], [60, "1m"],
  [3599, "59m"], [3600, "1h"], [86399, "23h"], [86400, "1d"],
  [7 * 86400 - 1, "6d"], [7 * 86400, "1w"],
  [52 * 7 * 86400 - 1, "51w"], [52 * 7 * 86400, "1y"],
  [365 * 86400, "1y"], [2 * 365 * 86400 - 1, "1y"], [2 * 365 * 86400, "2y"],
  [99 * 365 * 86400 - 1, "98y"], [99 * 365 * 86400, "99y"], [100 * 365 * 86400, "99y"],
] as const)("formats an age of %s seconds as %s", (seconds, expected) => {
  const now = Date.parse("2026-01-01T01:00:00Z");
  expect(formatSidebarAge(new Date(now - seconds * 1000).toISOString(), now)).toBe(expected);
});
it("bounds even the oldest accepted date", () => {
  expect(formatSidebarAge(new Date(-8.64e15).toISOString(), Date.parse("2026-01-01"))).toBe("99y");
});
