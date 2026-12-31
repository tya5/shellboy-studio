/// <reference types="node" />

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { commandHint, commands, dispatchKeyboardCommand, type CommandId, type CommandTargets } from "../src/commands";
import { translator } from "../src/i18n";

it("dispatches only the catalogue's admitted command in the active scope", () => {
  const actions: string[] = [];
  const targets: CommandTargets = {
    showView: view => { if (view === "apps") return false; actions.push(view); },
    togglePanel: () => { actions.push("right panel"); },
    focusHistory: () => { actions.push("History"); },
  };
  const alt = (digit: number) => ({ key: String(digit), code: `Digit${digit}`, altKey: true });
  const escape = { key: "Escape" };
  expect(dispatchKeyboardCommand(alt(3), "studio", targets)).toBe(true);
  expect(dispatchKeyboardCommand(alt(2), "studio", targets)).toBe(false);
  expect(dispatchKeyboardCommand(alt(8), "studio", targets)).toBe(false);
  expect(dispatchKeyboardCommand(alt(9), "studio", targets)).toBe(false);
  expect(dispatchKeyboardCommand(alt(9), "conversation", targets)).toBe(true);
  expect(dispatchKeyboardCommand({ ...alt(3), defaultPrevented: true }, "studio", targets)).toBe(false);
  expect(dispatchKeyboardCommand(escape, "conversation", targets)).toBe(false);
  expect(dispatchKeyboardCommand(escape, "composer", targets, true)).toBe(false);
  expect(dispatchKeyboardCommand(escape, "composer", targets)).toBe(true);
  expect(actions).toEqual(["inbox", "right panel", "History"]);
});

it("keeps both guide shortcut tables in sync with the catalogue's labels and defaults", () => {
  const guide = readFileSync(new URL("../../../docs/guides/user-guide.md", import.meta.url), "utf8");
  const tables = [...guide.matchAll(/<!-- command-defaults:(en|ja) -->\n([\s\S]*?)\n<!-- \/command-defaults -->/g)];
  expect(tables.map(table => table[1])).toEqual(["en", "ja"]);
  for (const [, language, table] of tables) {
    const t = translator(language as "en" | "ja");
    const expected = (Object.keys(commands) as CommandId[]).flatMap(id => {
      const hint = commandHint(id);
      return hint ? [`| \`${hint}\` | ${t(commands[id].name)} |`] : [];
    });
    expect(table!.split("\n").slice(2)).toEqual(expected);
  }
});
