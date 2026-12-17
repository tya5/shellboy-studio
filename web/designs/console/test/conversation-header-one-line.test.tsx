// @vitest-environment happy-dom
// @ts-expect-error Node reads verify the production CSS contract.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { expect, it } from "vitest";
import { ConversationHeader } from "../system/components/ConversationHeader";

const css: string = readFileSync("designs/console/system/components/ConversationHeader/style.css", "utf8");
const rule = (selector: string) => css.split("\n").find((line) => line.startsWith(selector + "{")) ?? "";

// Real geometry (title height equals one line at 1920/1280/900/390) is measured with the header-check runner;
// this pins the structure that guarantees it: the title sits in a nowrap, ellipsized slot that shrinks after the folder.
it("puts the title in a one-line ellipsized slot that shrinks after the folder", () => {
  const host = document.createElement("div");
  render(<ConversationHeader folder="dev" title={<b>{"x".repeat(200)}</b>} label="menu" entries={[]} />, host);
  const slot = host.querySelector(".conversation-header-title > .conversation-header-name");
  expect(slot?.querySelector("b")?.textContent).toHaveLength(200);
  const slotRule = rule(".conversation-header-name");
  for (const declaration of ["white-space:nowrap", "text-overflow:ellipsis", "overflow:hidden", "min-width:0"]) expect(slotRule).toContain(declaration);
  const shrink = (selector: string) => Number(/flex:0 (\d+)/.exec(rule(selector))?.[1]);
  expect(shrink(".conversation-header-folder")).toBeGreaterThan(shrink(".conversation-header-name"));
  expect(rule(".conversation-header-status")).toContain("flex:none");
});
