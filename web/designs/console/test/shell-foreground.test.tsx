// @vitest-environment happy-dom
// Studio #167 (Core #437): running shells in Activity say Foreground or Background from the typed
// owner foreground fact, and the row menu acts on the exact shell execution.
import "@preact/signals";
import { useState } from "preact/hooks";
import { type ComponentChildren } from "preact";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { details, flush, settle } from "../../../data/test/harness";
import type { Lang } from "../../../ui-core/src/i18n";
import { useConversationPanel } from "../screens/ConversationSurfaceView";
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
    db.work.lead = [{kind:"turn",id:"turn-1",thread_id:"lead",run_id:"run-1",state:"running"}, work("exec-fg"), work("exec-bg"), work("exec-unknown")];
    db.history.lead = [{ node_id: "shell-node", kind: "assistant_response", items: [{ kind: "tool_call", item_identity: "shell-call", execution_ids: ["exec-fg"] }], executions: [{ execution_id: "exec-fg", kind: "shell", state: "running" }] }];
    db.shells.lead = [
      { execution_id: "exec-fg", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "cargo build", foreground: true },
      { execution_id: "exec-bg", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "python -m http.server", foreground: false },
      { execution_id: "exec-unknown", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "sleep 30" },
    ];
  } });
  host = document.createElement("div");
  document.body.append(host);
  const View = () => {
    const [requestedThread, setRequestedThread] = useState<string>();
    const thread = f.model.handle.value?.threadId;
    const panel = useConversationPanel({ t: f.model.t.value, placement: phone ? "header" : "dock",
      admittedThread: thread, requestedThread, open: () => setRequestedThread(thread), close: () => setRequestedThread(undefined) });
    return <Conversation model={f.model} panelView={panel} />;
  };
  await act(async () => { render(<View />, host!); await settle(f.t, f.db); });
  return f;
}

function placement(f: Awaited<ReturnType<typeof open>>, execution_id = "exec-fg", seq = 1, thread_id = "lead") {
  f.t.push({ t: "shell_placement", thread_id, execution_id, seq });
}

const row = (id: string) => host!.querySelector<HTMLElement>(`[data-panel-row-id="${id}"]`)!;
const placementLabel = (id: string) => row(id).querySelector('[data-section-slot="placement"]')?.getAttribute("aria-label") ?? "";
async function openActions(container: HTMLElement) {
  const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="Shell actions"]')!;
  await act(async () => { trigger.click(); await flush(); });
  return [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
}

it("labels running shells from the typed foreground fact and puts shell actions in the row menu", async () => {
  const f = await open();
  try {
    expect(placementLabel("exec-fg")).toBe("Foreground");
    expect(placementLabel("exec-bg")).toBe("Background");
    expect(placementLabel("exec-unknown")).toBe("");
    const items = await openActions(row("exec-fg"));
    const background = items.find(item => item.textContent?.trim() === "Move to background");
    expect(background).toBeDefined();
    expect(items.find(item => item.textContent?.trim() === "Stop this shell")).toBeDefined();
    await act(async () => { background!.click(); await settle(f.t, f.db); });
    expect(f.t.calls("shell.background").at(-1)?.args).toEqual({ execution_id: "exec-fg" });
    expect(placementLabel("exec-fg")).toBe("Foreground");
    const reads = f.t.calls("shell.list").length;
    const ordinary = f.db.answer.bind(f.db);
    f.db.answer = call => call.command === "shell.get"
      ? { ok: true, result: { execution_id: "exec-fg", thread_id: "lead", state: "running", foreground: false } }
      : ordinary(call);
    await act(async () => { placement(f, "exec-fg", 1, "other"); await settle(f.t, f.db); });
    expect(f.t.calls("shell.get")).toHaveLength(0);
    expect(placementLabel("exec-fg")).toBe("Foreground");
    await act(async () => { placement(f); await settle(f.t, f.db); });
    expect(f.t.calls("shell.get").map(call => call.args)).toEqual([{ execution_id: "exec-fg" }]);
    expect(f.t.calls("shell.list")).toHaveLength(reads);
    expect(placementLabel("exec-fg")).toBe("Background");
    expect(placementLabel("exec-unknown")).toBe("");
  } finally { f.model.dispose(); f.data.stop(); }
});

it("recovers placement after resync without a change to Work or History", async () => {
  const f = await open();
  try {
    const before = f.t.calls("shell.list").length;
    const answer = f.db.answer.bind(f.db);
    f.db.answer = call => {
      if (call.command !== "shell.get") return answer(call);
      const id = (call.args as { execution_id: string }).execution_id;
      const shell = f.db.shells.lead!.find(shell => shell.execution_id === id)!;
      return { ok: true, result: id === "exec-fg" ? { ...shell, foreground: false } : shell };
    };
    expect(placementLabel("exec-fg")).toBe("Foreground");
    await act(async () => { f.t.push({ t: "resync" }); await settle(f.t, f.db); });
    expect(placementLabel("exec-fg")).toBe("Background");
    expect(placementLabel("exec-unknown")).toBe("");
    expect(f.t.calls("shell.list")).toHaveLength(before);
  } finally { f.model.dispose(); f.data.stop(); }
});

it("coalesces placement hints and keeps accepted exact facts when an older list returns", async () => {
  const f = await open();
  try {
    let heldList: ReturnType<typeof f.t.calls>[number] | undefined;
    f.t.onCall = call => {
      if (call.command === "shell.list") heldList = call;
      else if (call.command !== "shell.get") return;
      f.db.answered.add(call.id);
    };
    f.db.work.lead!.push(work("exec-new"));
    await act(async () => { f.t.push({ t: "changed", thread_ids: ["lead"], config_changed: false, list: false }); await settle(f.t, f.db); });
    expect(heldList).toBeDefined();
    f.db.shells.lead = f.db.shells.lead!.map(shell => shell.execution_id === "exec-fg"
      ? { ...shell, command_excerpt: "cargo check --locked" } : shell);
    const stale = f.db.answer(heldList!);
    await act(async () => { placement(f, "exec-fg", 1); placement(f, "exec-fg", 2); placement(f, "exec-fg", 3); await settle(f.t, f.db); });
    expect(f.t.calls("shell.get")).toHaveLength(1);
    const reply = (i: number, foreground: boolean) => f.t.ok(f.t.calls("shell.get")[i]!.id, { thread_id: "lead", execution_id: "exec-fg", state: "running", foreground });
    await act(async () => { reply(0, true); await settle(f.t, f.db); });
    expect(f.t.calls("shell.get")).toHaveLength(2);
    expect(placementLabel("exec-fg")).toBe("Foreground");
    await act(async () => { reply(1, false); await settle(f.t, f.db); });
    expect(placementLabel("exec-fg")).toBe("Background");
    expect(stale.ok).toBe(true);
    await act(async () => { if (stale.ok) f.t.ok(heldList!.id, stale.result); await settle(f.t, f.db); });
    expect(placementLabel("exec-fg")).toBe("Background");
    expect(f.t.calls("shell.get")).toHaveLength(2);
    await act(async () => { f.model.openInPanel({ kind: "step", id: "exec-fg" }); await settle(f.t, f.db); });
    const actions = host!.querySelector<HTMLButtonElement>('[data-panel-detail] button[aria-label="Shell actions"]')!;
    await act(async () => { actions.click(); await flush(); });
    const stop = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Stop this shell")!;
    await act(async () => { stop.click(); await flush(); });
    const confirmation = document.body.querySelector('[role="alertdialog"]');
    expect(confirmation?.textContent).toContain("cargo check --locked");
    expect(confirmation?.textContent).not.toContain("cargo build");
    expect(f.t.calls("shell.stop")).toHaveLength(0);
  } finally { f.model.dispose(); f.data.stop(); }
});

it("removes a stopped shell from Activity and its saved detail actions without waiting for shell metadata", async () => {
  const f = await open();
  const detailActions = () => host!.querySelector('[data-panel-detail] button[aria-label="Shell actions"]');
  try {
    await act(async () => { f.model.openInPanel({ kind: "step", id: "exec-fg" }); await settle(f.t, f.db); });
    expect(row("exec-fg")).not.toBeNull();
    expect(detailActions()).not.toBeNull();
    const read = f.db.answer.bind(f.db);
    f.db.answer = call => {
      if (call.command === "shell.stop") {
        f.db.work.lead = f.db.work.lead!.filter(item => item.execution_id !== "exec-fg");
        f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
        return { ok: true, result: { accepted: true } };
      }
      return read(call);
    };
    const onCall = f.t.onCall;
    f.t.onCall = call => {
      onCall?.(call);
      // Leave the previously accepted running metadata in place during settlement.
      if (call.command === "shell.list") f.db.answered.add(call.id);
    };
    await act(async () => { (detailActions() as HTMLButtonElement).click(); await flush(); });
    const stop = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Stop this shell")!;
    await act(async () => { stop.click(); await flush(); });
    const confirm = [...document.body.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find(button => button.textContent?.trim() === "Stop this shell")!;
    await act(async () => { confirm.click(); await settle(f.t, f.db); });
    expect(row("exec-fg")).toBeNull();
    expect(row("exec-bg")).not.toBeNull();
    expect(host!.querySelector('[data-panel-detail] .cmd')).not.toBeNull();
    expect(detailActions()).toBeNull();
  } finally { f.model.dispose(); f.data.stop(); }
});

it("keeps selected output across Work departure before a saved step is available", async () => {
  const f = await open();
  const id = "exec-bg"; // Only Work knows this execution; there is no saved History row.
  const panel = () => host!.querySelector('[data-panel-detail]')!;
  const actions = () => panel().querySelector('button[aria-label="Shell actions"]');
  const reads = () => f.t.calls("shell.read").filter(call => (call.args as { execution_id: string }).execution_id === id);
  const hint = () => f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
  try {
    const onCall = f.t.onCall;
    let workUpdate: number | undefined;
    let holdWork = false;
    f.t.onCall = call => {
      onCall?.(call);
      if (call.command === "shell.read" && (call.args as { execution_id: string }).execution_id === id) f.db.answered.add(call.id);
      if (holdWork && call.command === "status" && (call.args as { thread_id?: string }).thread_id === "lead") {
        workUpdate = call.id;
        f.db.answered.add(call.id);
      }
    };
    const answerOutput = (callId: number, text: string, output_complete: boolean) =>
      f.t.ok(callId, { execution_id: id, text, output_complete });
    await act(async () => { f.model.openInPanel({ kind: "step", id }); await settle(f.t, f.db); });
    await act(async () => { answerOutput(reads().at(-1)!.id, "Initial output", false); await settle(f.t, f.db); });
    expect(actions()).not.toBeNull();
    expect(panel().textContent).toContain("Initial output");

    holdWork = true;
    const initial = reads().at(-1)!.id;
    await act(async () => { hint(); await settle(f.t, f.db); });
    const earlier = reads().at(-1)!.id;
    expect(earlier).not.toBe(initial);
    f.db.work.lead = f.db.work.lead!.filter(item => item.execution_id !== id);
    const status = f.db.answer(f.t.calls("status").find(call => call.id === workUpdate)!);
    if (!status.ok) throw new Error("fixture status failed");
    holdWork = false;
    await act(async () => { f.t.ok(workUpdate!, status.result); await settle(f.t, f.db); });
    expect(row(id)).toBeNull();
    expect(actions()).toBeNull();
    expect(panel().textContent).toContain("Initial output");

    await act(async () => { answerOutput(earlier, "Earlier output", false); await settle(f.t, f.db); });
    const followUp = reads().at(-1)!.id;
    expect(followUp).not.toBe(earlier);
    await act(async () => { answerOutput(followUp, "Final saved output", true); await settle(f.t, f.db); });
    expect(panel().textContent).toContain("Final saved output");
    expect(panel().textContent).not.toContain(f.model.t.value("work.textUnavailable"));
    const settled = reads().length;
    await act(async () => { hint(); await settle(f.t, f.db); });
    expect(reads()).toHaveLength(settled);
  } finally { f.model.dispose(); f.data.stop(); }
});

it("uses the Japanese words 前面 and 裏", async () => {
  const f = await open("ja");
  try {
    expect(placementLabel("exec-fg")).toBe("前面");
    expect(placementLabel("exec-bg")).toBe("裏");
  } finally { f.model.dispose(); f.data.stop(); }
});

it("shows only the pending shell-wait caption from exact message.get held_by", async () => {
  const f = await open("en", true);
  try {
    let held = false;
    const base = f.db.answer.bind(f.db);
    f.db.answer = call => call.command === "message.get"
      ? { ok: true, result: { message_id: "own-held", thread_id: "lead", delivery_status: "pending", ...(held ? { held_by: { kind: "foreground_shell", execution_id: "exec-fg" } } : {}) } }
      : base(call);
    await act(async () => {
      void f.model.send("A queued update");
      await flush(8);
      const call = f.t.calls("message.send").at(-1)!;
      f.db.answered.add(call.id);
      f.t.ok(call.id, { message_id: "own-held", thread_id: "lead", delivery_status: "accepted" });
      await flush(8);
    });
    const pending = () => host!.querySelector('[data-pending-own-message]')!;
    expect(f.t.calls("message.get").map(call => call.args)).toContainEqual({ message_id: "own-held", source_thread_id: "lead" });
    expect(pending().textContent).not.toContain("Waiting for the shell to finish");
    held = true;
    await act(async () => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }); await settle(f.t, f.db); });
    expect(pending().textContent).toContain("Waiting for the shell to finish");
    expect([...pending().querySelectorAll("button")].some(button => button.textContent === "Open shell in Activity")).toBe(false);
  } finally { f.model.dispose(); f.data.stop(); }
});

it("keeps both held messages in place across unrelated History and re-reads only the invalidated hold", async () => {
  const f = await open("en", true);
  try {
    const heldIds = new Set(["own-held-1", "own-held-2"]);
    const base = f.db.answer.bind(f.db);
    const holder = new Map([["own-held-1", "exec-fg"], ["own-held-2", "exec-unknown"]]);
    f.db.answer = call => {
      if (call.command !== "message.get") return base(call);
      const { message_id } = call.args as { message_id: string };
      return { ok: true, result: { message_id, thread_id: "lead", delivery_status: "pending",
        ...(heldIds.has(message_id) ? { held_by: { kind: "foreground_shell", execution_id: holder.get(message_id) } } : {}) } };
    };
    for (const [text, messageId] of [["First queued update", "own-held-1"], ["Second queued update", "own-held-2"]] as const) {
      let sending!: Promise<boolean>;
      await act(async () => { sending = f.model.send(text); await flush(8); });
      const call = f.t.calls("message.send").at(-1)!;
      f.db.answered.add(call.id);
      await act(async () => { f.t.ok(call.id, { message_id: messageId, thread_id: "lead", delivery_status: "accepted" }); await sending; await flush(8); });
    }
    await act(async () => { await settle(f.t, f.db); });
    const rows = () => [...host!.querySelectorAll<HTMLElement>("[data-pending-own-message]")];
    const caption = "Waiting for the shell to finish";
    expect(rows().map(row => row.textContent)).toEqual([
      expect.stringContaining("First queued update"), expect.stringContaining("Second queued update"),
    ]);
    expect(rows().every(row => row.textContent?.includes(caption))).toBe(true);
    const readsBefore = f.t.calls("message.get").length;
    await act(async () => {
      f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await flush(); // Leave the ordinary History and shell reads unanswered for this assertion.
    });
    expect(rows().every(row => row.textContent?.includes(caption))).toBe(true);
    expect(f.t.calls("message.get").slice(readsBefore)).toEqual([]);
    await act(async () => { await settle(f.t, f.db); });
    expect(rows().every(row => row.textContent?.includes(caption))).toBe(true);
    expect(f.t.calls("message.get").slice(readsBefore)).toEqual([]);

    const args = { message_id: "own-held-1", source_thread_id: "lead" };
    const rechecks = () => f.t.calls("message.get").slice(readsBefore);
    holder.set("own-held-1", "exec-bg"); // B is already known to be in the background.
    // Deliver A's recheck response, but leave the recheck for B unanswered.
    const ok = f.t.ok.bind(f.t);
    let heldRead: number | undefined;
    f.t.ok = (id, result) => {
      if (rechecks()[1]?.id === id) heldRead = id;
      else ok(id, result);
    };
    try {
      await act(async () => {
        f.db.shells.lead = f.db.shells.lead!.map(shell => shell.execution_id === "exec-fg" ? { ...shell, foreground: false } : shell);
        const source = f.db.answer.bind(f.db);
        f.db.answer = call => call.command === "shell.get"
          ? { ok: true, result: f.db.shells.lead!.find(shell => shell.execution_id === (call.args as { execution_id: string }).execution_id)! }
          : source(call);
        placement(f);
        await settle(f.t, f.db);
      });
    } finally { f.t.ok = ok; }
    expect(rechecks().map(call => call.args)).toEqual([args, args]);
    expect(heldRead).toBeDefined();
    expect(rows().every(row => row.textContent?.includes(caption))).toBe(true);
    await act(async () => {
      ok(heldRead!, { message_id: "own-held-1", thread_id: "lead", delivery_status: "pending",
        held_by: { kind: "foreground_shell", execution_id: "exec-bg" } });
      await flush();
    });
    await act(async () => {
      f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await settle(f.t, f.db);
    });
    expect(rechecks().map(call => call.args)).toEqual([args, args]);
    expect(rows().every(row => row.textContent?.includes(caption))).toBe(true);

    // Terminal evidence starts a read. Neither a refusal nor a reply for a
    // different Thread can replace the last qualified hold or settle that evidence.
    const answer = f.db.answer;
    f.db.answer = call => call.command === "message.get" ? { ok: false, code: "unavailable" } : answer(call);
    await act(async () => {
      f.db.shells.lead = f.db.shells.lead!.map(shell => shell.execution_id === "exec-bg" ? { ...shell, state: "exited", exit_code: 0 } : shell);
      f.db.work.lead = f.db.work.lead!.filter(item => item.execution_id !== "exec-bg");
      f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await settle(f.t, f.db);
    });
    expect(rechecks().map(call => call.args)).toEqual([args, args, args]);
    expect(rows().every(row => row.textContent?.includes(caption))).toBe(true);

    const ownerHint = async () => {
      await act(async () => {
        f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
        await settle(f.t, f.db);
      });
    };
    f.db.answer = call => call.command === "message.get"
      ? { ok: true, result: { message_id: "own-held-1", thread_id: "other", delivery_status: "pending" } }
      : answer(call);
    await ownerHint();
    expect(rechecks().map(call => call.args)).toEqual([args, args, args, args]);
    expect(rows().every(row => row.textContent?.includes(caption))).toBe(true);

    f.db.answer = answer;
    heldIds.delete("own-held-1");
    await ownerHint();
    expect(rechecks().map(call => call.args)).toEqual([args, args, args, args, args]);
    expect(rows().map(row => row.textContent?.includes(caption))).toEqual([false, true]);
  } finally { f.model.dispose(); f.data.stop(); }
});
