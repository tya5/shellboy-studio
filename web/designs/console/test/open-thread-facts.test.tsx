// @vitest-environment happy-dom
// #103: the open Thread's status line, recovery, Retry, header mark and menu come from that
// Thread's own facts (thread.get and its row in the row cache), not from the loaded list.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { settle, summary, type FakeOwnerDb } from "../../../data/test/harness";
import { translator } from "../../../ui-core/src/i18n";
import type { AppModel, DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

let host: HTMLElement | undefined;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
});

function draw(model: AppModel) {
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: model.lang.value, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, designs: DESIGNS, prefs, updatePrefs(change) { prefs.value = { ...prefs.value, ...change(prefs.value) }; }, submitToken: async () => true };
  host = document.createElement("div");
  document.body.append(host);
  act(() => render(<App context={context} />, host!));
  return host;
}

/** The list pages never contain `broken`, as for a Thread older than the loaded pages. */
function outsideList(db: FakeOwnerDb, extra: Record<string, unknown> = {}) {
  db.threads.broken = summary("broken", { ...db.threads.broken, ...extra });
  const base = db.answer.bind(db);
  db.answer = call => {
    const args = call.args as { thread_ids?: string[] };
    if (call.command !== "thread.list" || args.thread_ids !== undefined) return base(call);
    const answer = base(call);
    if (!answer.ok) return answer;
    const result = answer.result as { items: { thread_id: string }[] };
    return { ok: true, result: { ...result, items: result.items.filter(item => item.thread_id !== "broken") } };
  };
}

const footer = (el: HTMLElement) => el.querySelector<HTMLElement>(".conversation-status")!;
const statusWord = (el: HTMLElement) => footer(el).querySelector('[role="img"]')?.getAttribute("aria-label");
const statusText = (el: HTMLElement) => footer(el).querySelector("[data-status-description]")?.textContent ?? "";
/** The full recovery content is the first card of the right panel's Work tab, opened from the status row (#539). */
function recoveryDetail(el: HTMLElement, label: string) {
  act(() => footer(el).querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  return el.querySelector<HTMLElement>("#panel-page-work [data-embedded-view=diagnostic]")!;
}
const retryButtons = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>("button")].filter(button => button.textContent?.trim() === "Retry");
async function headerMenu(el: HTMLElement): Promise<string[]> {
  const trigger = el.querySelector<HTMLButtonElement>("[data-conversation-header] [aria-haspopup=menu]")!;
  await act(async () => { trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); await Promise.resolve(); });
  const items = [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].filter(item => !item.disabled && item.getAttribute("aria-disabled") !== "true").map(item => item.textContent?.trim() ?? "");
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  return items;
}

describe("Open Thread facts (#103)", () => {
  it("follows keyboard-sized visual viewport changes only in a narrow conversation", async () => {
    const { model } = await fixtureModel({ route: "conversation", threadId: "lead" });
    const viewport = Object.assign(new EventTarget(), { height: 790, offsetTop: 0, scale: 1 });
    let frameWidth = 390;
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => frameWidth);
    const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    try {
      const el = draw(model);
      const frame = el.querySelector<HTMLElement>(".app")!;
      // The overlay host follows the same area, so a phone sheet stays above the keyboard (#589).
      const overlay = [...el.querySelectorAll<HTMLElement>("[data-overlay-root]")].at(-1)!;
      const height = () => frame.style.getPropertyValue("--visible-viewport-height");
      expect(el.querySelector(".dock textarea")).not.toBeNull();
      expect(height()).toBe("790px");
      viewport.height = 380;
      viewport.dispatchEvent(new Event("resize"));
      expect(height()).toBe("380px");
      viewport.offsetTop = 24;
      viewport.dispatchEvent(new Event("scroll"));
      expect(height()).toBe("404px");
      expect(overlay.style.getPropertyValue("--visible-viewport-height")).toBe("404px");
      viewport.scale = 2;
      viewport.dispatchEvent(new Event("resize"));
      expect(height()).toBe("");
      viewport.scale = 1;
      frameWidth = 1100;
      window.dispatchEvent(new Event("resize"));
      expect(height()).toBe("");
      frameWidth = 390;
      window.dispatchEvent(new Event("resize"));
      expect(height()).toBe("404px");
      act(() => render(null, el));
      viewport.dispatchEvent(new Event("resize"));
      expect(height()).toBe("");
    } finally {
      if (host) act(() => render(null, host!));
      if (original) Object.defineProperty(window, "visualViewport", original);
      else Reflect.deleteProperty(window, "visualViewport");
      width.mockRestore();
      model.dispose(); model.data.stop();
    }
  });

  it("announces the state once, without announcing clock ticks", async () => {
    const startedAt = "2026-11-07T10:19:00Z";
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
      db.threads.lead = summary("lead", { ...db.threads.lead, activity: "tools" });
      db.work.lead = [{kind:"turn",id:"turn-1",thread_id:"lead",run_id:"run-1",state:"running"}, { kind: "shell", id: "inspect", thread_id: "lead", run_id: "run-1", execution_id: "inspect", state: "running", started_at: startedAt }];
    } });
    const announcements: MutationRecord[] = [];
    const observer = new MutationObserver(records => { announcements.push(...records); });
    try {
      const el = draw(model);
      const region = el.querySelector<HTMLElement>('[data-conversation-announcement]')!;
      expect(region.textContent).toBeTruthy();
      expect(region.getAttribute("role")).toBe("status");
      expect(region.getAttribute("aria-live")).toBe("polite");
      expect(region.getAttribute("aria-atomic")).toBe("true");
      act(() => { model.now.value = Date.parse(startedAt) + 5000; });
      const previous = footer(el).textContent;
      observer.observe(region, { childList: true, characterData: true, subtree: true });
      act(() => { model.now.value += 1000; });
      act(() => { model.now.value += 1000; });
      expect(footer(el).textContent).not.toBe(previous);
      expect([...announcements, ...observer.takeRecords()]).toHaveLength(0);
      db.threads.lead = summary("lead", { ...db.threads.lead, activity: "completed" });
      await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
      expect(region.textContent).toBe("No activity");
      expect(el.querySelector("[data-conversation-announcement]")).toBe(region);
      expect([...announcements, ...observer.takeRecords()]).toHaveLength(1);
    } finally { observer.disconnect(); model.dispose(); model.data.stop(); }
  });

  it("shows the recovery reason, one Retry, the header mark and the full menu for a Thread opened by link outside the list", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken", configure: db => outsideList(db) });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      expect(model.data.listThreadIds.value).not.toContain("broken");
      expect(statusWord(el)).toBe("Recovery wait");
      expect(statusText(el)).toBe("provider: connection interrupted");
      expect(retryButtons(el)).toHaveLength(1);
      expect(footer(el).contains(retryButtons(el)[0]!)).toBe(true);
      expect(el.querySelector(".dock .notice")).toBeNull();
      // The charge warning stays reachable in the Work tab's first card, not above the composer.
      const detail = recoveryDetail(el, model.t.value("status.recovery"));
      expect(detail.querySelector("[data-owner-diagnostic]")?.textContent).toContain("provider: connection interrupted");
      // A plain Section card: the diagnostic, then the re-billing note and the next action as their own paragraphs.
      expect(detail.closest("section")?.getAttribute("aria-label")).toBe(model.t.value("status.recovery"));
      expect([...detail.querySelectorAll(":scope > div > p:not([data-owner-diagnostic])")].map(p => p.textContent)).toEqual([model.t.value("recovery.body"), model.t.value("recovery.continue")]);
      expect(detail.textContent).toContain(model.t.value("recovery.continue"));
      expect(retryButtons(el)[0]!.hasAttribute("title")).toBe(false);
      expect(el.querySelector("[data-conversation-header] [data-status]")?.getAttribute("data-status")).toBe("error");
      const entries = await headerMenu(el);
      expect(entries).toEqual(expect.arrayContaining(["Thread settings", "Archive", "Retry", "Stop", "Review deletion"]));
      await act(async () => { retryButtons(el)[0]!.click(); await settle(t, db); });
      expect(t.calls("run.retry").map(call => call.args)).toEqual([expect.objectContaining({ run_id: "run-2" })]);
    } finally { model.dispose(); }
  });

  it.each([
    ["program", { os_error: { code: 2 } }],
    ["program", { exited: { code: 1 } }],
    ["program", { agent_error: { code: -32603 } }],
    ["program", { agent_error: { code: 2 ** 53 } }],
    ["future_step", { os_error: { code: 2 } }],
  ] as const)("shows the saved startup failure in the existing recovery places (%s: %j)", async (step, cause) => {
    const unsafeCode = "agent_error" in cause && !Number.isSafeInteger(cause.agent_error.code);
    const coreMessage = unsafeCode ? "Agent error 9007199254740993" : "The agent program could not be started (OS error 2).";
    const f = await fixtureModel({ route: "conversation", threadId: "broken", lang: "ja", ownerResponds: call => call.command !== "run.retry", configure(db) {
      const savedReason = JSON.stringify({ message: coreMessage,
        details: { agent_failure_reason: { start_failed: { step, cause } } },
      });
      db.details.broken!.recovery_reason = unsafeCode
        ? savedReason.replace('"code":9007199254740992', '"code":9007199254740993') : savedReason;
    } });
    const el = draw(f.model);
    const tr = f.model.t.value;
    const causeText = "exited" in cause ? tr("recovery.startExitCode", { code: cause.exited.code })
      : "agent_error" in cause ? tr("recovery.startCause.agent_error", { code: cause.agent_error.code })
      : tr("recovery.startCause.os_error") + tr("recovery.startCode", { code: cause.os_error.code });
    const matches = (text: string) => step === "program" && !unsafeCode
      ? text.includes(tr("recovery.startStep.program")) && text.includes(causeText) && !text.includes(coreMessage)
      : text.includes(coreMessage);
    const shown = domPublication(el, () => matches(statusText(el)));
    try {
      await shown.promise;
      const retry = Array.from(footer(el).querySelectorAll<HTMLButtonElement>("button"))
        .find(button => button.textContent?.trim() === tr("action.retry"))!;
      expect(retry.getAttribute("aria-disabled")).toBeNull();
      expect(matches(recoveryDetail(el, tr("status.recovery")).querySelector("[data-owner-diagnostic]")?.textContent ?? "")).toBe(true);
      if (step === "program" && "os_error" in cause) {
        const request = f.t.request("run.retry", call => (call.args as { run_id?: string }).run_id === "run-2");
        act(() => retry.click());
        const call = await request;
        const refused = domPublication(el, () => el.querySelector('[data-band-notice="error"] [role="alert"]')?.textContent
          === tr("refusal.joinSentences", { left: tr("refusal.action.run.retry"), right: tr("recovery.retryNotReady") }));
        try {
          act(() => f.t.ownerError(call.id, "invalid_state"));
          await refused.promise;
        } finally { refused.dispose(); }
      }
    } finally { shown.dispose(); f.model.dispose(); f.data.stop(); }
  });

  // A Turn saved before Core 135 keeps the plain `selection_refused`; a newer one has the object without `accepted`.
  it.each([
    ["not_signed_in", "not_signed_in"], ["selection_refused", "selection_refused"],
    [{ selection_refused: { field: "model" } }, "selection_refused"], ["agent_exited", "agent_exited"],
    ["refused", "refused"], ["future_reason", undefined], [undefined, undefined],
  ] as const)("shows the accepted agent Turn failure in the current language (%j)", async (reason, key) => {
    const generic = "Agent reported an unsuccessful Turn";
    for (const lang of ["en", "ja"] as const) {
      const known = key !== undefined;
      const expected = known ? translator(lang)(`recovery.agentFailure.${key}`) : generic;
      const { model } = await fixtureModel({ route: "conversation", threadId: "broken", lang, configure(db) {
        db.details.broken!.recovery_reason = JSON.stringify({
          message: generic, details: { agent_failure_reason: reason, stderr: "untrusted agent output" },
        });
      } });
      const el = draw(model);
      try {
        expect(statusText(el)).toBe(expected);
        const detail = recoveryDetail(el, translator(lang)("status.recovery"));
        expect(detail.textContent).toContain(expected);
        if (known) expect(detail.textContent).not.toContain(generic);
        // An absent fact takes no row: the agent case carries only its reason (#549).
        expect([...detail.querySelectorAll('[data-owner-diagnostic] dl.section-value-row[data-row-family=property]')]
          .map(row => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent]))
          .toEqual([[translator(lang)("diagnostic.field.reason"), expected]]);
        expect(el.textContent).not.toContain("untrusted agent output");
      } finally { render(null, el); el.remove(); model.dispose(); model.data.stop(); }
    }
  });

  it.each([
    ["input_unsupported", "The agent cannot accept this Turn's input."],
    [{ agent_stopped: { stop_reason: "max_tokens" } }, "The agent stopped at its output token limit."],
    [{ agent_stopped: { stop_reason: "max_turn_requests" } }, "The agent stopped at its limit of requests for one Turn."],
    [{ agent_error: { code: -32603 } }, "The agent returned an error (code -32603)."],
  ] as const)("keeps Core's message and Retry for a typed agent failure without its own text (%j)", async (reason, message) => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken", configure(db) {
      db.details.broken!.recovery_reason = JSON.stringify({ code: "invalid_input", message, details: { agent_failure_reason: reason } });
    } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      expect(statusText(el)).toBe(message);
      expect(retryButtons(el).map(button => button.getAttribute("aria-disabled"))).toEqual([null]);
      await act(async () => { retryButtons(el)[0]!.click(); await settle(t, db); });
      expect(t.calls("run.retry").map(call => call.args)).toEqual([expect.objectContaining({ run_id: "run-2" })]);
    } finally { model.dispose(); model.data.stop(); }
  });

  it.each([
    [{ agent_stopped: { stop_reason: "refusal" } }, "The agent refused to continue the Turn."],
    ["refused", "The agent refused the request."],
  ] as const)("shows the agent's refusal and never offers Retry for it (%j, #566)", async (reason, coreMessage) => {
    for (const lang of ["en", "ja"] as const) {
      const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken", lang, configure(db) {
        db.details.broken!.recovery_reason = JSON.stringify({ code: "invalid_input", message: coreMessage,
          details: { agent_failure_reason: reason } });
      } });
      try {
        const el = draw(model);
        await act(async () => { await settle(t, db); });
        const tr = translator(lang);
        expect(statusText(el)).toBe(tr("recovery.agentFailure.refused"));
        const retry = [...el.querySelectorAll<HTMLButtonElement>("button")].filter(button => button.textContent?.trim() === tr("action.retry"));
        expect(retry.map(button => button.getAttribute("aria-disabled"))).toEqual(["true"]);
        expect(document.getElementById(retry[0]!.getAttribute("aria-describedby")!)?.textContent).toBe(tr("recovery.continue"));
        await act(async () => { retry[0]!.click(); await settle(t, db); });
        // The header menu keeps Retry only as an inert item with its reason.
        expect(await headerMenu(el)).not.toContain(tr("action.retry"));
        expect(t.calls("run.retry")).toHaveLength(0);
        const detail = recoveryDetail(el, tr("status.recovery"));
        expect(detail.textContent).toContain(tr("recovery.agentFailure.refused"));
        expect(detail.textContent).not.toContain(coreMessage);
        // No charge note for a Retry that is not offered, and the next action once.
        expect([...detail.querySelectorAll(":scope > div > p:not([data-owner-diagnostic])")].map(p => p.textContent)).toEqual([tr("recovery.continue")]);
      } finally { render(null, host!); host?.remove(); host = undefined; model.dispose(); model.data.stop(); }
    }
  });

  it("puts the saved reason, Stop and model change above the composer when Retry is unavailable", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken", configure(db) {
      db.details.broken!.recovery_reason = JSON.stringify({ code: "unsupported_item", message: "No request sent" });
      db.threads.broken = summary("broken", { ...db.threads.broken, activity: "stopping" });
      db.work.broken = []; // The accepted Thread activity must win even without a stopping Work row.
    } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      expect(el.querySelector(".dock .notice")).toBeNull();
      expect(statusText(el)).toBe("No request sent");
      // Retry stays in place, blocked, with its reason in the shared Tooltip as its description.
      expect(retryButtons(el).map(button => button.getAttribute("aria-disabled"))).toEqual(["true"]);
      const reason = document.getElementById(retryButtons(el)[0]!.getAttribute("aria-describedby")!);
      expect(reason?.textContent).toBe(model.t.value("recovery.retryStopping"));
      // The reason is the shared Tooltip's description, never a caption in the row (Studio #631).
      expect(reason?.getAttribute("role")).toBe("tooltip");expect(reason?.classList.contains("tooltip-bubble")).toBe(true);
      expect(footer(el).querySelector(".btn-with-reason, .caption")).toBeNull();
      const detail = recoveryDetail(el, model.t.value("status.recovery"));
      expect(detail.textContent).toContain("No request sent");
      expect(detail.textContent).toContain(model.t.value("recovery.retryStopping"));
      expect(detail.textContent).toContain(model.t.value("recovery.continue"));
      await act(async () => { retryButtons(el)[0]!.click(); await settle(t, db); });
      expect(t.calls("run.retry")).toHaveLength(0);
      const action = (label: string) => [...footer(el).querySelectorAll("button")].find(button => button.textContent?.trim() === label)!;
      await act(async () => { action(model.t.value("recovery.changeModel")).click(); await settle(t, db); });
      const picker = [...el.querySelectorAll('[role="dialog"]')].find(dialog => dialog.getAttribute("aria-label") === model.t.value("model.change"));
      expect(picker?.textContent).toContain(model.t.value("threadSettings.link"));
      act(() => { picker!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(el.contains(picker!)).toBe(false);
      await act(async () => { action(model.t.value("action.stop")).click(); await settle(t, db); });
      expect(t.calls("run.stop")).toHaveLength(0);
      const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
        .find(button => button.textContent?.trim() === model.t.value("action.stopEverything"))!;
      await act(async () => { confirm.click(); await settle(t, db); });
      expect(t.calls("run.stop").map(call => call.args)).toEqual([{ run_id: "run-2" }]);
    } finally { model.dispose(); model.data.stop(); }
  });

  it("keeps Retry and Stop as buttons and puts only Change model into the recovery row's overflow; its item opens the model picker (#631)", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken" });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      const tr = model.t.value;
      // Each action keeps its button; style.css hides the ones the overflow holds at phone width.
      expect([...footer(el).querySelectorAll(".conversation-line-action")].map(node => [node.textContent?.trim(), node.hasAttribute("data-row-overflowed")]))
        .toEqual([[tr("action.retry"), false], [tr("action.stop"), false], [tr("recovery.changeModel"), true]]);
      const trigger = footer(el).querySelector<HTMLButtonElement>(`button[aria-label="${tr("nav.more")}"]`)!;
      act(() => trigger.click());
      const items = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
      expect(items.map(item => item.textContent)).toEqual([tr("recovery.changeModel")]);
      await act(async () => { items[0]!.click(); await settle(t, db); });
      const picker = [...el.querySelectorAll('[role="dialog"]')].find(dialog => dialog.getAttribute("aria-label") === tr("model.change"));
      expect(picker).toBeDefined();
    } finally { model.dispose(); model.data.stop(); }
  });

  it("does not reopen an old recovery Stop confirmation when the same Run returns", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken" });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      const stop = () => [...footer(el).querySelectorAll<HTMLButtonElement>("button")]
        .find(button => button.textContent?.trim() === model.t.value("action.stop"));
      const confirmation = () => document.querySelector('[role="alertdialog"]');
      act(() => stop()!.click());
      expect(confirmation()).not.toBeNull();
      const reason = db.threads.broken!;
      db.threads.broken = summary("broken", { ...reason, state: "running", activity: "tools" });
      await act(async () => { t.push({ t: "changed", thread_ids: ["broken"], list: false, config_changed: false }); await settle(t, db); });
      expect(confirmation()).toBeNull();
      db.threads.broken = reason;
      await act(async () => { t.push({ t: "changed", thread_ids: ["broken"], list: false, config_changed: false }); await settle(t, db); });
      expect(stop()?.disabled).toBe(false);
      expect(confirmation()).toBeNull();
      expect(t.calls("run.stop")).toHaveLength(0);
      act(() => stop()!.click());
      expect(confirmation()).not.toBeNull();
    } finally { model.dispose(); model.data.stop(); }
  });

  it("retires recovery Stop when the owner changes but the Run ID stays the same", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken" });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      const stop = () => [...footer(el).querySelectorAll<HTMLButtonElement>("button")]
        .find(button => button.textContent?.trim() === model.t.value("action.stop"));
      const confirmation = () => document.querySelector('[role="alertdialog"]');
      act(() => stop()!.click());
      expect(confirmation()).not.toBeNull();
      await act(async () => {
        t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } });
        await settle(t, db);
      });
      expect(stop()?.disabled).toBe(false);
      expect(confirmation()).toBeNull();
      expect(t.calls("run.stop")).toHaveLength(0);
      act(() => stop()!.click());
      expect(confirmation()).not.toBeNull();
    } finally { model.dispose(); model.data.stop(); }
  });

  it("sends one explicit recovery instruction from the mounted composer", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken" });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      expect(t.calls("message.send")).toHaveLength(0);
      const input = el.querySelector<HTMLTextAreaElement>(".dock textarea")!;
      act(() => { input.value = "Use a different approach"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      const send = el.querySelector<HTMLButtonElement>(".dock .composer-root .btn-primary")!;
      await act(async () => { send.click(); await settle(t, db); });
      expect(t.calls("message.send").map(call => call.args)).toEqual([
        { thread_id: "broken", text: "Use a different approach", deliver: "next", resume_recovery: true },
      ]);
      expect(t.calls("run.retry")).toHaveLength(0);
    } finally { model.dispose(); model.data.stop(); }
  });

  it("keeps recovery and Retry above the composer when the Thread has a pending question", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken", configure: db => outsideList(db, { awaiting_named_count: 1 }) });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      expect(el.querySelector('[data-conversation-header] [data-status="error"]')).not.toBeNull();
      expect(statusText(el)).toBe("provider: connection interrupted");
      expect(retryButtons(el)).toHaveLength(1);
      expect(footer(el).contains(retryButtons(el)[0]!)).toBe(true);
    } finally { model.dispose(); }
  });

  it("offers no Retry without a Run, even in recovery", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken", configure: db => { outsideList(db); delete db.details.broken!.run_id; } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      expect(statusText(el)).toBe("provider: connection interrupted");
      expect(retryButtons(el).map(button => button.getAttribute("aria-disabled"))).toEqual(["true"]);
      const detail = recoveryDetail(el, model.t.value("status.recovery"));
      expect(detail.querySelector("[data-owner-diagnostic]")?.textContent).toContain("provider: connection interrupted");
      expect(detail.textContent).toContain(model.t.value("action.retryNoRun"));
      expect(detail.textContent).not.toContain(model.t.value("recovery.body"));
    } finally { model.dispose(); }
  });

  it("re-reads the open Thread's row after an owner switch empties the row cache", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "broken", configure: db => outsideList(db) });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      await act(async () => {
        t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } });
        await settle(t, db);
      });
      expect(model.data.threadRows.value.has("broken")).toBe(true);
      expect(statusWord(el)).toBe("Recovery wait");
      expect(el.querySelector("[data-conversation-header] [data-status]")?.getAttribute("data-status")).toBe("error");
    } finally { model.dispose(); }
  });
});

async function rowMenu(el: HTMLElement, id: string): Promise<HTMLButtonElement[]> {
  const row = el.querySelector<HTMLAnchorElement>(`.side-list a[href="#/conversation/${id}"]`)!.closest<HTMLElement>("[data-thread-row]")!;
  await act(async () => { row.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); await Promise.resolve(); });
  return [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
}
const labels = (items: HTMLButtonElement[]) => items.map(item => item.textContent?.trim() ?? "");

describe("Row menu Stop and Retry (#107)", () => {
  it("offers Stop for a waiting Thread and for a running Thread with a pending question", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox", configure: db => { db.threads.lead = summary("lead", { ...db.threads.lead, awaiting_named_count: 1 }); db.threads.done = summary("done", { ...db.threads.done, parent_thread_id: undefined }); } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      const lead = el.querySelector('.side-list a[href="#/conversation/lead"]');
      expect(lead?.querySelector('[data-status="running"]')).not.toBeNull();
      for (const id of ["hold", "lead"]) {
        expect(labels(await rowMenu(el, id))).toContain("Stop");
        act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      }
      expect(labels(await rowMenu(el, "done"))).not.toContain("Stop");
    } finally { model.dispose(); }
  });

  it("names the reason when Retry finds no Run", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox", configure: db => { delete db.details.broken!.run_id; } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      const retry = (await rowMenu(el, "broken")).find(item => item.textContent?.trim() === "Retry")!;
      await act(async () => { retry.click(); await settle(t, db); });
      expect(el.textContent).toContain("Retry is not possible: this thread has no Run now.");
      expect(t.calls("run.retry")).toHaveLength(0);
    } finally { model.dispose(); }
  });
});

describe("Open Thread's own hint (#103, defect seen on main in #111)", () => {
  it("moves the sidebar, header and status line from idle to running on a Thread-only hint (list: false)", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", configure: db => { db.threads.lead = summary("lead", { ...db.threads.lead, state: "idle", activity: "idle" }); } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      const sidebar = () => el.querySelector('.side-list a[href="#/conversation/lead"]')?.closest("[data-thread-row]")?.querySelector("[data-status]")?.getAttribute("data-status");
      const header = () => el.querySelector("[data-conversation-header] [data-status]")?.getAttribute("data-status");
      expect([sidebar(), header()]).toEqual(["idle", "idle"]);
      expect(footer(el).querySelector(".character-status")?.getAttribute("data-character")).toBe("neutral");
      const rowReads = t.calls("thread.list").length;
      db.threads.lead = summary("lead", { ...db.threads.lead, state: "running", activity: "tools" });
      await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
      expect(t.calls("thread.list").slice(rowReads).map(call => call.args)).toContainEqual({ thread_ids: ["lead"] });
      expect([sidebar(), header()]).toEqual(["running", "running"]);
      expect(footer(el).querySelector(".character-status")?.getAttribute("data-character")).toBe("thinking");
      expect(footer(el).querySelector(".character-status")?.hasAttribute("data-running")).toBe(true);
    } finally { model.dispose(); }
  });
});

for (const lang of ['en', 'ja'] as const) {
  it.each(['failed', 'bridge_refusal', 'held', 'recovery_wait'] as const)(`keeps %s diagnostics stable in ${lang}`, async state => {
    const thread = state === 'recovery_wait' ? 'broken' : 'lead';
    const { model, t, db } = await fixtureModel({ lang, route: 'conversation', threadId: thread, configure(db) {
      if (state === 'held') {
        db.threads[thread] = summary(thread);
        db.messages['fixture-held'] = { message_id: 'fixture-held', thread_id: thread, delivery_status: 'held' };
      }
    } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      let requestId: string | undefined;
      if (state !== 'recovery_wait') {
        await act(async () => {
          const send = model.send(model.binding.peek(), 'Synthetic input');
          const call = t.calls('message.send').at(-1)!;
          db.answered.add(call.id);
          // The page makes the operation ID in the owner's epoch before the first dispatch (#618).
          requestId = call.operation_id;
          expect(requestId).toMatch(/^epoch-1:/);
          expect(requestId).not.toBe('owner-receipt');
          if (state === 'bridge_refusal') t.push({ t: 'result', id: call.id, error: { code: 'busy', message: 'Bridge refused admission' } });
          else if (state === 'held') t.push({ t: 'result', id: call.id, response: { protocol_version: 5, operation_id: 'owner-receipt', ok: true,
            result: { thread_id: thread, message_id: 'fixture-held', assignment: 'pending', delivery_status: 'held' } } });
          else t.push({ t: 'result', id: call.id, response: { protocol_version: 5, operation_id: 'owner-receipt', ok: false,
            error: { code: 'io_failed', message: 'Saved evidence', hint: 'Choose an action' } } });
          await send;
          await settle(t, db);
        });
      }
      // Refusal evidence lives in the Message Notice; its technical details stay in the shared Tooltip.
      const diagnostic = () => state === 'failed' || state === 'bridge_refusal'
        ? el.querySelector('[data-send-state="refused"] .notice-text')
        : el.querySelector('[data-owner-diagnostic]');
      const initial = diagnostic();
      const text = initial?.textContent;
      if (state === 'bridge_refusal') {
        expect(text).toContain('Bridge refused admission');
      } else {
        if (state === 'recovery_wait') {
          // The Work tab recovery card: one Property row per present fact, colon-free labels (#549).
          const rows = [...initial!.querySelectorAll('dl.section-value-row[data-row-family=property]')]
            .map(row => [row.querySelector('dt')?.textContent, row.querySelector('dd')?.textContent]);
          expect(rows).toEqual([
            [lang === 'ja' ? 'コード' : 'Code', 'io_failed'],
            [lang === 'ja' ? '理由' : 'Reason', 'provider: connection interrupted'],
            [lang === 'ja' ? '次の操作' : 'Next action', 'Choose an action'],
          ]);
          expect(initial!.querySelector('dd code')?.textContent).toBe('io_failed');
        } else expect(text).toContain(lang === 'ja' ? 'コード:' : 'Code:');
        expect(text).toContain(state === 'held' ? 'held' : 'io_failed');
        if (state === 'held') {
          expect(text).toContain(lang === 'ja' ? '受理時は保留中でした。' : 'Held at acceptance.');
          expect(text).not.toContain(lang === 'ja' ? '次の操作:' : 'Next action:');
        } else {
          expect(text).toContain(state === 'failed' ? 'Saved evidence' : 'provider: connection interrupted');
          if (state !== 'recovery_wait') expect(text).toContain(`${lang === 'ja' ? '次の操作:' : 'Next action:'} Choose an action`);
        }
      }
      const receiptLabel = lang === 'ja' ? '操作ID:' : 'Operation ID:';
      if (state === 'failed' || state === 'held') expect(text).toContain(`${receiptLabel} owner-receipt`);
      else expect(text).not.toContain(receiptLabel);
      if (requestId) expect(text).not.toContain(requestId);
      await act(async () => { t.push({ t: 'changed', thread_ids: [thread], list: false, config_changed: false }); await settle(t, db); });
      expect(diagnostic()).toBe(initial);
      expect(diagnostic()?.textContent).toBe(text);
      expect(t.calls('run.retry')).toHaveLength(0);
      expect(t.calls('message.send')).toHaveLength(state === 'recovery_wait' ? 0 : 1);
    } finally { model.dispose(); model.data.stop(); }
  });
}
