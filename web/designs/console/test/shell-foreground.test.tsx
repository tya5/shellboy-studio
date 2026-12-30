// @vitest-environment happy-dom
import { FixtureConversation } from "./mounted-conversation-fixture";
// Studio #167 (Core #437): running shells in Activity say Foreground or Background from the typed
// owner foreground fact, and the row menu acts on the exact shell execution.
import "@preact/signals";
import { domPublication } from "../../../test-support/dom-publication";
import { useState } from "preact/hooks";
import { type ComponentChildren } from "preact";
import { render as drawFixture } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { type FakeOwnerDb, details, flush, respondAsOwner, settle } from "../../../data/test/harness";
import type { Lang } from "../../../ui-core/src/i18n";
import { useConversationPanel } from "../screens/ConversationSurfaceView";
import { Conversation } from "../screens/Conversation";

let host: HTMLElement | undefined;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
});

const foregroundCommand = "cargo build";
const runModel = "Verification model";
const started = "2026-11-07T10:20:00Z";
const work = (id: string) => ({ kind: "shell", id: `work-${id}`, thread_id: "lead", run_id: "run-1", execution_id: id, state: "running", turn_id: "turn-1", started_at: started });

async function open(lang: Lang = "en", phone = false, modelStep = false, configure?: (db: FakeOwnerDb) => void, automaticOwner = false) {
  const f = await fixtureModel({ ownerResponds: automaticOwner ? () => true : undefined, route: "conversation", threadId: "lead", capabilities: ["history.window"], lang, configure(db) {
    db.details.lead = details("lead", { run_id: "run-1", turn_id: "turn-1", model: modelStep ? runModel : null });
    if (modelStep) db.threads.lead = { ...db.threads.lead!, activity: "awaiting_model" };
    db.work.lead = [{kind:"turn",id:"turn-1",thread_id:"lead",run_id:"run-1",state:"running"}, { ...work("exec-fg"), command_excerpt: foregroundCommand }, { ...work("exec-bg"), command_excerpt: "python -m http.server" }, work("exec-unknown")];
    db.history.lead = [{ node_id: "shell-node", kind: "assistant_response", items: [{ kind: "tool_call", item_identity: "shell-call", execution_ids: ["exec-fg"] }], executions: [{ execution_id: "exec-fg", kind: "shell", state: "running" }] }];
    db.shells.lead = [
      { execution_id: "exec-fg", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: foregroundCommand, foreground: true },
      { execution_id: "exec-bg", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "python -m http.server", foreground: false },
      { execution_id: "exec-unknown", thread_id: "lead", run_id: "run-1", turn_id: "turn-1", state: "running", started_at: started, command_excerpt: "sleep 30" },
    ];
    configure?.(db);
  } });
  host = document.createElement("div");
  document.body.append(host);
  const View = () => {
    const [requestedThread, setRequestedThread] = useState<string>();
    const thread = f.model.binding.value?.handle?.threadId;
    const panel = useConversationPanel({ placement: phone ? "header" : "dock",
      admittedThread: thread, requestedThread, open: () => setRequestedThread(thread), close: () => setRequestedThread(undefined) });
    return <FixtureConversation model={f.model} panelPlacement={phone ? "header" : "dock"} panelView={panel} />;
  };
  await act(async () => { render(<View />, host!); if (!automaticOwner) await settle(f.t, f.db); });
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
    expect(placementLabel("exec-fg")).toBe("Foreground");
    await act(async () => { placement(f); await settle(f.t, f.db); });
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
    const nextPlacement = () => f.t.request("shell.get", call => (call.args as { execution_id: string }).execution_id === "exec-fg");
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
    const first = nextPlacement();
    await act(async () => { placement(f, "exec-fg", 1); placement(f, "exec-fg", 2); placement(f, "exec-fg", 3); await settle(f.t, f.db); });
    const current = await first;
    const second = nextPlacement();
    const reply = (id: number, foreground: boolean) => f.t.ok(id, { thread_id: "lead", execution_id: "exec-fg", state: "running", foreground });
    await act(() => reply(current.id, true));
    const fresh = await second;
    expect(placementLabel("exec-fg")).toBe("Foreground");
    const background = domPublication(host!, () => placementLabel("exec-fg") === "Background");
    try { await act(() => reply(fresh.id, false)); await background.promise; } finally { background.dispose(); }
    expect(placementLabel("exec-fg")).toBe("Background");
    expect(stale.ok).toBe(true);
    await act(() => { if (stale.ok) f.t.ok(heldList!.id, stale.result); });
    await act(async () => { f.model.openInPanel({ kind: "step", id: "exec-fg" }); await settle(f.t, f.db); });
    const actions = host!.querySelector<HTMLButtonElement>('[data-panel-detail] button[aria-label="Shell actions"]')!;
    await act(async () => { actions.click(); await flush(); });
    const stop = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Stop this shell")!;
    await act(async () => { stop.click(); await flush(); });
    const confirmation = document.body.querySelector('[role="alertdialog"]');
    expect(confirmation?.textContent).toContain("cargo check --locked");
    expect(confirmation?.textContent).not.toContain(foregroundCommand);
    expect(f.t.calls("shell.stop")).toHaveLength(0);
  } finally { f.model.dispose(); f.data.stop(); }
});

const shellDetail = () => host!.querySelector<HTMLElement>('section[aria-label="Execution details"]')!;
const shellMenu = () => shellDetail()?.querySelector<HTMLButtonElement>('button[aria-label="Shell actions"]');
const detailFact = (label: string) => [...shellDetail()?.querySelectorAll('dt') ?? []]
  .find(term => term.textContent === label)?.nextElementSibling?.textContent;

async function observeShell(published: () => boolean, action?: () => void) {
  const observation = domPublication(document.body, published);
  try {
    if (action) act(action);
    await observation.promise;
  } finally { observation.dispose(); }
}

const shellOpener = (id: string, label: string) => [...row(id)?.querySelectorAll('button') ?? []]
  .find(button => button.textContent?.includes(label));

it.each([
  { description: "npm test", command: "npm test", expectedCommand: "npm test" },
  { description: "Shell execution", command: undefined, expectedCommand: "Message text unavailable" },
])("shows the owner description '$description' even when Work's label is ambiguous", async ({ description, command, expectedCommand }) => {
  const id = "exec-bg";
  const f = await open("en", false, false, db => {
    db.work.lead = db.work.lead!.map(item => item.execution_id === id ? { ...item, command_excerpt: command, description } : item);
  }, true);
  try {
    await observeShell(() => !!shellOpener(id, description));
    await observeShell(() => detailFact("Command") === expectedCommand, () => shellOpener(id, description)!.click());
    expect(detailFact("Description")).toBe(description);
  } finally { f.model.dispose(); f.data.stop(); }
});

it("shows the full shell facts and returns menu focus to the detail heading when the shell ends", async () => {
  const command = "python3 tools/weekly_report.py --input reports/weekly --output reports/draft --period december --format markdown";
  const description = "Prepare the weekly report draft and list everything that still needs a response";
  const id = "exec-fg";
  const history = (state: "running" | "exited") => [{ node_id: "shell-node", kind: "assistant_response",
    items: [{ kind: "tool_call", item_identity: "shell-call", execution_ids: [id] }],
    executions: [{ execution_id: id, kind: "shell", state, command_excerpt: command, description }] }];
  const f = await open("en", false, false, db => {
    db.history.lead = history("running");
    db.work.lead = db.work.lead!.map(item => item.execution_id === id ? { ...item, command_excerpt: command, description } : item);
  }, true);
  try {
    await observeShell(() => !!shellOpener(id, description));
    await observeShell(() => detailFact("Description") === description && detailFact("Command") === command && !!shellMenu(),
      () => shellOpener(id, description)!.click());
    const trigger = shellMenu()!;
    const menuId = trigger.getAttribute("aria-controls")!;
    const menu = () => document.getElementById(menuId);
    const item = () => [...menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []]
      .find(entry => entry.textContent?.trim() === "Stop this shell");
    await observeShell(() => !!item(), () => trigger.click());
    item()!.focus();
    expect(document.activeElement).toBe(item());
    f.db.work.lead = f.db.work.lead!.filter(entry => entry.execution_id !== id);
    f.db.shells.lead = f.db.shells.lead!.map(shell => shell.execution_id === id ? { ...shell, state: "exited", exit_code: 0 } : shell);
    f.db.history.lead = history("exited");
    f.db.historyRevisions.lead = 2;
    await observeShell(() => detailFact("Exit code") === "0" && !shellMenu(), () => {
      f.t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
    });
    expect(shellMenu()).toBeNull();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(shellDetail().querySelector("h2,h3"));
    expect(detailFact("Command")).toBe(command);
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
    // The stop is the sheet's footer action (Studio 660).
    const confirm = document.body.querySelector<HTMLButtonElement>('[role="alertdialog"] .work-sheet-confirmation')!;
    expect(confirm.textContent?.trim()).toBe("Stop shell");
    await act(async () => { confirm.click(); await settle(f.t, f.db); });
    expect(row("exec-fg")).toBeNull();
    expect(row("exec-bg")).not.toBeNull();
    expect(detailFact("Command")).toBe(foregroundCommand);
    expect(detailFact("Description")).toBeUndefined();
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
    await act(async () => { [...row(id).querySelectorAll("button")].find(button => button.textContent?.includes("python -m http.server"))!.click(); await settle(f.t, f.db); });
    await act(async () => { answerOutput(reads().at(-1)!.id, "Initial output", false); await settle(f.t, f.db); });
    expect(actions()).not.toBeNull();
    expect(detailFact("Command")).toBe("python -m http.server");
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

it("keeps exact-only Work placement when distinct holds qualify beside a full page", async () => {
  const listed = Array.from({ length: 200 }, (_, i) => `active-${i}`);
  // Accepted Work from earlier Runs, beyond the base page: only exact reads can place these rows.
  // With the pending message row they fill the 200-row Work page, and two holds then exceed the exact-fact bound.
  const exactOnly = Array.from({ length: 199 }, (_, i) => `earlier-${i}`);
  const first = exactOnly[0]!;
  const last = exactOnly.at(-1)!;
  const holds = ["hold-a", "hold-b"];
  const own = "hold-witness";
  const id = (call: { args?: unknown }) => (call.args as { execution_id: string }).execution_id;
  const f = await open("en", false, false, db => {
    db.shells.lead = listed.map(execution_id => ({ execution_id, state: "running", foreground: false }));
    db.bodies[own] = own;
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "shell.get" && exactOnly.includes(id(call))
      ? { ok: true, result: { execution_id: id(call), thread_id: "lead", state: "running", foreground: false } }
      : answer(call);
  });
  try {
    respondAsOwner(f.t, f.db, call => !["message.send", "history.pending_cohort"].includes(call.command) && !(call.command === "shell.get" && holds.includes(id(call))));
    f.db.work.lead = [{ kind: "message", id: own, message_id: own, thread_id: "lead", state: "accepted", excerpt: own }, ...exactOnly.map(work)];
    const answeredLast = () => f.t.calls("shell.get").some(call => id(call) === last && f.db.answered.has(call.id));
    const reads = domPublication(host!, () => Boolean(row(first)));
    await act(async () => {
      f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      // Each exact read starts after the previous reply; drain them in order.
      for (let i = 0; i < 1000 && !answeredLast(); i++) await flush();
      await flush();
    });
    try { await reads.promise; } finally { reads.dispose(); }
    expect(answeredLast()).toBe(true);
    expect(f.db.shells.lead!.some(shell => shell.execution_id === first)).toBe(false);
    expect(placementLabel(first)).toBe("Background");
    const dispatch = f.t.request("message.send", call => (call.args as { text: string }).text === own);
    const pending = f.t.request("history.pending_cohort", call => (call.args as { thread_id: string }).thread_id === "lead");
    const exact = holds.map(hold => f.t.request("shell.get", call => id(call) === hold));
    let sending!: Promise<boolean>;
    await act(() => { sending = f.model.send(f.model.binding.peek(), own); });
    const send = await dispatch;
    await act(async () => { f.t.ok(send.id, { message_id: own, thread_id: "lead", delivery_status: "accepted" }); expect(await sending).toBe(true); });
    const read = await pending;
    const held_by = (execution_id: string) => ({ kind: "foreground_shell", execution_id });
    await act(() => f.t.ok(read.id, { read_sequence: 1, pending: { items: [{ message_id: own, held_by: held_by(holds[0]!) }, { message_id: "hold-other", held_by: held_by(holds[1]!) }], total: 2, total_exact: true } }));
    const holding = () => Boolean(row(own)?.querySelector('[data-section-slot="holder"]'));
    const visible = domPublication(host!, holding);
    try {
      for (const [index, call] of exact.entries()) {
        const reply = await call;
        await act(async () => f.t.ok(reply.id, { thread_id: "lead", execution_id: holds[index], state: "running", foreground: true }));
      }
      // The Work page shows 5 rows until disclosed; the held message is among the rest.
      const showAll = host!.querySelector<HTMLButtonElement>('#panel-page-work button[data-section-slot="show-all"]')!;
      await act(() => showAll.click());
      await visible.promise;
    } finally { visible.dispose(); }
    expect(placementLabel(first)).toBe("Background");
  } finally { f.model.dispose(); f.data.stop(); }
});

it.each([true, false])("coalesces hold demand and retires a Run hold (model step: %s)", async modelStep => {
  const f = await open("en", false, modelStep);
  try {
    respondAsOwner(f.t, f.db, call => !["message.send", "history.pending_cohort"].includes(call.command));
    type Holder = "shell" | "run" | "none";
    const t = f.model.t.value;
    const holderMatches = (id: string, expected: Holder) => {
      const pending = row(id);
      if (!pending) return false;
      const holder = pending.querySelector('[data-section-slot="holder"]');
      const hasAction = [...pending.querySelectorAll("button")].some(button => button.getAttribute("aria-label") === t("panel.openExecution"));
      if (expected === "none") return !holder && !hasAction;
      const label = expected === "shell" ? foregroundCommand : modelStep ? runModel : t("core.run");
      const text = holder?.textContent ?? "";
      return text.includes(t("panel.heldBy")) && text.includes(label) && hasAction === (expected === "shell");
    };
    const expectHolders = (expected: Record<string, Holder>) => {
      for (const [id, held] of Object.entries(expected)) expect(holderMatches(id, held), id).toBe(true);
    };
    const publish = async (expected: Record<string, Holder>, trigger: () => void) => {
      const published = domPublication(host!, () => Object.entries(expected).every(([id, held]) => holderMatches(id, held)));
      try { await act(trigger); await published.promise; } finally { published.dispose(); }
    };
    const held = (message_id: string) => ({ message_id, held_by: { kind: "foreground_shell", execution_id: "exec-fg" } });
    const read = () => f.t.request("history.pending_cohort", call => (call.args as { thread_id: string }).thread_id === "lead");
    const send = async (text: string, messageId: string) => {
      const dispatch = f.t.request("message.send", call => (call.args as { text: string }).text === text);
      let sending!: Promise<boolean>;
      await act(() => { sending = f.model.send(f.model.binding.peek(), text); });
      const call = await dispatch;
      f.db.answered.add(call.id);
      await act(async () => {
        f.t.ok(call.id, { message_id: messageId, thread_id: "lead", delivery_status: "accepted" });
        expect(await sending).toBe(true);
      });
      f.db.work.lead!.push({ kind: "message", id: messageId, message_id: messageId, thread_id: "lead", state: "accepted", excerpt: text });
      const pendingRow = (): HTMLElement | null => row(messageId);
      const published = domPublication(host!, () => Boolean(pendingRow()));
      const showAll = () => host!.querySelector<HTMLButtonElement>('#panel-page-work button[data-section-slot="show-all"]');
      try {
        await act(() => f.t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
        if (!pendingRow()) {
          const navigation = domPublication(host!, () => Boolean(pendingRow() || showAll()));
          try { await navigation.promise; } finally { navigation.dispose(); }
          const disclosure = !pendingRow() && showAll();
          if (disclosure) await act(() => disclosure.click());
        }
        await published.promise;
      } finally { published.dispose(); }
      expect(pendingRow()?.textContent).toContain(text);
    };
    const first = read();
    await send("First queued update", "own-1");
    const initial = await first;
    await publish({ "own-1": "shell" }, () => f.t.ok(initial.id, { read_sequence: 1, pending: { items: [held("own-1")], total: 1, total_exact: true } }));
    expectHolders({ "own-1": "shell" });
    await act(() => f.t.push({ t: "pending_hold", thread_id: "lead", update: { coverage: "complete", read_sequence: 2, items: [held("own-1"), { message_id: "own-2", held_by: { kind: "run_completion" } }] } }));
    await send("Second queued update", "own-2");
    if (modelStep) expect(row("model-step").textContent).toContain(runModel);
    else expect(host!.querySelector('[data-panel-row-id="model-step"]')).toBeNull();
    expectHolders({ "own-1": "shell", "own-2": "run" });

    const reconcile = async (sequence: number, total: number, expected: Record<string, Holder>) => {
      const dispatched = read();
      await act(() => f.t.push({ t: "resync" }));
      const call = await dispatched;
      await publish(expected, () => f.t.ok(call.id, { read_sequence: sequence, pending: { items: [{ message_id: "own-2" }], total, total_exact: true } }));
    };
    await reconcile(3, 2, { "own-1": "shell", "own-2": "none" });
    expectHolders({ "own-1": "shell", "own-2": "none" });
    const started = read();
    const lose = () => f.t.push({ t: "pending_hold_lost", thread_ids: ["lead"] });
    await act(lose);
    const pending = await started;
    await send("Third queued update", "own-3");
    await act(lose);
    expectHolders({ "own-1": "shell", "own-2": "none", "own-3": "none" });
    expect(f.t.sent).not.toContainEqual({ t: "cancel", id: pending.id });

    await publish({ "own-1": "none", "own-2": "none", "own-3": "shell" }, () => f.t.push({ t: "pending_hold", thread_id: "lead", update: { coverage: "complete", read_sequence: 5, items: [held("own-3")] } }));
    await act(() => f.t.ok(pending.id, { read_sequence: 4, pending: { items: [held("own-1")], total: 1, total_exact: true } }));
    expectHolders({ "own-1": "none", "own-2": "none", "own-3": "shell" });

    const partialRead = read();
    await act(lose);
    const partial = await partialRead;
    await send("Fourth queued update", "own-4");
    await send("Fifth queued update", "own-5");
    const residual = read();
    await publish({ "own-1": "none", "own-2": "none", "own-3": "shell", "own-4": "shell", "own-5": "none" }, () => f.t.ok(partial.id, {
      read_sequence: 6, pending: { items: [held("own-4")], total: 3, total_exact: true },
    }));
    const followUp = await residual;
    await publish({ "own-1": "none", "own-2": "none", "own-3": "shell", "own-4": "shell", "own-5": "shell" }, () => f.t.ok(followUp.id, {
      read_sequence: 7, pending: { items: [held("own-3"), held("own-4"), held("own-5")], total: 3, total_exact: true },
    }));
  } finally { f.model.dispose(); f.data.stop(); }
});
