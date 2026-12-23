// @vitest-environment happy-dom
import "@preact/signals";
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
    return <ModelPickerView t={t} picker={{ open: shown, qualified: true, configStatus: "ready", kinds, connections: CONNECTIONS, ...picker }} details={{ connection: "zeta", model: "shared" }}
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
    { heading: "alpha", count: "", failure: "Could not reach it", waiting: false, rows: ["kept", "shared"] },
    { heading: "new", count: "", failure: undefined, waiting: true, rows: [] },
    { heading: undefined, count: undefined, failure: undefined, waiting: false, rows: ["plain-agent"] },
  ]);
  // The same model on two connections stays two distinct, named rows, and only the saved pair is marked.
  const shared = [...host.querySelectorAll(".model-picker-list button")].filter(row => row.textContent === "shared");
  expect(shared.map(row => [row.getAttribute("aria-label"), row.getAttribute("aria-pressed")])).toEqual([["zeta / shared", "true"], ["alpha / shared", "false"]]);
});

it("filters by model or connection name without hiding a failed or unanswered connection (#589)", () => {
  open();
  type(search(), "large");
  expect(groups().map(({ heading, count, rows }) => [heading, count, rows])).toEqual([["zeta", "2", ["large"]], ["alpha", "", []], ["new", "", []]]);
  type(search(), "zeta");
  expect(groups()[0]).toMatchObject({ heading: "zeta", rows: ["shared", "large"] });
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
