import { expect, it } from "vitest";
import { MAX_LAYOUT_BYTES, parseLayout, validateLayout } from "../src/layout";

const layout = (leftSidebar: unknown[]) => ({version: 1, regions: {leftSidebar, rightSidebar: [], main: [], header: [], footer: []}});
const nest = (container: string, children: unknown[]) => ({container, children});
const leaf = {part: "thread-list"};

it("defines list and reserved App nodes without granting any capability", () => {
  const input = layout([nest("vertical", [nest("horizontal", [leaf, {part: "app"}])])]);
  expect(parseLayout(JSON.stringify(input))).toEqual({ok: true, value: input});
});

it.each([
  [layout([{...leaf, color: "red"}]), "format"],
  [layout([{...leaf, context: {owner: "another-owner"}}]), "format"],
  [layout([{part: "constructor"}]), "format"],
  [{...layout([]), version: 2}, "version"],
  [{version: 1, regions: {main: []}}, "format"],
  [layout([nest("tabs", [])]), "format"],
  [layout([nest("vertical", [nest("horizontal", [nest("tabs", [leaf])])])]), "bounds"],
  [layout(Array.from({length: 65}, () => leaf)), "bounds"],
])("rejects the whole invalid layout %j", (input, reason) => {
  expect(validateLayout(input)).toEqual({ok: false, reason});
});

it("bounds UTF-8 input and distinguishes malformed JSON", () => {
  expect(parseLayout("[")).toEqual({ok: false, reason: "json"});
  expect(parseLayout("\u00e9".repeat(MAX_LAYOUT_BYTES / 2 + 1))).toEqual({ok: false, reason: "size"});
});
