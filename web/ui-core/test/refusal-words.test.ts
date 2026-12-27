import { describe, expect, it } from "vitest";
import { translator } from "../src/i18n";
import { coreRefusalCodes, refusalGeneral, refusalWords } from "../src/refusal-words";

import coreErrorCodes from "./core-error-codes.json";

it("covers the wire codes checked by the exhaustive Rust match", () => {
  expect(coreRefusalCodes().sort()).toEqual(coreErrorCodes);
});

describe("refusalWords (Studio 653, Studio 666 operation rows)", () => {
  const t = translator("ja");
  it("gives Delete its own words for a stale preview and an unconfirmed delete", () => {
    expect(refusalWords(t, "thread.delete", { kind: "owner", code: "preview_stale", diagnosticText: "deletion preview target set changed; request a new preview" }))
      .toBe(t("refusal.threadDelete.previewStale"));
    expect(refusalWords(t, "thread.delete", { kind: "unconfirmed", diagnosticText: "Connection ended before reply" }))
      .toBe(t("refusal.threadDelete.unconfirmed"));
  });

  it("chooses an operation row over a shared row and a real Core detail over both", () => {
    const error = { kind: "owner", code: "invalid_state", diagnosticText: "diagnostic only" } as const;
    expect(refusalWords(t, "thread.delete", error)).toBe(t("refusal.row.thread.delete.invalid_state"));
    expect(refusalWords(t, "thread.delete", { ...error, details: { reason: "owner_shutting_down" } })).toBe(t("refusal.coreStopping"));
    expect(refusalWords(t, "thread.delete", { ...error, details: { reason: "future_reason" } })).toBe(t("refusal.row.thread.delete.invalid_state"));
    expect(refusalWords(t, "thread.pin", { ...error, code: "constructor" })).toBe(refusalGeneral(t, "thread.pin"));
  });

  it.each([["en", " "], ["ja", ""]] as const)("joins band and disabled-schedule parts in %s", (lang, separator) => {
    const words = translator(lang);
    const archive = { kind: "owner", code: "input_limit", diagnosticText: "diagnostic only" } as const;
    const remove = { ...archive, code: "preview_stale" };
    expect(refusalWords(words, "thread.archive", archive, "band")).toBe([
      refusalGeneral(words, "thread.archive"), refusalWords(words, "thread.archive", archive),
    ].join(separator));
    expect(refusalWords(words, "thread.delete", { ...remove, details: { disabled_schedules: { total: 1 } } }, "band")).toBe([
      refusalGeneral(words, "thread.delete"), refusalWords(words, "thread.delete", remove), words("refusal.disabledOne", { n: 1 }),
    ].join(separator));
  });

  it.each(["en", "ja"] as const)("reports only the exact number of schedules and services turned off by a refused delete (%s)", lang => {
    const words = translator(lang);
    const error = { kind: "owner", code: "preview_stale", diagnosticText: "diagnostic only" } as const;
    const many = { ...error, details: { disabled_schedules: { total: 148, items: [] } } };
    const one = { ...error, details: { disabled_schedules: { total: 1 } } };
    expect(refusalWords(words, "thread.delete", many).endsWith(words("refusal.disabledMany", { n: 148 }))).toBe(true);
    expect(refusalWords(words, "thread.delete", one).endsWith(words("refusal.disabledOne", { n: 1 }))).toBe(true);
    expect(refusalWords(words, "thread.archive", many)).toBe(refusalWords(words, "thread.archive", error));
    expect(refusalWords(words, "thread.delete", error)).toBe(words("refusal.threadDelete.previewStale"));
  });
});
