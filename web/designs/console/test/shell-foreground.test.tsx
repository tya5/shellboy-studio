// @vitest-environment happy-dom
// Studio #167 (Core #437): running shells in Activity say Foreground or Background from the typed
// `foreground` fact on shell.list only, and the row menu acts on the exact shell execution.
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
async function openActions(container: HTMLElement) {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Item actions"]')!;
  await act(async () => { trigger.click(); await flush(); });
  return [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
}

it("labels running shells from the typed foreground fact and puts shell actions in the row menu", async () => {
  const f = await open();
  try {
    expect(mark("exec-fg")).toBe("Foreground");
    expect(mark("exec-bg")).toBe("Background");
    expect(mark("exec-unknown")).toBe("");
    const items = await openActions(row("exec-fg"));
    const background = items.find(item => item.textContent?.trim() === "Move to background");
    expect(background).toBeDefined();
    expect(items.find(item => item.textContent?.trim() === "Stop this shell")).toBeDefined();
    await act(async () => { background!.click(); await settle(f.t, f.db); });
    expect(f.t.calls("shell.background").at(-1)?.args).toEqual({ execution_id: "exec-fg" });
    await confirmBackground(f);
    expect(mark("exec-fg")).toBe("Background");
  } finally { f.model.dispose(); f.data.stop(); }
});

it("uses the Japanese words 前面 and 裏", async () => {
  const f = await open("ja");
  try {
    expect(mark("exec-fg")).toBe("前面");
    expect(mark("exec-bg")).toBe("裏");
  } finally { f.model.dispose(); f.data.stop(); }
});

it("keeps an accepted shell-held receipt provisional until the exact message is applied", async () => {
  const f = await open("en", true);
  try {
    let status = "accepted", thread = "lead";
    let held = true;
    const respond = f.db.answer.bind(f.db);
    f.db.answer = call => call.command === "message.get" ? { ok: true, result: {
      ...call.args as object, thread_id: thread, delivery_status: status,
      ...(held && { held_by: { kind: "foreground_shell", execution_id: "exec-fg" } }),
    } } : respond(call);
    await act(async () => {
      void f.model.send("A queued update");
      await flush(8);
      const call = f.t.calls("message.send").at(-1)!;
      f.db.answered.add(call.id);
      f.t.ok(call.id, { message_id: "own-held", thread_id: "lead", delivery_status: "held" });
      await settle(f.t, f.db);
    });
    expect(f.t.calls("message.get").at(-1)?.args).toEqual({ message_id: "own-held" });
    expect(host!.textContent).toContain("Waiting for the shell to finish");
    expect(f.model.acceptedOwnMessages.peek()).toHaveLength(1);
    const refresh = () => act(async () => {
      f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await settle(f.t, f.db);
    });
    status = "applied"; held = false; thread = "other";
    await refresh();
    expect(f.model.acceptedOwnMessages.peek()).toHaveLength(1);
    thread = "lead";
    await refresh();
    expect(f.model.acceptedOwnMessages.peek()).toHaveLength(0);
    expect(host!.textContent).toContain("A queued update");
    expect(host!.textContent).not.toContain("Waiting for the shell to finish");
    expect(f.model.handle.peek()?.provisional.ownRows.peek()[0]?.phase).toBe("saved");
  } finally { f.model.dispose(); f.data.stop(); }
});
it("keeps shell-wait captions for every held own message ID", async () => {
  const f = await open("en", true);
  try {
    const heldIds = new Set(["own-held-1", "own-held-2"]);
    const base = f.db.answer.bind(f.db);
    f.db.answer = call => call.command === "message.get"
      ? { ok: true, result: { message_id: (call.args as { message_id: string }).message_id, thread_id: "lead", delivery_status: "pending", ...(heldIds.has((call.args as { message_id: string }).message_id) ? { held_by: { kind: "foreground_shell", execution_id: "exec-fg" } } : {}) } }
      : base(call);
    for (const [text, messageId] of [["First queued update", "own-held-1"], ["Second queued update", "own-held-2"]] as const) {
      let sending!: Promise<boolean>;
      await act(async () => { sending = f.model.send(text); await flush(8); });
      const call = f.t.calls("message.send").at(-1)!;
      f.db.answered.add(call.id);
      await act(async () => { f.t.ok(call.id, { message_id: messageId, thread_id: "lead", delivery_status: "accepted" }); await sending; await flush(8); });
    }
    await act(async () => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }); await settle(f.t, f.db); });
    const rows = [...host!.querySelectorAll<HTMLElement>("[data-pending-own-message]")];
    expect(rows).toHaveLength(2);
    expect(rows.map(row => row.textContent).filter(text => text?.includes("Waiting for the shell to finish"))).toHaveLength(2);
    expect(f.t.calls("message.get").map(call => (call.args as { message_id: string }).message_id)).toEqual(expect.arrayContaining([...heldIds]));
  } finally { f.model.dispose(); f.data.stop(); }
});
