import { expect, it } from "vitest";
import { parseKeptKeys } from "../src/kept-keys";

const file = (bindings: unknown[], without: unknown[] = []) => JSON.stringify({ version: 1, bindings, without });
const row = (command: string, keys: string[], scope = "everywhere") => ({ command, keys, scope });

it("reports each bad row without returning a partial set", () => {
  expect(parseKeptKeys(file([
    row("foreign.command", ["a"]), row("view.inbox", ["Escape"]), row("view.analytics", ["b"]),
    row("view.apps", ["a"], "setup"), row("view.settings", ["Alt+3", "z"]), row("view.home", ["h"]), row("view.apps", ["c"], "home"),
  ]))).toEqual({ ok: false, reason: "invalid_rows", diagnostics: [
    { field: "bindings", index: 0, reason: "unknown_command" },
    { field: "bindings", index: 1, reason: "reserved_or_invalid_key" },
    { field: "bindings", index: 3, reason: "invalid_scope" },
    { field: "bindings", index: 5, reason: "unknown_command" },
    { field: "bindings", index: 6, reason: "invalid_scope" },
    { field: "bindings", index: 4, reason: "prefix_collision", other: "view.inbox" },
  ] });
});

it("allows explicit removal and narrower shadowing but refuses a same-scope chord conflict", () => {
  expect(parseKeptKeys(file([row("view.apps", ["Alt+3"])]))).toMatchObject({ ok: false, diagnostics: [
    { reason: "duplicate_chord", other: "view.inbox" },
  ] });
  expect(parseKeptKeys(file([row("view.apps", ["Alt+3"], "settings")])).ok).toBe(true);
  expect(parseKeptKeys(file([row("view.apps", ["Alt+3"])], [{ command: "view.inbox", scope: "everywhere" }])).ok).toBe(true);
});

it("distinguishes malformed, newer and oversized sources", () => {
  expect(parseKeptKeys("{")).toMatchObject({ ok: false, reason: "invalid_format" });
  expect(parseKeptKeys('{"version":2,"future":true}')).toMatchObject({ ok: false, reason: "unsupported_version" });
  expect(parseKeptKeys('{"version":1.0,"bindings":[],"without":[]}').ok).toBe(true);
  expect(parseKeptKeys(" ".repeat(4097))).toMatchObject({ ok: false, reason: "too_large" });
});

it("reports the duplicate row's collision with a third command", () => {
  expect(parseKeptKeys(file([row("view.apps", ["a"]), row("view.apps", ["b"]), row("view.inbox", ["b"])]))).toEqual({
    ok: false, reason: "invalid_rows", diagnostics: expect.arrayContaining([
      { field: "bindings", index: 0, reason: "duplicate_row", other: { field: "bindings", index: 1 } },
      { field: "bindings", index: 1, reason: "duplicate_row", other: { field: "bindings", index: 0 } },
      { field: "bindings", index: 1, reason: "duplicate_chord", other: { field: "bindings", index: 2 } },
      { field: "bindings", index: 2, reason: "duplicate_chord", other: { field: "bindings", index: 1 } },
    ]),
  });
});
