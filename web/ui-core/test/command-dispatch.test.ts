/// <reference types="node" />

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { commandHint, commands, focusComposerHistory, type CommandId } from "../src/commands";
import { translator } from "../src/i18n";

it("leaves the composer Escape to IME before focusing History", () => {
  const escape = { key: "Escape" };
  let focused = false;
  const focus = () => { focused = true; };
  expect(focusComposerHistory(escape, focus, true)).toBe(false);
  expect(focused).toBe(false);
  expect(focusComposerHistory(escape, focus)).toBe(true);
  expect(focused).toBe(true);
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
