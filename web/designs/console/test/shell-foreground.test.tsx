// @vitest-environment happy-dom
// Studio #167 (Core #437): running shells in Activity say Foreground or Background from the typed
// `foreground` fact on shell.list only, and the foreground row shows its exact-execution Background action.
import "@preact/signals";
import { useState } from "preact/hooks";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { details, flush, settle } from "../../../data/test/harness";
import type { Lang } from "../../../ui-core/src/i18n";
import { Conversation } from "../screens/Conversation";

let host: HTMLElement | undefined;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
});

const started = "2026-11-07T10:20:00Z";
const work = (id: string) => ({ kind: "shell", id: `work-${id}`, thread_id: "lead", run_id: "run-1", execution_id: id, state: "running", turn_id: "turn-1", started_at: started });

async function open(lang: Lang = "en", phone = false) {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], lang, configure(db) {
    db.details.lead = details("lead", { run_id: "run-1", turn_id: "turn-1" });
    db.work.lead = [work("exec-fg"), work("exec-bg"), work("exec-unknown")];
    db.shells.lead = [
      { execution_id: "exec-fg", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "cargo build", foreground: true },
      { execution_id: "exec-bg", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "python -m http.server", foreground: false },
      { execution_id: "exec-unknown", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "sleep 30" },
    ];
  } });
  host = document.createElement("div");
  document.body.append(host);
  const View = () => {
    const [opened, setOpened] = useState(false);
    return <><style>{phone ? "[data-panel-root]:not([data-phone-panel]){display:none}" : ""}</style><Conversation model={f.model} phonePanel={opened} onOpenPhonePanel={() => setOpened(true)} onClosePhonePanel={() => setOpened(false)} /></>;
  };
  await act(async () => { render(<View />, host!); await settle(f.t, f.db); });
  return f;
}

/** The owner's saved fact moves the foreground shell to the background and sends its ordinary hint. */
async function confirmBackground(f: Awaited<ReturnType<typeof open>>) {
  f.db.shells.lead = f.db.shells.lead!.map(shell => shell.execution_id === "exec-fg" ? { ...shell, foreground: false } : shell);
  await act(async () => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }); await settle(f.t, f.db); });
}

const row = (id: string) => host!.querySelector<HTMLElement>(`[data-panel-row-id="${id}"]`)!;
const mark = (id: string) => row(id).querySelector(".panel-list-main [data-status]")?.textContent ?? "";
const visibleButtons = (id: string) => [...row(id).querySelectorAll<HTMLButtonElement>(":scope > button:not(.panel-list-main)")];
async function menuItems(id: string): Promise<string[]> {
  await act(async () => { row(id).querySelector<HTMLButtonElement>(".list-row-action button")!.click(); await flush(); });
  const items = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].map(item => item.textContent?.trim() ?? "");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await flush(); });
  return items;
}

it("labels running shells from the typed foreground fact and puts Background on the foreground row", async () => {
  const f = await open();
  try {
    expect(mark("exec-fg")).toBe("Foreground");
    expect(mark("exec-bg")).toBe("Background");
    expect(row("exec-unknown").querySelector(".panel-list-main [data-status]")).toBeNull();
    const fgButtons = visibleButtons("exec-fg");
    expect(fgButtons[0]).toBeDefined();
    expect(visibleButtons("exec-bg")).toEqual([]);
    expect(visibleButtons("exec-unknown")).toEqual([]);
    // The same action, not a second one: it leaves the foreground row's menu and stays in the others.
    expect(await menuItems("exec-fg")).not.toContain("Move to background");
    expect(await menuItems("exec-unknown")).toContain("Move to background");
    await act(async () => { fgButtons[0]!.click(); await flush(8); await settle(f.t, f.db); });
    expect(f.t.calls("shell.background").at(-1)?.args).toEqual({ execution_id: "exec-fg" });
    // The owner confirms: the shell keeps running in the background, reported on its ordinary hint.
    fgButtons[0]!.focus();
    expect(document.activeElement).toBe(fgButtons[0]);
    await confirmBackground(f);
    expect(mark("exec-fg")).toBe("Background");
    // The removed action held focus, so the row hands it to its own selection button.
    expect(document.activeElement).toBe(row("exec-fg").querySelector(".panel-list-main"));
    expect(visibleButtons("exec-fg")).toEqual([]);
    expect(await menuItems("exec-fg")).toContain("Move to background");
  } finally { f.model.dispose(); f.data.stop(); }
});

it.each([
  ["another button", () => row("exec-bg").querySelector<HTMLButtonElement>(".panel-list-main")!],
  ["the page body", () => document.body],
] as const)("does not move focus that is on %s when the action is removed", async (_name, where) => {
  const f = await open();
  try {
    visibleButtons("exec-fg")[0]!.focus();
    const target = where();
    if (target === document.body) (document.activeElement as HTMLElement).blur(); else target.focus();
    expect(document.activeElement).toBe(target);
    await confirmBackground(f);
    expect(visibleButtons("exec-fg")).toEqual([]);
    expect(document.activeElement).toBe(target);
  } finally { f.model.dispose(); f.data.stop(); }
});

it("uses the Japanese words 前面 and 裏", async () => {
  const f = await open("ja");
  try {
    expect(mark("exec-fg")).toBe("前面");
    expect(mark("exec-bg")).toBe("裏");
  } finally { f.model.dispose(); f.data.stop(); }
});

it("links a held own message to the exact Activity shell and clears the line after Background", async () => {
  const f = await open("en", true);
  try {
    f.db.work.lead = [work("exec-bg"), work("exec-fg")];
    let sequence = 0;
    let blocker = { kind: "response_generation", execution_id: "exec-fg" };
    const respond = f.db.answer.bind(f.db);
    f.db.answer = call => {
      const response = respond(call);
      if (call.command !== "history.window" || !(call.args as { include_observation?: boolean }).include_observation || !response?.ok) return response;
      return { ...response, result: { ...response.result as object, observation: {
        read_sequence: ++sequence, activity: { run_id: "run-1", turn_id: "turn-1" },
        pending: { items: [{ message_id: "own-held", held_by: blocker }] },
      } } };
    };
    await act(async () => {
      void f.model.send("A queued update");
      await flush(8);
      const call = f.t.calls("message.send").at(-1)!;
      f.db.answered.add(call.id);
      f.t.ok(call.id, { message_id: "own-held", thread_id: "lead", delivery_status: "accepted" });
      f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await settle(f.t, f.db);
    });
    const pending = () => host!.querySelector('[data-pending-own-message]')!;
    expect(pending().textContent).not.toContain("Waiting for the shell to finish");
    blocker = { kind: "foreground_shell", execution_id: "exec-fg" };
    const hint = () => f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
    await act(async () => { hint(); await settle(f.t, f.db); });
    expect(pending().textContent).toContain("Waiting for the shell to finish");
    const link = [...pending().querySelectorAll('button')].find(button => button.textContent === "Open shell in Activity")!;
    await act(async () => { link.click(); await settle(f.t, f.db); });
    const sheet = host!.querySelector<HTMLDialogElement>('dialog[open]')!;
    const detail = sheet.querySelector('[data-panel-detail]')!;
    expect(detail.textContent).toContain("cargo build");
    expect(f.t.calls("shell.read").at(-1)?.args).toMatchObject({ execution_id: "exec-fg" });
    const back = sheet.querySelector<HTMLButtonElement>('button[aria-label="Back to Activity"]')!;
    expect(document.activeElement).toBe(sheet.querySelector('button[aria-label="Close"]'));
    await act(async () => { back.click(); await settle(f.t, f.db); });
    const target = [...sheet.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.includes('cargo build'))!;
    expect(document.activeElement).toBe(target);
    const action = [...target.parentElement!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === f.model.t.value('action.shellBackground'))!;
    await act(async () => { action.click(); await flush(8); await settle(f.t, f.db); });
    expect(f.t.calls("shell.background").at(-1)?.args).toEqual({ execution_id: "exec-fg" });
    // Hold the old foreground reply across the hint that publishes Background.
    let delayed: { id: number; result: unknown } | undefined;
    f.t.onCall = call => {
      if (call.command !== 'shell.list') return;
      expect(delayed).toBeUndefined();
      const result = f.db.answer(call);
      if (!result.ok) throw new Error(result.code);
      delayed = { id: call.id, result: result.result };
      f.db.answered.add(call.id);
    };
    await act(async () => { hint(); await settle(f.t, f.db); });
    expect(delayed).toBeDefined();
    expect(pending().textContent).not.toContain("Waiting for the shell to finish");
    f.t.onCall = undefined;
    await confirmBackground(f);
    const backgroundRow = () => sheet.querySelector('[data-panel-row-id="exec-fg"]')?.textContent;
    expect(backgroundRow()).toContain('Background');
    await act(async () => { f.t.ok(delayed!.id, delayed!.result); await settle(f.t, f.db); });
    expect([...pending().querySelectorAll('button')].some(button => button.textContent === "Open shell in Activity")).toBe(false);
    expect(backgroundRow()).toContain('Background');
  } finally { f.model.dispose(); f.data.stop(); }
});
