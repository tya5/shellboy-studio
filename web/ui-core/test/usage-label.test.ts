import { expect, it } from "vitest";
import { excludedUsageLabel, tokenAmount, tokenTotal, translator } from "../src";

const en = translator("en");
const exact = { known: 1_239, unknown: 0, overflow: false };

it("formats exact totals and preserves zero", () => {
  expect(tokenTotal(en, exact, false, "en")).toEqual({ exact: "1,239", compact: "1.24k" });
  expect(tokenAmount(en, 0, "en")).toEqual({ exact: "0", compact: "0" });
});

it("formats incomplete totals as lower bounds without rounding up", () => {
  const minimum = {
    exact: en("usage.minimum", { value: "1,239" }),
    compact: en("usage.minimum", { value: "1.23k" }),
  };
  expect(tokenTotal(en, exact, true, "en")).toEqual(minimum);
  expect(tokenTotal(en, { ...exact, unknown: 2 }, false, "en")).toEqual(minimum);
});

it("keeps unavailable and inconsistent usage distinct from zero", () => {
  const missing = { ...exact, known: undefined };
  expect(tokenTotal(en, missing, true, "en")).toBe(en("analytics.noValue"));
  expect(tokenTotal(en, { ...missing, overflow: true }, true, "en")).toBe(en("common.inconsistent"));
});

it("localizes the exact number and the lower-bound copy", () => {
  const ja = translator("ja");
  expect(tokenAmount(ja, 1_239, "ja", true)).toEqual({
    exact: ja("usage.minimum", { value: "1,239" }),
    compact: ja("usage.minimum", { value: "1.23k" }),
  });
});

it("uses singular and plural excluded-usage copy", () => {
  expect(excludedUsageLabel(en, 1)).toBe(en("usage.excludedOne", { n: 1 }));
  expect(excludedUsageLabel(en, 3)).toBe(en("usage.excluded", { n: 3 }));
  const ja = translator("ja");
  expect(excludedUsageLabel(ja, 3)).toBe(ja("usage.excluded", { n: 3 }));
});
