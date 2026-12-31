/// <reference types="node" />

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";
import { commandHint, commands, type CommandId } from "../src/commands";
import { translator } from "../src/i18n";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const consoleBase = "web/designs/console/";
// These global listeners own the lifetime of an already-open widget/layer, not Studio commands.
const widgetListeners = new Map([
  ["screens/Settings.tsx", ["document:key"]],
  ["screens/SettingsView.tsx", ["document:key"]],
  ["screens/SidePanelBinding.tsx", ["global:onKey"]],
  ["screens/conversation-tab-drag.tsx", ["win:anonymous"]],
  ["system/components/LayoutSeparator/index.tsx", ["global:escape"]],
  ["system/components/MoreMenu/index.tsx", ["document:key"]],
  ["system/components/OverlayHost/index.tsx", ["document:owner.escape"]],
  ["system/components/Popover/index.tsx", ["document:tab"]],
  ["system/components/Tooltip/index.tsx", ["global:escape"]],
]);

function globalKeyListeners(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const listeners: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const { expression, arguments: [event, callback] } = node;
      const receiver = ts.isIdentifier(expression) && expression.text === "addEventListener" ? "global"
        : ts.isPropertyAccessExpression(expression) && expression.name.text === "addEventListener" ? expression.expression.getText(source) : "";
      if (/^(global|window|document|globalThis|win|ownerDocument|.*\.(defaultView|ownerDocument))$/.test(receiver)
        && event && ts.isStringLiteralLike(event) && /^key(down|up|press)$/.test(event.text) && callback) {
        listeners.push(`${receiver}:${ts.isArrowFunction(callback) || ts.isFunctionExpression(callback) ? "anonymous" : callback.getText(source)}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return listeners;
}

it("keeps Studio-wide key dispatch in the catalogue's App listener, without limiting local widget keys", () => {
  const files = new Set(execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\0"));
  const global = new Map<string, string[]>();
  for (const file of files) {
    if (!/\.(tsx?|jsx?|[cm]js)$/.test(file) || /(?:^|\/)(test|tests|test-support|storybook)\/|\.(test|spec)\./.test(file)) continue;
    const listeners = globalKeyListeners(file, readFileSync(new URL(file, new URL("../../../", import.meta.url)), "utf8"));
    if (listeners.length) global.set(file.startsWith(consoleBase) ? file.slice(consoleBase.length) : file, listeners);
  }
  expect(global).toEqual(new Map([...widgetListeners, ["screens/App.tsx", ["global:onKey"]]]));
  for (const file of ["screens/App.tsx", "system/components/Composer/index.tsx"]) {
    const source = readFileSync(new URL(consoleBase + file, new URL("../../../", import.meta.url)), "utf8");
    expect(source).toMatch(/\bkeyboardCommand\(e,/);
    expect(source).toMatch(/\binvokeCommand\(/);
  }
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
