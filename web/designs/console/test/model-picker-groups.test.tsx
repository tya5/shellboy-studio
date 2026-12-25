// @vitest-environment happy-dom
import { signal } from "@preact/signals";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { translator } from "../../../ui-core/src/i18n";
import { ModelPickerView } from "../system/components/ModelPicker";
import { OverlayHost } from "../system/components/OverlayHost";

type Props = Parameters<typeof ModelPickerView>[0];
const t = translator("en");
const host = document.createElement("div");
afterEach(() => { act(() => render(null, host)); host.remove(); });

const CONNECTIONS: Props["picker"]["connections"] = [
  { connection: "zeta", kind: "http", state: "listed", models: ["shared", "large"] },
  { connection: "alpha", kind: "http", state: "failed", error: "Could not reach it", models: ["kept", "shared"] },
  { connection: "new", kind: "http", state: "waiting" },
  { connection: "plain-agent", kind: "agent", state: "listed", models: [] },
];
const kinds: Props["picker"]["kinds"] = new Map([["zeta", "http"], ["alpha", "http"], ["new", "http"], ["plain-agent", "agent"]]);

function open(over: Partial<Props> = {}, picker: Partial<Props["picker"]> = {}) {
  const calls = { onSelect: vi.fn<Props["onSelect"]>(), onCommitId: vi.fn<Props["onCommitId"]>(), onEffort: vi.fn<Props["onEffort"]>(), onClose: vi.fn<Props["onClose"]>() };
  const Picker = () => {
    const [shown, show] = useState(false);
    return <ModelPickerView t={t} picker={{ open: shown, qualified: true, configStatus: "ready", kinds, connections: CONNECTIONS, ...picker }} details={{ connection: "zeta", model: "shared" }} kind={kinds.get("zeta")}
      disabled={false} disabledReason="" onToggle={() => show(!shown)} onThreadSettings={() => {}} {...calls} onClose={() => { calls.onClose(); show(false); }} {...over} />;
  };
  document.body.append(host);
  act(() => render(<OverlayHost><Picker /></OverlayHost>, host));
  act(() => host.querySelector("button")!.click());
  return calls;
}
const search = () => host.querySelector<HTMLInputElement>(`input[aria-label="${t("model.search")}"]`)!;
const type = (input: HTMLInputElement, value: string) => act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (node: Element, name: string) => act(() => { node.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
/** Each group as a person reads it: heading, count, failure, then rows. */
const groups = () => [...host.querySelectorAll(".model-picker-list > section")].map(group => ({
  heading: group.querySelector("h3 > span")?.textContent, count: group.querySelector("h3 > :last-child")?.textContent,
  failure: group.querySelector(".notice")?.textContent, waiting: !!group.querySelector(".model-picker-waiting"),
  rows: [...group.querySelectorAll("button")].map(row => row.textContent),
}));
const effort = () => host.querySelector(`[role="group"][aria-label="${t("model.effort.row")}"]`);
const effortField = () => host.querySelector<HTMLInputElement>(`input[aria-label="${t("model.effort.row")}: ${t("model.effort.other")}"]`);

it("shows one group per connection in the configured order, with its own count, wait and failure (#589)", () => {
  open();
  expect(groups()).toEqual([
    { heading: "zeta", count: "2", failure: undefined, waiting: false, rows: ["shared", "large"] },
    { heading: "alpha", count: "", failure: "alpha: Could not reach it", waiting: false, rows: ["kept", "shared"] },
    { heading: "new", count: "", failure: undefined, waiting: true, rows: [] },
    { heading: undefined, count: undefined, failure: undefined, waiting: false, rows: ["plain-agent"] },
  ]);
  // The same model on two connections stays two distinct, named rows, and only the saved pair is marked.
  const shared = [...host.querySelectorAll(".model-picker-list button")].filter(row => row.textContent === "shared");
  expect(shared.map(row => [row.getAttribute("aria-label"), row.getAttribute("aria-selected")])).toEqual([["zeta / shared", "true"], ["alpha / shared", "false"]]);  // Busy is the waiting connection's own; the failure names its connection for assistive technology only.
  expect([...host.querySelectorAll('[aria-busy="true"]')].map(node => node.getAttribute("aria-label"))).toEqual(["new"]);
  // The name is text inside the alert, so a live region announces it; it is hidden only visually.
  const alert = host.querySelector('[role="group"][aria-label="alpha"] [role="alert"]')!;
  expect([alert.getAttribute("aria-label"), alert.querySelector(".model-picker-failure-name")?.textContent]).toEqual([null, "alpha: "]);
});

it("draws the agent's name in the row's own slot and says it with the row (#597)", () => {
  open({}, { connections: [{ connection: "coder", kind: "agent", state: "listed", models: ["opus", "sonnet"], names: { opus: "Opus 5.5" } }], kinds: new Map([["coder", "agent"]]) });
  const rows = [...host.querySelectorAll(".model-picker-list button")];
  expect(rows.map(row => [row.querySelector(".menu-row-label")?.textContent, row.querySelector(".menu-row-detail")?.textContent, row.getAttribute("aria-label")]))
    .toEqual([["opus", "Opus 5.5", "coder / opus, Opus 5.5"], ["sonnet", undefined, "coder / sonnet"]]);
});

it("offers a typed ID as one row that does what Enter does, on HTTP only (#589)", () => {
  const calls = open();
  type(search(), " my-model ");
  const typed = host.querySelector<HTMLButtonElement>(".model-picker-list button")!;
  expect(groups()[0]).toMatchObject({ heading: "zeta", rows: ["my-model"] });
  act(() => typed.click());
  key(search(), "Enter");
  expect(calls.onCommitId.mock.calls).toEqual([["my-model", undefined], ["my-model", undefined]]);
  act(() => render(null, host));
  open({ details: { connection: "plain-agent", model: "" } });
  type(search(), "my-model");
  expect(host.querySelector(".model-picker-list button")).toBeNull();
});

it("edits another effort in the segments' place and gives Escape to the field first (#589)", () => {
  const calls = open({ details: { connection: "zeta", model: "shared", effort: "xhigh" } });
  const last = () => effort()!.querySelector<HTMLButtonElement>("button:last-of-type")!;
  expect([last().textContent, last().getAttribute("aria-pressed")]).toEqual(["xhigh", "true"]);
  act(() => last().click());
  expect(effort()).toBeNull();
  expect(document.activeElement).toBe(effortField());
  expect(effortField()!.value).toBe("xhigh");
  key(effortField()!, "Escape");
  expect(effortField()).toBeNull();
  expect(calls.onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(last());
  act(() => last().click());
  type(effortField()!, "max");
  key(effortField()!, "Enter");
  expect(calls.onEffort.mock.calls).toEqual([["max"]]);
  expect(document.activeElement).toBe(last());
  key(last(), "Escape");
  expect(calls.onClose).toHaveBeenCalledOnce();
});

it("shows one notice about the picker at a time, the submit error first (#589)", () => {
  open({ disabled: true, disabledReason: "Busy" }, { error: { kind: "changed" }, connections: [CONNECTIONS[0]!] });
  expect([...host.querySelectorAll(".model-picker .notice")].map(node => node.textContent)).toEqual([t("config.targetExpired")]);
});

it("moves through the rows of all connections from the search field, and Enter chooses only a reached row (#589)", () => {
  const calls = open({}, { connections: CONNECTIONS.slice(0, 2) });
  const reached = () => document.getElementById(search().getAttribute("aria-activedescendant") ?? "")?.getAttribute("aria-label");
  expect(document.getElementById(search().getAttribute("aria-controls")!)?.getAttribute("role")).toBe("listbox");
  const walk = (name: string, times = 1) => Array.from({ length: times }, () => { key(search(), name); return reached(); });
  expect(walk("ArrowDown", 5)).toEqual(["zeta / shared", "zeta / large", "alpha / kept", "alpha / shared", "alpha / shared"]);
  expect(walk("ArrowUp", 2)).toEqual(["alpha / kept", "zeta / large"]);
  expect(document.activeElement).toBe(search());
  key(search(), "Enter");
  expect(calls.onSelect.mock.calls).toEqual([[{ connection: "zeta", model: "large" }]]);
  // Typing clears the reached row, so Enter commits the text again, although a row matches it.
  type(search(), "lar");
  expect(reached()).toBeUndefined();
  key(search(), "Enter");
  expect(calls.onCommitId.mock.calls).toEqual([["lar", "zeta"]]);
  expect(calls.onSelect).toHaveBeenCalledOnce();
  expect([...host.querySelectorAll<HTMLElement>("[role=option]")].map(row => row.tabIndex)).toEqual([-1]);
});

it("ignores keys of an IME composition (#589)", () => {
  const calls = open({}, { connections: CONNECTIONS.slice(0, 2) });
  type(search(), "l");
  for (const name of ["ArrowDown", "Enter"]) act(() => { search().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, isComposing: true })); });
  expect(search().getAttribute("aria-activedescendant")).toBeNull();
  expect(calls.onCommitId).not.toHaveBeenCalled();
});

it("does not commit the search text when the reached row has left the list (#589)", () => {
  const connections = signal([CONNECTIONS[0]!]);
  const calls = { onSelect: vi.fn(), onCommitId: vi.fn() };
  const Picker = () => <ModelPickerView t={t} picker={{ open: true, qualified: true, configStatus: "ready", kinds, connections: connections.value }} details={{ connection: "zeta", model: "shared" }} kind={kinds.get("zeta")}
    disabled={false} disabledReason="" onToggle={() => {}} onClose={() => {}} onEffort={() => {}} onThreadSettings={() => {}} {...calls} />;
  document.body.append(host);
  act(() => render(<OverlayHost><Picker /></OverlayHost>, host));
  type(search(), "l");
  key(search(), "ArrowDown");
  act(() => { connections.value = [{ connection: "zeta", kind: "http", state: "listed", models: ["xl"] }]; });
  key(search(), "Enter");
  expect(calls.onSelect).not.toHaveBeenCalled();
  expect(calls.onCommitId).not.toHaveBeenCalled();
});

/** Rows 30 px high in DOM order under a 200 px scrollport, so the list's own scrolling can be read. */
function fakeRects() {
  const original = Element.prototype.getBoundingClientRect;
  const rect = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 300, width: 300, x: 0, y: top, toJSON() {} }) as DOMRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const box = this.closest<HTMLElement>("[data-model-list-scroll]");
    if (this === box) return rect(0, 200);
    const rows = "[role=option], [role=group][aria-label] > :first-child:not([role=option])";
    if (!box || !this.matches(rows)) return original.call(this);
    return rect([...box.querySelectorAll(rows)].indexOf(this) * 30 - box.scrollTop, 30);
  };
  return () => { Element.prototype.getBoundingClientRect = original; };
}

function liveList(first: Props["picker"]["connections"]) {
  const connections = signal(first);
  const calls = { onSelect: vi.fn<Props["onSelect"]>(), onCommitId: vi.fn<Props["onCommitId"]>() };
  const Picker = () => <ModelPickerView t={t} picker={{ open: true, qualified: true, configStatus: "ready", kinds, connections: connections.value }} details={{ connection: "zeta", model: "shared" }} kind={kinds.get("zeta")}
    disabled={false} disabledReason="" onToggle={() => {}} onClose={() => {}} onEffort={() => {}} onThreadSettings={() => {}} {...calls} />;
  document.body.append(host);
  act(() => render(<OverlayHost><Picker /></OverlayHost>, host));
  const box = host.querySelector<HTMLElement>("[data-model-list-scroll]")!;
  const top = (name: string) => host.querySelector(`[aria-label="${name}"][role=option]`)!.getBoundingClientRect().top;
  return { connections, calls, box, top };
}
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}-${i}`);

it("keeps the reached row where it was when a list arrives above it (#589)", () => {
  const restore = fakeRects();
  try {
    const { connections, calls, box, top } = liveList([{ connection: "new", kind: "http", state: "waiting" }, { connection: "zeta", kind: "http", state: "listed", models: ["shared", "large"] }]);
    key(search(), "ArrowDown");
    key(search(), "ArrowDown");
    const before = top("zeta / large");
    act(() => { connections.value = [{ connection: "new", kind: "http", state: "listed", models: many("n", 40) }, connections.value[1]!]; });
    expect(box.scrollTop).toBeGreaterThan(0);
    expect(top("zeta / large")).toBe(before);
    key(search(), "Enter");
    expect(calls.onSelect).toHaveBeenCalledWith(expect.objectContaining({ connection: "zeta", model: "large" }));
  } finally { restore(); }
});

it("keeps the first visible row of a scrolled list, and holds nothing at the top (#589)", () => {
  const restore = fakeRects();
  try {
    const { connections, box, top } = liveList([{ connection: "new", kind: "http", state: "waiting" }, { connection: "zeta", kind: "http", state: "listed", models: many("z", 20) }]);
    act(() => { connections.value = [{ connection: "new", kind: "http", state: "listed", models: ["n-0"] }, connections.value[1]!]; });
    expect(box.scrollTop).toBe(0);
    act(() => { box.scrollTop = 95; box.dispatchEvent(new Event("scroll")); });
    const before = top("zeta / z-5");
    act(() => { connections.value = [{ connection: "new", kind: "http", state: "listed", models: many("n", 30) }, connections.value[1]!]; });
    expect(top("zeta / z-5")).toBe(before);
  } finally { restore(); }
});

it("keeps the first visible row when the person scrolled past the reached row (#589)", () => {
  const restore = fakeRects();
  try {
    const { connections, box, top } = liveList([{ connection: "zeta", kind: "http", state: "listed", models: many("z", 20) },
      { connection: "new", kind: "http", state: "waiting" }, { connection: "alpha", kind: "http", state: "listed", models: many("a", 20) }]);
    key(search(), "ArrowDown");
    act(() => { box.scrollTop = 700; box.dispatchEvent(new Event("scroll")); });
    const reached = top("zeta / z-0"), before = top("alpha / a-0");
    act(() => { connections.value = [connections.value[0]!, { connection: "new", kind: "http", state: "listed", models: many("n", 30) }, connections.value[2]!]; });
    expect(top("alpha / a-0")).toBe(before);
    expect(top("zeta / z-0")).not.toBe(reached);
  } finally { restore(); }
});

it("keeps the first visible row after the reached row's connection was removed (#589)", () => {
  const restore = fakeRects();
  try {
    const { connections, box, top } = liveList([{ connection: "new", kind: "http", state: "waiting" },
      { connection: "zeta", kind: "http", state: "listed", models: many("z", 10) }, { connection: "alpha", kind: "http", state: "listed", models: many("a", 20) }]);
    for (let i = 0; i < 5; i++) key(search(), "ArrowDown");
    act(() => { box.scrollTop = 60; box.dispatchEvent(new Event("scroll")); });
    act(() => { connections.value = [connections.value[0]!, connections.value[2]!]; });
    const before = top("alpha / a-0");
    act(() => { connections.value = [{ connection: "new", kind: "http", state: "listed", models: many("n", 30) }, connections.value[1]!]; });
    expect(top("alpha / a-0")).toBe(before);
  } finally { restore(); }
});

it("keeps the search focus when the list is pressed outside a failure (#589)", () => {
  open();
  const press = (node: Element) => { const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true }); node.dispatchEvent(event); return event.defaultPrevented; };
  expect([press(host.querySelector(".model-picker-list h3")!), press(host.querySelector(".model-picker-waiting")!), press(host.querySelector("[role=option]")!)]).toEqual([true, true, true]);
  expect(press(host.querySelector('[role="alert"] .notice-text')!)).toBe(false);
});

it("leaves the focus where it is when the effort field closes from elsewhere (#589)", () => {
  const calls = open();
  act(() => effort()!.querySelector<HTMLButtonElement>("button:last-of-type")!.click());
  act(() => search().focus());
  key(search(), "Escape");
  expect(effortField()).toBeNull();
  expect(document.activeElement).toBe(search());
  expect(calls.onClose).not.toHaveBeenCalled();
});
