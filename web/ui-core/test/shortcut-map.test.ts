import { expect, it } from "vitest";
import { resolveShortcut, shortcutAvailable, shortcutRows } from "../src/shortcut-map";
import type { KeysRow } from "../src/kept-keys";

const k = { key: "4", code: "Digit4", altKey: true };
const findAnalytics = (rows: KeysRow[]) => shortcutRows(rows, true).find(row => row.row.command === "view.analytics");

it("projects the same screen-specific Alt+4 winner as dispatch without striking a still-running default", () => {
  const rows: KeysRow[] = [{ command: "panel.work", scope: "conversation", keys: ["Alt+4"] }];
  expect(resolveShortcut(rows, "conversation", { ...k, shiftKey: true })).toEqual({ kind: "command", command: "panel.work" });
  expect(resolveShortcut(rows, "settings", k)).toEqual({ kind: "command", command: "view.analytics" });
  expect(findAnalytics(rows)).toMatchObject({ strike: false, winners: [{ view: "conversation", winner: rows[0] }] });
});

it("strikes a fully replaced key and retains the unavailable winner instead of reviving the default", () => {
  const rows: KeysRow[] = [{ command: "request.open-next", scope: "everywhere", keys: ["Alt+4"] }];
  expect(findAnalytics(rows)).toMatchObject({ strike: true, replaced: true });
  const hit = resolveShortcut(rows, "settings", k);
  expect(hit).toEqual({ kind: "command", command: "request.open-next" });
  if (hit?.kind !== "command") throw new Error("No terminal winner");
  expect(shortcutAvailable(hit!.command, { sidebar: true, apps: true, home: false })).toBe(false);
  expect(findAnalytics([{ command: "view.analytics", scope: "everywhere" }])).toMatchObject({ strike: true, winners: [] });
});


it("admits a shared prefix before asking whether the selected command is available", () => {
  const rows: KeysRow[] = [
    { command: "request.open-next", scope: "everywhere", keys: ["g", "i"] },
    { command: "view.apps", scope: "everywhere", keys: ["g", "a"] },
  ];
  expect(resolveShortcut(rows, "settings", { key: "g" })).toEqual({ kind: "prefix", stroke: "g" });
  expect(resolveShortcut(rows, "settings", { key: "a" }, "g")).toEqual({ kind: "command", command: "view.apps" });
  expect(resolveShortcut(rows, "settings", { key: "i" }, "g")).toEqual({ kind: "command", command: "request.open-next" });
});
