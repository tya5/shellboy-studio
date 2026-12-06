// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { translator } from "../../../ui-core/src/i18n";
import { ModelPickerView } from "../system/components/ModelPicker";

const host = document.createElement("div");
afterEach(() => { act(() => render(null, host)); host.remove(); });

it("filters declared agent rows in the shared picker and follows accepted selection", () => {
  type Props = Parameters<typeof ModelPickerView>[0];
  const open = signal(false);
  const details = signal<Props["details"]>({ connection: "team-api", model: "Example" });
  const onSelect = vi.fn<Props["onSelect"]>();
  const onCommitId = vi.fn<Props["onCommitId"]>();
  const t = translator("en");
  const catalogue = signal<Props["picker"]["catalogue"]>([]);
  const qualified = signal(true);
  const kinds = signal<Props["picker"]["kinds"]>(new Map());
  const Picker = () => <ModelPickerView t={t} picker={{ open: open.value, qualified: qualified.value, catalogue: catalogue.value, kinds: kinds.value, loading: !catalogue.value.length, catalogErrors: [] }}
    details={details.value} disabled={false} disabledReason="" onToggle={() => { open.value = !open.peek(); }}
    onClose={() => { open.value = false; }} onSelect={onSelect} onCommitId={onCommitId} onEffort={() => {}} onThreadSettings={() => {}} />;
  document.body.append(host);
  act(() => { render(<Picker />, host); });
  const trigger = host.querySelector("button")!;
  act(() => trigger.click());
  let search = host.querySelector<HTMLInputElement>(`input[aria-label="${t("model.search")}"]`)!;
  expect(document.activeElement).toBe(search);
  const row = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("[role=group] button")).find(button => button.textContent === label);
  const hasEffort = () => !!host.querySelector(`[aria-label="${t("model.effort")}"]`);
  const filter = (value: string) => act(() => { search.value = value; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(row("team-api")).toBeUndefined();
  const info = [...host.querySelectorAll<HTMLElement>("[role=group] span")].find(el => el.textContent === "team-api")!;
  expect(info.tabIndex).toBe(-1);
  act(() => info.click());
  filter("team-api");
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onSelect).not.toHaveBeenCalled();
  expect(onCommitId).not.toHaveBeenCalled();
  filter("");
  expect(row("team-api / Example")).toBeUndefined();
  expect(row("custom-local")).toBeUndefined();
  expect(hasEffort()).toBe(false);
  act(() => { kinds.value = new Map([["team-api", "http"], ["claude-local", "agent"], ["custom-local", "agent"]]); });
  expect(hasEffort()).toBe(true);
  filter("manual-id");
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onCommitId).toHaveBeenCalledWith("manual-id", undefined);
  onCommitId.mockClear();
  filter("");
  act(() => trigger.click());
  expect(trigger.textContent).toContain(t("model.effort.default"));
  act(() => trigger.click());
  search = host.querySelector<HTMLInputElement>(`input[aria-label="${t("model.search")}"]`)!;
  act(() => { catalogue.value = [
    { connection: "team-api", ids: ["Example"] },
    { connection: "claude-local", ids: ["Sonnet", "Haiku"] },
    { connection: "custom-local", ids: [] },
  ]; });
  expect(document.activeElement).toBe(search);
  expect(row("team-api / Example")?.getAttribute("aria-pressed")).toBe("true");
  expect(row("custom-local")).toBeDefined();
  expect(row("custom-local / ")).toBeUndefined();
  expect(row("claude-local / Haiku")).toBeDefined();
  const retained = row("team-api / Example")!;
  act(() => { retained.focus(); qualified.value = false; });
  expect(retained.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(retained);
  act(() => retained.click());
  expect(onSelect).not.toHaveBeenCalled();
  expect(search.disabled).toBe(false);
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onCommitId).not.toHaveBeenCalled();
  act(() => { catalogue.value = catalogue.value.map(entry => ({ ...entry })); qualified.value = true; });
  expect(row("team-api / Example")).toBe(retained);
  expect(document.activeElement).toBe(retained);
  expect(retained.getAttribute("aria-disabled")).toBeNull();
  expect(search.disabled).toBe(false);
  act(() => search.focus());
  filter("sonnet");
  expect(row("team-api / Example")).toBeUndefined();
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  expect(onCommitId).not.toHaveBeenCalled();
  act(() => row("claude-local / Sonnet")!.click());
  expect(onSelect).toHaveBeenCalledWith({ connection: "claude-local", model: "Sonnet" });
  expect(row("claude-local / Sonnet")?.getAttribute("aria-pressed")).toBe("false");
  expect(hasEffort()).toBe(true);
  act(() => { details.value = { connection: "claude-local", model: "Sonnet", effort: "high" }; });
  expect(row("claude-local / Sonnet")?.getAttribute("aria-pressed")).toBe("true");
  expect(hasEffort()).toBe(false);
  expect(host.querySelector(`input[aria-label="${t("model.search")}"]`)).toBe(search);
  filter("custom");
  const emptyAgent = row("custom-local")!;
  expect(emptyAgent.tabIndex).toBe(0);
  act(() => { emptyAgent.focus(); });
  expect(document.activeElement).toBe(emptyAgent);
  act(() => emptyAgent.click());
  expect(onSelect).toHaveBeenLastCalledWith({ connection: "custom-local", model: "" });
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.textContent).not.toContain("high");
});
