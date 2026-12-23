#!/usr/bin/env node
// The sidebar's listed pages (All, Archive, Pinned) place sidebar rows and are not a store of Threads
// (Studio issue 587). A child Thread is not on them, so any other reader takes rows from the read that owns them:
// `threadRows`/`rowById`, a child page, or its own read. Two owners read the pages; nothing else may.
// Run with `npm run check` (or directly: node designs/console/system/check-listed-pages.mjs).
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const PAGES = new Set(["threadList", "threadListMeta", "listThreadIds", "archivedList", "archivedThreadIds", "pinnedThreads", "pinnedThreadIds"]);
const OWNERS = {
  sidebar: ["ui-core/src/sidebar.ts", "designs/console/screens/App.tsx", "designs/console/layout/sidebar-parts.tsx"],
  "remote Thread list": ["ui-core/src/owner-switch.ts", "designs/console/screens/OwnerSwitch.tsx"],
};
/** The data store declares the pages. */
const PROVIDER = "data/src/store.ts";

/** Reads of a listed page: property or element access and destructuring. A call is the owner RPC `threadList(...)`. */
export function listedPageReads(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const add = (node, name) => { if (PAGES.has(name)) found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${name}`); };
  const called = node => ts.isCallExpression(node.parent) && node.parent.expression === node;
  (function visit(node) {
    if (ts.isPropertyAccessExpression(node) && !called(node)) add(node.name, node.name.text);
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && !called(node)) add(node.argumentExpression, node.argumentExpression.text);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;
      if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) add(name, name.text);
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

function* sources(web, dir) {
  for (const item of readdirSync(new URL(`${dir}/`, web), { withFileTypes: true })) {
    if (item.name === "test" || item.name === "node_modules") continue;
    const file = `${dir}/${item.name}`;
    if (item.isDirectory()) yield* sources(web, file);
    else if (/\.tsx?$/.test(file) && !/\.(test|spec)\./.test(file)) yield file;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const web = new URL("../../../", import.meta.url);
  const owned = new Set([PROVIDER, ...Object.values(OWNERS).flat()]);
  const stray = ["data/src", "ui-core/src", "designs", "app"].flatMap(dir => [...sources(web, dir)])
    .filter(file => !owned.has(file)).flatMap(file => listedPageReads(file, readFileSync(new URL(file, web), "utf8")));
  if (stray.length) {
    console.error(`Only the sidebar and the remote Thread list may read the listed pages (Studio issue 587):\n${stray.join("\n")}`);
    process.exit(1);
  }
}
