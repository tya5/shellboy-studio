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

// #570: the title group is the shared cap lane; the shared Icon rule centres the mark on the title cap height and shares the baseline.
// Measured offsets (mark centre minus title cap centre, word baseline minus title baseline) are in the #570 capture table.
it("makes the title group a cap lane whose mark offset and baseline come from the shared Icon rule", () => {
  const host = document.createElement("div");
  render(<ConversationHeader title="Release" label="menu" entries={[]} />, host);
  expect(host.querySelector(".conversation-header-title")?.hasAttribute("data-cap-lane")).toBe(true);
  expect(rule(".conversation-header .conversation-header-title")).not.toContain("align-items");
  const icon: string = readFileSync("designs/console/system/components/Icon/style.css", "utf8");
  expect(icon).toContain("[data-cap-lane]{--title-cap:1cap;align-items:baseline}");
  expect(icon).toContain("[data-cap-lane] .st > .mark{position:relative;top:calc((var(--size-icon-small) - var(--title-cap)) / 2)}");
  const qitem: string = readFileSync("designs/console/system/components/QuestionItem/style.css", "utf8");
  expect(qitem).toContain(".qitem small{align-items:baseline}");
  expect(qitem).toContain(".qitem > span{display:block;margin-top");
  expect(qitem).toContain(".qitem small:has(> .mono){padding-block-end:var(--space-4)}");
});


it("offers Settings directly when it is the only phone action, otherwise uses overflow", () => {
  const host = document.createElement("div");
  let attempts = 0;
  const settings = { label: "Settings", expanded: false, toggle: () => { attempts++; } };
  render(<ConversationHeader title="Release" label="menu" entries={[]} settings={settings} phone />, host);
  host.querySelector<HTMLButtonElement>("[data-settings-only] button")!.click();
  expect(attempts).toBe(1);
  expect(host.querySelector('[aria-haspopup="menu"]')).toBeNull();
  render(<ConversationHeader title="Release" label="menu" entries={[{ key: "trim", label: "Trim", icon: "analytics.compaction" }]} settings={settings} phone />, host);
  expect(host.querySelector("[data-settings-only]")).toBeNull();
  expect(host.querySelector('[aria-haspopup="menu"]')).not.toBeNull();
});
