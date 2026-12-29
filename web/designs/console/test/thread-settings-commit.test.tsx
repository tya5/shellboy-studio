// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { activeCursor, details, flush, summary, type FakeTransport } from "../../../data/test/harness";
import { signalArrival } from "../../../test-support/signal-arrival";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

let host: HTMLElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });

async function panel() {
  const f = await fixtureModel({ connectionKind: "http", capabilities: ["thread.settings"], configure(db) {
    Object.assign(db.details.lead!, { cwd: "/home/me/dev/shellboy", max_tokens: 2000, auto_compact_at: 180000, auto_compact_target_percent: 30,
      summary_max_chars: 700, spill: false, effective_spill: false });
  } });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={context} />, host!));
  act(() => f.model.setPanelTab("thread"));
  const row = (field: string) => host!.querySelector<HTMLElement>(`[data-setting-id="thread.${field}"]`)!;
  return { ...f, row };
}

const edits = [
  ["max_tokens", "4096", 4096, "4,096"],
  ["auto_compact_at", "150000", 150000, "150000"],
  ["auto_compact_target_percent", "40", 40, "40"],
  ["summary_max_chars", "900", 900, "900"],
  ["spill", "on", true, "On"],
] as const;

// Core advances detail_revision by one for an actual change to these overrides (protocol.md:1074).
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

// Core advances detail_revision by one for an actual working folder change (Core #719, protocol.md:1074).
const folder = { before: "/home/me/dev/shellboy", after: "/home/me/dev/other" };

async function changeFolder() {
  const f = await panel();
  const { t, model, row } = f;
  const label = model.t.value("threadSettings.changeNamed", { field: row("cwd").querySelector("dt")!.textContent! });
  act(() => [...row("cwd").querySelectorAll("button")].find(button => button.getAttribute("aria-label") === label)!.click());
  const input = row("cwd").querySelector<HTMLInputElement>("input")!;
  act(() => { input.value = folder.after; input.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  const call = t.calls("thread.set").at(-1)!;
  expect(call.args).toEqual({ thread_id: "lead", cwd: folder.after });
  const shows = (path: string) => row("cwd").textContent!.includes(path) || row("cwd").querySelector(`[title="${path}"]`) !== null;
  return { ...f, call, shows, reads: t.calls("thread.get").length };
}

it("shows the committed cwd answer with no re-read", async () => {
  const { t, db, call, shows, reads } = await changeFolder();
  await act(async () => { t.ok(call.id, { ...db.details.lead, cwd: folder.after, detail_revision: 2 }); await flush(); });
  expect(t.calls("thread.get")).toHaveLength(reads);
  expect(shows(folder.after)).toBe(true);
  expect(shows(folder.before)).toBe(false);
});

// The same answer differs only in its revision: an equal one (an older Core, before #719) is dropped, not shown.
it.each([[1, false], [2, true]])("shows a cwd answer at detail_revision %i only when it is newer: %s", async (revision, newer) => {
  const { t, db, call, shows, reads } = await changeFolder();
  await act(async () => { t.ok(call.id, { ...db.details.lead, cwd: folder.after, detail_revision: revision }); await flush(); });
  expect(shows(folder.after)).toBe(newer);
  expect(shows(folder.before)).toBe(!newer);
  if (newer) expect(t.calls("thread.get")).toHaveLength(reads);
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

it("shows a renamed title in the Settings row from the summary after-image, with no re-read", async () => {
  const before = summary("lead", { title: "Title before", detail_revision: 1 });
  const after = { ...before, title: "Title from image" };
  const exact = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list"
    && (call.args as { thread_ids?: string[] }).thread_ids?.includes("lead") === true;
  let rereads = false;
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["events.thread_summary", "thread.settings"],
    ownerResponds: call => call.command !== "thread.set" && (call.command !== "thread.get" || !rereads), configure(db) {
      db.threads = { lead: before };
      db.details.lead = details("lead", { title: before.title, detail_revision: 1 });
      const answer = db.answer.bind(db);
      db.answer = call => exact(call) ? { ok: true, result: { items: [before], change_cursor: activeCursor(1) } } : answer(call);
    } });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  const titleRow = () => host!.querySelector<HTMLElement>('[data-setting-id="thread.title"]')!;
  const ready = signalArrival(() => f.data.threadRows.value.get("lead")?.title === before.title && f.model.binding.value?.handle?.captureSavedSettings() ? true : undefined);
  await act(async () => { render(<App context={context} />, host!); f.model.setPanelTab("thread"); await ready.promise; });
  expect(titleRow().textContent).toContain(before.title);
  act(() => titleRow().querySelector("button")!.click());
  const input = host!.querySelector<HTMLInputElement>("dialog[open] input")!;
  act(() => { input.value = after.title; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const write = f.t.request("thread.set", () => true);
  await act(async () => { host!.querySelector<HTMLButtonElement>('dialog[open] button[type="submit"]')!.click(); });
  const call = await write;
  expect(call.args).toEqual({ thread_id: "lead", title: after.title });
  rereads = true;
  const reads = f.t.calls("thread.get").length;
  // A title change leaves detail_revision unchanged; the summary after-image carries the committed title.
  await act(async () => {
    f.t.ok(call.id, details("lead", { title: after.title, detail_revision: 1 }));
    f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["lead"],
      summaries: { from: activeCursor(1), to: activeCursor(2), changes: [{ seq: 2, thread_id: "lead", summary: { ...after, active: false } }] } });
    await flush();
  });
  const pending = f.t.calls("thread.get").slice(reads);
  expect(pending.every(read => !f.db.answered.has(read.id))).toBe(true);
  expect(titleRow().textContent).toContain(after.title);
  f.model.dispose(); f.data.stop();
});

// #586: a list-only mark names no Thread yet retires the open row's saved-settings proof. The Thread tab's
// settings action shares that proof with the model picker and the header rename, so it must recover too.
it.each([
  ["retention-only", { index_changed: false, retention_changed: true }],
  ["index and retention", { index_changed: true, retention_changed: true }],
] as const)("renames from the Thread tab after a %s notification without reopening the Thread (#586)", async (_mark, marks) => {
  const row = summary("lead", { title: "Title before", detail_revision: 1 });
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["events.thread_summary", "thread.settings"],
    ownerResponds: call => call.command !== "thread.set", configure(db) {
      db.threads = { lead: row };
      db.details.lead = details("lead", { title: row.title, detail_revision: 1 });
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids?.includes("lead")
        ? { ok: true, result: { items: [row], change_cursor: activeCursor(1) } } : answer(call);
    } });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true };
  host = document.body.appendChild(document.createElement("div"));
  const titleRow = () => host!.querySelector<HTMLElement>('[data-setting-id="thread.title"]')!;
  const ready = signalArrival(() => f.data.threadRows.value.get("lead") && f.model.binding.value?.handle?.captureSavedSettings() ? true : undefined);
  await act(async () => { render(<App context={context} />, host!); f.model.setPanelTab("thread"); await ready.promise; });
  const exact = f.t.request("thread.list", ({ args }) => (args as { thread_ids?: string[] }).thread_ids?.includes("lead") === true);
  await act(async () => { f.t.push({ t: "changed", thread_ids: [], list: true, config_changed: false, ...marks }); await flush(); });
  // The exact owner reply is the settings basis, not a list page or a reopen.
  const read = await exact;
  const answered = f.db.answer(read);
  if (!answered.ok) throw new Error("Fixture refused the exact Thread read");
  await act(async () => { f.t.ok(read.id, answered.result); await flush(); });
  act(() => titleRow().querySelector("button")!.click());
  const input = host!.querySelector<HTMLInputElement>("dialog[open] input")!;
  act(() => { input.value = "Title after"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { host!.querySelector<HTMLButtonElement>('dialog[open] button[type="submit"]')!.click(); await flush(); });
  expect(f.t.calls("thread.set").map(call => call.args)).toEqual([{ thread_id: "lead", title: "Title after" }]);
  f.model.dispose(); f.data.stop();
});
