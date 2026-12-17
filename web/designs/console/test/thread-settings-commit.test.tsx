// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { flush } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

let host: HTMLElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });

async function panel() {
  const f = await fixtureModel({ capabilities: ["thread.settings"], configure(db) {
    Object.assign(db.details.lead!, { cwd: "/home/me/dev/shellboy", max_tokens: 2000, auto_compact_at: 180000, auto_compact_target_percent: 30,
      summary_max_chars: 700, spill: false, effective_spill: false });
  } });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, setPrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={context} />, host!));
  act(() => f.model.setPanelTab("thread"));
  const row = (field: string) => host!.querySelector<HTMLElement>(`[data-setting-id="thread.${field}"]`)!;
  return { ...f, row };
}

const edits = [
  ["cwd", "/home/me/elsewhere", "/home/me/elsewhere", "/home/me/elsewhere"],
  ["max_tokens", "4096", 4096, "4,096"],
  ["auto_compact_at", "150000", 150000, "150000"],
  ["auto_compact_target_percent", "40", 40, "40"],
  ["summary_max_chars", "900", 900, "900"],
  ["spill", "on", true, "On"],
] as const;

it.each(edits)("shows the committed %s answer with no re-read", async (field, wire, value, shown) => {
  const { t, db, model, row } = await panel();
  const label = model.t.value("threadSettings.changeNamed", { field: row(field).querySelector("dt")!.textContent! });
  const change = [...row(field).querySelectorAll("button")].find(button => button.getAttribute("aria-label") === label)!;
  act(() => change.click());
  const control = row(field).querySelector<HTMLInputElement | HTMLSelectElement>("input, select")!;
  act(() => { control.value = wire; control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })); });
  act(() => { control.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  const call = t.calls("thread.set").at(-1)!;
  expect(call.args).toEqual({ thread_id: "lead", [field]: wire });
  const reads = t.calls("thread.get").length;
  await act(async () => { t.ok(call.id, { ...db.details.lead, [field]: value, ...(field === "spill" ? { effective_spill: true } : {}), detail_revision: 2 }); await flush(); });
  expect(t.calls("thread.get")).toHaveLength(reads);
  const text = row(field).textContent!;
  expect(text.includes(shown) || row(field).querySelector(`[title="${shown}"]`) !== null).toBe(true);
});

it("shows the committed title answer with no re-read", async () => {
  const { t, db, row } = await panel();
  act(() => row("title").querySelector("button")!.click());
  const input = host!.querySelector<HTMLInputElement>("dialog[open] input")!;
  act(() => { input.value = "Renamed"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { host!.querySelector<HTMLButtonElement>('dialog[open] button[type="submit"]')!.click(); });
  const call = t.calls("thread.set").at(-1)!;
  expect(call.args).toEqual({ thread_id: "lead", title: "Renamed" });
  const reads = t.calls("thread.get").length;
  await act(async () => { t.ok(call.id, { ...db.details.lead, title: "Renamed", detail_revision: 2 }); await flush(); });
  expect(t.calls("thread.get")).toHaveLength(reads);
  expect(row("title").textContent).toContain("Renamed");
});

it("shows the committed inherited value after a reset with no re-read", async () => {
  const { t, db, model, row } = await panel();
  const label = model.t.value("threadSettings.changeNamed", { field: row("spill").querySelector("dt")!.textContent! });
  act(() => [...row("spill").querySelectorAll("button")].find(button => button.getAttribute("aria-label") === label)!.click());
  act(() => [...row("spill").querySelectorAll("button")].find(button => button.textContent === "Reset to default")!.click());
  const call = t.calls("thread.set").at(-1)!;
  expect(call.args).toEqual({ thread_id: "lead", spill: "" });
  const reads = t.calls("thread.get").length;
  await act(async () => { t.ok(call.id, { ...db.details.lead, spill: null, effective_spill: true, detail_revision: 2 }); await flush(); });
  expect(t.calls("thread.get")).toHaveLength(reads);
  expect(row("spill").textContent).toContain("On");
});
