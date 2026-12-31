import { expect, it } from "vitest";
import { MAX_LAYOUT_BYTES, parseLayout, validateLayout } from "../src/layout";

const layout = (leftSidebar: unknown[]) => ({version: 1, regions: {leftSidebar, rightSidebar: [], main: [], header: [], footer: []}});
const nest = (container: string, children: unknown[]) => ({container, children});
const leaf = {part: "thread-list"};

it("accepts nested containers without granting any capability", () => {
  const input = layout([nest("vertical", [nest("horizontal", [leaf])])]);
  expect(parseLayout(JSON.stringify(input))).toEqual({ok: true, value: input});
});

const refused = (at: string, problem: object) => ({ok: false, rejection: {reason: "entry", at, problem}});
const at = "regions.leftSidebar[0]";

it.each([
  [layout([{...leaf, color: "red"}]), refused(at, {kind: "extraProperty", property: '"color"'})],
  [layout([{part: "constructor"}]), refused(`${at}.part`, {kind: "value", values: expect.arrayContaining(["thread-list", "app"])})],
  [layout([{}]), refused(at, {kind: "missingProperty", property: "part"})],
  [{...layout([]), version: 2}, {ok: false, rejection: {reason: "version"}}],
  [{version: 1, regions: {main: []}}, refused("regions", {kind: "missingProperty", property: "leftSidebar"})],
  [layout([nest("tabs", [])]), refused(`${at}.children`, {kind: "tooFewItems", limit: 1})],
  [layout([nest("vertical", [nest("horizontal", [nest("tabs", [leaf])])])]), refused(`${at}.children[0].children[0]`, {kind: "tooDeep", limit: 2})],
  [layout(Array.from({length: 65}, () => leaf)), refused("regions.leftSidebar[64]", {kind: "tooManyNodes", limit: 64})],
])("rejects the whole invalid layout and names the place %j", (input, result) => {
  expect(validateLayout(input)).toEqual(result);
});

it("cuts a name copied out of the file", () => {
  const long = "x".repeat(200);
  expect(validateLayout(layout([{...leaf, [long]: 1}]))).toEqual(refused(at, {kind: "extraProperty", property: `"${"x".repeat(64)}…"`}));
});

it("bounds UTF-8 input and distinguishes malformed JSON", () => {
  expect(parseLayout("[")).toEqual({ok: false, rejection: {reason: "json"}});
  expect(parseLayout("\u00e9".repeat(MAX_LAYOUT_BYTES / 2 + 1))).toEqual({ok: false, rejection: {reason: "size"}});
});

const app = {part: "app", name: "usage-monitor", threadId: "known-thread", height: "compact", params: {period: "week"}};

it.each(["name", "threadId", "params", "height"])("requires an App's %s and names it", field => {
  const node = Object.fromEntries(Object.entries(app).filter(([key]) => key !== field));
  expect(validateLayout(layout([node]))).toEqual(refused(at, {kind: "missingProperty", property: field}));
});

it("accepts an App descriptor but rejects URL, owner, styling and non-string launch input", () => {
  expect(validateLayout(layout([app])).ok).toBe(true);
  for (const [extra, result] of [
    [{url: "/app"}, refused(at, {kind: "extraProperty", property: '"url"'})],
    [{owner: "localhost"}, refused(at, {kind: "extraProperty", property: '"owner"'})],
    [{height: 112}, refused(`${at}.height`, {kind: "value", values: expect.arrayContaining(["compact", "regular"])})],
    [{params: {period: 7}}, refused(`${at}.params["period"]`, {kind: "type", type: "string"})],
    // A container's key on a part is the extra one (the entry is not a container).
    [{children: []}, refused(at, {kind: "extraProperty", property: '"children"'})],
    [{params: {"a.b": 1}}, refused(`${at}.params["a.b"]`, {kind: "type", type: "string"})],
    [{params: {"": 1}}, refused(`${at}.params[""]`, {kind: "type", type: "string"})],
    [{threadId: "a b"}, refused(`${at}.threadId`, {kind: "pattern", pattern: expect.any(String)})],
  ] as const) {
    expect(validateLayout(layout([{...app, ...extra}]))).toEqual(result);
  }
});
