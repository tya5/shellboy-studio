#!/usr/bin/env node
// The sidebar's listed pages (All, Archive, Pinned) place sidebar rows and are not a store of Threads
// (Studio issue 587). A child Thread is not on them, so any other reader takes rows from the read that owns them:
// `threadRows`, a child page, or its own read. Two owners read the pages; nothing else may.
// A screen or component reads rows only through `rowsOf` (or `useThreadRows`), by the IDs it shows (Studio issue 612).
// Run with `npm run check` (or directly: node designs/console/system/check-listed-pages.mjs).
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const PAGES = new Set(["threadList", "threadListMeta", "listThreadIds", "archivedList", "archivedThreadIds", "pinnedThreads", "pinnedThreadIds",
  // Their membership as the sidebar places it (Studio issue 593).
  "listMembership", "archiveMembership", "pinnedMembership"]);
const OWNERS = {
  sidebar: ["ui-core/src/sidebar.ts", "designs/console/screens/App.tsx", "designs/console/layout/sidebar-parts.tsx"],
  "remote Thread list": ["ui-core/src/owner-switch.ts", "designs/console/screens/OwnerSwitch.tsx"],
};
/** The data store declares the pages. */
const PROVIDER = "data/src/store.ts";
/** A listed row's content is read only by the sidebar row node of the one owner list, through `ShellboyData.listedRow` (Studio issues 593, 654). */
const ROW_NODE = "designs/console/screens/OwnerThreadList.tsx";
/** The by-ID row cache is not a list either: outside its owners a lookup by ID is the only use. */
const CACHE = new Set(["threadRows"]);
const CACHE_OWNERS = new Set([PROVIDER, "ui-core/src/model.ts"]);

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

/** Any use of the by-ID cache: in `designs/` rows are read through `rowsOf`, never the store's map (Studio issue 612). */
export function cacheReads(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const add = (node, name) => found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${name}`);
  (function visit(node) {
    if (ts.isPropertyAccessExpression(node) && CACHE.has(node.name.text)) add(node.name, node.name.text);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;
      if ((ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && CACHE.has(name.text)) add(name, name.text);
    }
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

/** Calls (or any other use) of `listedRow`: a listed page's row content. */
export function listedRowReads(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  (function visit(node) {
    if (ts.isPropertyAccessExpression(node) && node.name.text === "listedRow")
      found.push(`${file}:${source.getLineAndCharacterOfPosition(node.name.getStart(source)).line + 1} listedRow`);
    ts.forEachChild(node, visit);
  })(source);
  return found;
}

/** Uses of the by-ID cache other than `X.threadRows.value.get(id)` / `.has(id)` (or `.peek()`). */
export function cacheScans(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const add = (node, name) => found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${name}`);
  const lookup = node => {
    let read = node.parent;
    if (!ts.isPropertyAccessExpression(read) || read.expression !== node) return false;
    if (read.name.text === "peek" && ts.isCallExpression(read.parent) && read.parent.expression === read) read = read.parent;
    else if (read.name.text !== "value") return false;
    const method = read.parent;
    return ts.isPropertyAccessExpression(method) && method.expression === read && ["get", "has"].includes(method.name.text)
      && ts.isCallExpression(method.parent) && method.parent.expression === method;
  };
  (function visit(node) {
    if (ts.isPropertyAccessExpression(node) && CACHE.has(node.name.text) && !lookup(node)) add(node.name, node.name.text);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;
      if ((ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && CACHE.has(name.text)) add(name, name.text);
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
  const files = ["data/src", "ui-core/src", "designs", "app"].flatMap(dir => [...sources(web, dir)]);
  stray.push(...files.filter(file => file !== PROVIDER && file !== ROW_NODE).flatMap(file => listedRowReads(file, readFileSync(new URL(file, web), "utf8"))));
  const scans = files.filter(file => !CACHE_OWNERS.has(file) && !file.startsWith("designs/")).flatMap(file => cacheScans(file, readFileSync(new URL(file, web), "utf8")));
  const reads = files.filter(file => file.startsWith("designs/")).flatMap(file => cacheReads(file, readFileSync(new URL(file, web), "utf8")));
  if (stray.length) console.error(`Only the sidebar and the remote Thread list may read the listed pages (Studio issue 587):\n${stray.join("\n")}`);
  if (scans.length) console.error(`Outside the store and model.ts, the by-ID row cache is only looked up by ID (Studio issue 587):\n${scans.join("\n")}`);
  if (reads.length) console.error(`A screen reads rows by the IDs it shows, through rowsOf or useThreadRows (Studio issue 612):\n${reads.join("\n")}`);
  if (stray.length || scans.length || reads.length) process.exit(1);
}
