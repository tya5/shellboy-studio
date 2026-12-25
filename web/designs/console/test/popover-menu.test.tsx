// @vitest-environment happy-dom
import "../system/components.css";
import "../system/tokens/console.css";
import { render as drawFixture, type ComponentChildren } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";

const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { expect, it, vi } from "vitest";
import { Menu } from "../system/components/Menu";
import { Popover } from "../system/components/Popover";
import { placePanel, placePointerMenu } from "../system/components/Popover";

it("outside modal dismissal consumes the click and leaves focus alone", async () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  document.body.append(host, anchor);
  let open = true;
  const draw = () => render(<Popover open={open} anchor={anchor} onClose={() => { open = false; draw(); }}><span>content</span></Popover>, host);
  const outside = document.createElement("button");
  document.body.append(outside);
  await act(async () => { draw(); await Promise.resolve(); });
  outside.focus();
  expect(document.body.querySelector(".popover-panel")).not.toBeNull();
  const layer = document.body.querySelector<HTMLElement>(".popover-dismiss-layer")!;
  await act(async () => { layer.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true })); await Promise.resolve(); });
  expect(document.body.querySelector(".popover-panel")).not.toBeNull();
  expect(document.body.querySelector(".popover-dismiss-layer")).not.toBeNull();
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  await act(async () => { layer.dispatchEvent(click); await Promise.resolve(); });
  expect(click.defaultPrevented).toBe(true);
  expect(document.body.querySelector(".popover-dismiss-layer")).toBeNull();
  expect(document.activeElement).toBe(outside);
  render(null, host); host.remove(); anchor.remove(); outside.remove();
});

it("tabs out of a portaled disclosure in trigger order", () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  const next = document.createElement("button");
  document.body.append(anchor, next, host);
  const draw = (open: boolean) => render(<Popover open={open} anchor={anchor} onClose={() => draw(false)} focusOnOpen>
    <a href="#/setup">Setup</a>
  </Popover>, host);
  for (const [shiftKey, destination] of [[false, next], [true, anchor]] as const) {
    act(() => draw(true));
    const link = host.querySelector("a")!;
    expect(document.activeElement).toBe(link);
    act(() => { link.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true })); });
    expect(host.querySelector("a")).toBeNull();
    expect(document.activeElement).toBe(destination);
  }
  act(() => render(null, host));
  anchor.remove(); next.remove(); host.remove();
});

it.each(["removed", "disabled"] as const)("keeps Tab and Escape with the popover when its focused control is %s", how => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  document.body.append(anchor, host);
  const lost = signal(false);
  const page = vi.fn();
  const leave = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) page(); };
  document.addEventListener("keydown", leave);
  const Row = () => how === "removed" && lost.value ? null : <button disabled={lost.value}>row</button>;
  const draw = (open: boolean) => render(<Popover open={open} anchor={anchor} onClose={() => draw(false)} focusOnOpen><input /><Row /></Popover>, host);
  act(() => draw(true));
  const row = host.querySelector<HTMLButtonElement>(".popover-panel button")!;
  row.focus();
  // A browser leaves the focus nowhere when the control is disabled; happy-dom would keep it there.
  if (how === "disabled") row.blur();
  act(() => { lost.value = true; });
  expect(document.activeElement).toBe(document.body);
  const press = (key: string) => act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  press("Tab");
  expect(host.querySelector(".popover-panel")).not.toBeNull();
  press("Escape");
  expect(host.querySelector(".popover-panel")).toBeNull();
  expect(page).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(anchor);
  document.removeEventListener("keydown", leave);
  act(() => render(null, host));
  anchor.remove(); host.remove();
});

it("places the panel in the box of its fixed layer, not in the window", () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  document.body.append(anchor, host);
  // A phone keyboard leaves 508 px of an 844 px window; the layer starts 20 px down.
  const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this === anchor ? new DOMRect(40, 460, 100, 40) : this.matches(".popover-dismiss-layer") ? new DOMRect(0, 20, 390, 508) : new DOMRect(0, 0, 200, 300);
  });
  try {
    act(() => render(<Popover open anchor={anchor} align="start" onClose={() => {}}>content</Popover>, host));
    const placed = (side: string) => host.querySelector<HTMLElement>(".popover-panel")!.style.getPropertyValue(`--popover-${side}`);
    expect([placed("left"), placed("top"), placed("bottom")]).toEqual(["40px", "auto", "68px"]);
  } finally { rects.mockRestore(); }
  act(() => render(null, host));
  anchor.remove(); host.remove();
});

it("pointer-opened menu focuses its panel; keyboard navigation clamps, jumps, typeaheads, returns focus", async () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  anchor.id = "test-trigger";
  document.body.append(host, anchor);
  let selected = "";
  act(() => render(<Menu open anchor={anchor} id="test-menu" labelledBy="test-trigger" onClose={() => {}} entries={[{ key: "one", label: "One", icon: "thread.rename" as const, onSelect: () => { selected = "one"; } }, { key: "two", label: "Two", icon: "thread.rename" as const, onSelect: () => { selected = "two"; } }]} />, host));
  await act(async () => { await Promise.resolve(); });
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  const menu = document.querySelector<HTMLElement>("[role=menu]")!;
  expect(document.activeElement).toBe(menu);
  menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  expect(document.activeElement).toBe(items[1]);
  items[0]!.focus();
  items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
  expect(document.activeElement).toBe(items[0]);
  items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown", bubbles: true }));
  expect(document.activeElement).toBe(items[1]);
  items[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
  expect(document.activeElement).toBe(items[0]);
  items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(document.activeElement).toBe(items[1]);
  items[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  expect(document.activeElement).toBe(items[1]);
  items[0]!.focus();
  items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "t", bubbles: true }));
  expect(document.activeElement).toBe(items[1]);
  items[1]!.click();
  expect(selected).toBe("two");
  expect(document.activeElement).toBe(anchor);
  render(null, host); host.remove(); anchor.remove();
});

it("places pointer menus side-right aligned at start and flips on collisions", () => {
  expect(placePointerMenu({ x: 123, y: 234 }, { width: 120, height: 80 }, { width: 400, height: 600 }, 12)).toEqual({ left: 123, top: 234, maxHeight: 354 });
  expect(placePointerMenu({ x: 350, y: 580 }, { width: 120, height: 80 }, { width: 400, height: 600 }, 12)).toEqual({ left: 230, top: 508, maxHeight: 80 });
});

it("places measured panels within a narrow viewport and flips above", () => {
  const gutter = 12;
  const narrow = placePanel({ left: 280, right: 320, top: 40, bottom: 64 }, { width: 280, height: 32 }, { width: 320, height: 768 }, gutter);
  expect(narrow.left).toBeGreaterThanOrEqual(gutter);
  expect(narrow.left + 280).toBeLessThanOrEqual(320 - gutter);
  expect(narrow.top).toBe(64);
  const short = placePanel({ left: 100, right: 200, top: 100, bottom: 124 }, { width: 100, height: 32 }, { width: 320, height: 768 }, gutter);
  expect(short.left).toBe(100);
  const flipped = placePanel({ left: 100, right: 200, top: 740, bottom: 764 }, { width: 100, height: 80 }, { width: 320, height: 768 }, gutter);
  expect(flipped).toEqual({ left: 100, bottom: 28, maxHeight: 728 });
});

it("opens to the side with room and never exceeds the space there (#591)", () => {
  const viewport = { width: 1280, height: 800 }, panel = { width: 340, height: 700 };
  // Settings: the trigger is near the top. Composer: it is near the bottom.
  expect(placePanel({ left: 800, right: 1000, top: 170, bottom: 200 }, panel, viewport, 12, "start")).toEqual({ left: 800, top: 200, maxHeight: 588 });
  expect(placePanel({ left: 300, right: 500, top: 690, bottom: 720 }, panel, viewport, 12, "start")).toEqual({ left: 300, bottom: 110, maxHeight: 678 });
  expect(placePanel({ left: 1100, right: 1260, top: 170, bottom: 200 }, panel, viewport, 12, "start").left).toBe(928);
});

it("keyboard opening focuses the first menu item", async () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  anchor.id = "keyboard-trigger";
  document.body.append(host, anchor);
  act(() => render(<Menu open anchor={anchor} id="keyboard-menu" labelledBy="keyboard-trigger" openMethod="keyboard" onClose={() => {}} entries={[{ key: "one", label: "One", icon: "thread.rename" as const }]} />, host));
  await act(async () => { await Promise.resolve(); });
  expect(document.activeElement).toBe(document.querySelector('[role="menuitem"]'));
  render(null, host); host.remove(); anchor.remove();
});

it("cycles repeated initials and clears typeahead when closed", async () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  anchor.id = "cycle-trigger";
  document.body.append(host, anchor);
  let open = true;
  const entries = [{ key: "a1", label: "Alpha", icon: "thread.rename" as const }, { key: "a2", label: "Another", icon: "thread.rename" as const }, { key: "b", label: "Beta", icon: "thread.rename" as const }];
  const draw = () => render(<Menu open={open} anchor={anchor} id="cycle-menu" labelledBy="cycle-trigger" onClose={() => { open = false; draw(); }} entries={entries} />, host);
  await act(async () => { draw(); await Promise.resolve(); });
  const menu = document.querySelector<HTMLElement>("[role=menu]")!;
  menu.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(document.activeElement).toBe(items[0]);
  items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
  expect(document.activeElement).toBe(items[1]);
  act(() => items[1]!.click());
  expect(open).toBe(false);
  open = true;
  await act(async () => { draw(); await Promise.resolve(); });
  const reopened = document.querySelector<HTMLElement>("[role=menu]")!;
  reopened.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true }));
  expect(document.activeElement).toBe(document.querySelectorAll<HTMLElement>('[role="menuitem"]')[2]);
  render(null, host); host.remove(); anchor.remove();
});

it("exposes toggle items as checked or unchecked menu checkboxes", async () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  anchor.id = "column-trigger";
  document.body.append(host, anchor);
  act(() => render(<Menu open anchor={anchor} id="column-menu" labelledBy="column-trigger" onClose={() => {}} entries={[
    { key: "rename", label: "Rename", icon: "thread.rename" },

    { key: "awaiting", label: "Awaiting you", checked: true },
    { key: "unread", label: "Unread only", checked: false },
  ]} />, host));
  await act(async () => { await Promise.resolve(); });
  const items = [...document.body.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')];
  expect(items.find(item => item.textContent === "Awaiting you")?.getAttribute("aria-checked")).toBe("true");
  expect(items.find(item => item.textContent === "Unread only")?.getAttribute("aria-checked")).toBe("false");
  render(null, host); host.remove(); anchor.remove();
});

it("moves a panel that grows after it opened back inside its layer, keeping its side and edge (#643)", () => {
  const observers: { targets: Element[]; fire: () => void }[] = [];
  vi.stubGlobal("ResizeObserver", class {
    readonly targets: Element[] = [];
    constructor(callback: () => void) { observers.push({ targets: this.targets, fire: () => callback() }); }
    observe(target: Element) { this.targets.push(target); }
    disconnect() {}
  });
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  document.body.append(anchor, host);
  let width = 168;
  const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this === anchor ? new DOMRect(180, 100, 32, 32) : this.matches(".popover-dismiss-layer") ? new DOMRect(0, 0, 390, 844) : new DOMRect(0, 0, width, 200);
  });
  try {
    act(() => render(<Popover open anchor={anchor} onClose={() => {}}>content</Popover>, host));
    const gutter = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-12")) || 0;
    const placed = (side: string) => host.querySelector<HTMLElement>(".popover-panel")!.style.getPropertyValue(`--popover-${side}`);
    expect([placed("left"), placed("top")]).toEqual([`${212 - 168}px`, "132px"]);
    width = 340;
    const panel = host.querySelector(".popover-panel")!;
    act(() => observers.filter(o => o.targets.includes(panel)).forEach(o => o.fire()));
    expect([placed("left"), placed("top"), placed("bottom")]).toEqual([`${Math.max(gutter, Math.min(212 - 340, 390 - gutter - 340))}px`, "132px", "auto"]);
  } finally { rects.mockRestore(); vi.unstubAllGlobals(); }
  act(() => render(null, host));
  anchor.remove(); host.remove();
});

it("keeps the whole label as the name of an entry that names a path (#643)", async () => {
  const host = document.createElement("div");
  const anchor = document.createElement("button");
  anchor.id = "filter-trigger";
  document.body.append(host, anchor);
  const path = "/Users/me/Workspace/clients/northwind-logistics/shipment-tracking-dashboard";
  act(() => render(<Menu open anchor={anchor} id="filter-menu" labelledBy="filter-trigger" onClose={() => {}} entries={[
    { key: "cwd", label: `Directory: ${path}`, path, icon: "thread.directory" },
    { key: "tag", label: "Tag: pin", icon: "action.editTags" },
  ]} />, host));
  await act(async () => { await Promise.resolve(); });
  const [directory, tag] = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(directory!.getAttribute("aria-label")).toBe(`Directory: ${path}`);
  expect(tag!.querySelector(".menu-item-path-row")).toBeNull();
  render(null, host); host.remove(); anchor.remove();
});
