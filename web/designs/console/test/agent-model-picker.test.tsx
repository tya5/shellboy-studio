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
  const details = signal<Props["details"]>({ connection: "team-api", model: "Example", effort: "high" });
  const onSelect = vi.fn<Props["onSelect"]>();
  const onCommitId = vi.fn<Props["onCommitId"]>();
  const t = translator("en");
  const catalogue = signal<Props["picker"]["catalogue"]>([]);
  const Picker = () => <ModelPickerView t={t} picker={{ open: open.value, catalogue: catalogue.value, loading: !catalogue.value.length, catalogErrors: [] }}
    details={details.value} disabled={false} disabledReason="" onToggle={() => { open.value = !open.peek(); }}
    onClose={() => { open.value = false; }} onSelect={onSelect} onCommitId={onCommitId} onEffort={() => {}} onThreadSettings={() => {}} />;
  document.body.append(host);
  act(() => { render(<Picker />, host); });
  const trigger = host.querySelector("button")!;
  act(() => trigger.click());
  const search = host.querySelector<HTMLInputElement>(`input[aria-label="${t("model.search")}"]`)!;
  expect(document.activeElement).toBe(search);
  const row = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("[role=group] button")).find(button => button.textContent === label);
  const hasEffort = () => !!host.querySelector(`[aria-label="${t("model.effort")}"]`);
  const filter = (value: string) => act(() => { search.value = value; search.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(row("team-api / Example")).toBeUndefined();
  expect(row("custom-local")).toBeUndefined();
  expect(hasEffort()).toBe(false);
  act(() => { catalogue.value = [
    { connection: "team-api", kind: "http", ids: ["Example"] },
    { connection: "claude-local", kind: "agent", ids: ["Sonnet", "Haiku"] },
    { connection: "custom-local", kind: "agent", ids: [] },
  ]; });
  expect(document.activeElement).toBe(search);
  expect(row("team-api / Example")?.getAttribute("aria-pressed")).toBe("true");
  expect(row("custom-local")).toBeDefined();
  expect(row("custom-local / ")).toBeUndefined();
  expect(row("claude-local / Haiku")).toBeDefined();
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
  act(() => row("custom-local")!.click());
  expect(onSelect).toHaveBeenLastCalledWith({ connection: "custom-local", model: "" });
  act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(document.activeElement).toBe(trigger);
});
