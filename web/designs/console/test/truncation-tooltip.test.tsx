// @vitest-environment happy-dom
// @ts-expect-error The CSS contract is checked against the shipped source in happy-dom.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ListRow, rowButton } from "../system/components/ListRow";

const LONG = "A very long work title that cannot fit in a narrow right panel without being cut";
const host = document.createElement("div");
const bubble = () => host.querySelector<HTMLElement>(".tooltip-bubble")!;
const open = () => bubble().hasAttribute("data-open");

beforeEach(() => {
  document.body.append(host);
  // happy-dom has no layout or popover: model only what the Tooltip reads.
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
    return selector === ":popover-open" ? this.hasAttribute("data-open") : selector === ":focus-visible" ? true : matches.call(this, selector);
  });
  HTMLElement.prototype.showPopover = function () { this.setAttribute("data-open", ""); };
  HTMLElement.prototype.hidePopover = function () { this.removeAttribute("data-open"); };
});
afterEach(() => { act(() => render(null, host)); host.remove(); vi.restoreAllMocks(); });

/** The panel is narrow when the title's content is wider than its box; layout itself is checked in Chrome. */
function show(title: string, cut: boolean) {
  act(() => render(<ListRow id="r" title={title} target={rowButton(() => {})} />, host));
  const slot = host.querySelector<HTMLElement>("[data-row-title]")!;
  Object.defineProperty(slot, "scrollWidth", { configurable: true, value: cut ? 400 : 100 });
  Object.defineProperty(slot, "clientWidth", { configurable: true, value: 100 });
  return host.querySelector<HTMLElement>("[data-panel-row-trigger]")!;
}

it("opens the shared Tooltip with the full text when a long title is hovered", () => {
  const trigger = show(LONG, true);
  expect(open()).toBe(false);
  act(() => { const e = new MouseEvent("pointerenter"); Object.defineProperty(e, "pointerType", { value: "mouse" }); trigger.dispatchEvent(e); });
  expect(open()).toBe(true);
  expect(bubble().textContent).toBe(LONG);
  act(() => { trigger.dispatchEvent(new MouseEvent("pointerleave")); });
  expect(open()).toBe(false);
});

it("opens the shared Tooltip with the full text when a long title is focused, without a new focus stop", () => {
  const trigger = show(LONG, true);
  act(() => { trigger.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  expect(open()).toBe(true);
  expect(bubble().textContent).toBe(LONG);
  expect(host.querySelectorAll("[tabindex]").length).toBe(0);
  expect(bubble().closest("button")).toBeNull();
});

it("opens no Tooltip for a title that fits", () => {
  const trigger = show("Short", false);
  act(() => { const e = new MouseEvent("pointerenter"); Object.defineProperty(e, "pointerType", { value: "mouse" }); trigger.dispatchEvent(e); });
  act(() => { trigger.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
  expect(open()).toBe(false);
  expect(bubble().textContent).toBe("");
});

// Inventory invariant: every rule that ellipsizes text in the right panel's shared row components is either
// reached by the one owner (a `data-truncatable` slot read by ListRow's useTooltip) or named caller-specific.
const read = (path: string) => readFileSync(`designs/console/system/${path}`, "utf8");
const INVENTORY: Record<string, Record<string, { owner: string } | { callerSpecific: string }>> = {
  "components/ListRow/style.css": {
    ".panel-list-title": { owner: "ListRow/index.tsx:panel-list-title" },
    '.list-row[data-panel-row-stacked] .panel-list-subtitle': { owner: "ListRow/index.tsx:panel-list-subtitle" },
    ".panel-list-party": { owner: "ListRow/index.tsx:panel-list-party" },
    ".list-row[data-panel-row-stacked] .panel-list-request-facts .panel-list-subtitle": { owner: "ListRow/index.tsx:panel-list-subtitle" },
    '.list-row[data-row-family="list"][data-card-row] .panel-list-title:not(.mono)': { owner: "ListRow/index.tsx:panel-list-title" },
    '.list-row[data-row-family="list"][data-card-row] .panel-list-value': { owner: "ListRow/index.tsx:panel-list-value" },
    '.list-row[data-row-family="list"][data-card-row][data-panel-row-check] > .panel-list-main > .panel-list-subtitle': { owner: "ListRow/index.tsx:panel-list-subtitle" },
    ".panel-list-fact-left": { owner: "ListRow/index.tsx:panel-list-fact-left" },
    ".panel-list-secondary-status": { owner: "ListRow/index.tsx:panel-list-secondary-status" },
    "[data-row-timestamp] > .panel-list-fact-right": { owner: "ListRow/index.tsx:panel-list-fact-right" },
  },
  "components/WorkElementRow/style.css": {
    ".work-element-row>.work-element-row__line>.work-element-row__content": { callerSpecific: "History row summary, not in the right panel; keeps its native title" },
    ".work-element-row>.work-element-row__line>.work-element-row__state": { callerSpecific: "History row state token" },
    ".execution-line > .work-element-row__content": { owner: "WorkElementRow/index.tsx:work-element-row__content" },
    ".execution-line__facts > code": { owner: "WorkElementRow/index.tsx:<code data-truncatable" },
    ".execution-line > .work-element-row__state > .st > [data-icon-label]": { callerSpecific: "status token with a reserved width" },
  },
  "components/StableValue/style.css": {
    "[data-stable-value]": { callerSpecific: "short fixed-lane tokens that carry their own full text in title" },
  },
  "section/list-section.css": {
    ".section-heading-label": { callerSpecific: "Section heading; carries its own title" },
    ".section-title > :is(h2,h3) > span:first-child": { callerSpecific: "Section heading" },
    ".section-storage-facts > span": { owner: "Section.tsx:storage.unavailable" },
  },
};

it("routes every ellipsizing shared slot through the one owner or names it caller-specific", () => {
  const found: Record<string, string[]> = {};
  for (const file of Object.keys(INVENTORY)) {
    const css = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors: string[] = [];
    for (const [, head, body] of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      if (!/text-overflow\s*:\s*ellipsis/.test(body!)) continue;
      selectors.push(...head!.split(/,(?![^(]*\))/).map((part: string) => part.trim()));
    }
    found[file] = selectors;
    expect(new Set(selectors), `${file} ellipsizing rules`).toEqual(new Set(Object.keys(INVENTORY[file]!)));
  }
  const sources = (name: string) => name.startsWith("Section.tsx") ? read("section/Section.tsx") : read(`components/${name.split("/")[0]}/index.tsx`);
  for (const entries of Object.values(INVENTORY)) for (const [selector, entry] of Object.entries(entries)) {
    if (!("owner" in entry)) { expect(entry.callerSpecific, selector).not.toBe(""); continue; }
    const [file, marker] = entry.owner.split(":") as [string, string];
    const lines = sources(file).split("\n").filter((line: string) => line.includes(marker) && line.includes("data-truncatable"));
    expect(lines.length, `${selector} must carry data-truncatable`).toBeGreaterThan(0);
  }
  expect(read("components/ListRow/index.tsx")).toContain("useTooltip({ measure: truncatedText })");
});
