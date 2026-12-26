// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { CallReply, RescueRequest, RescueState } from "../../../data/src";
import { translator } from "../../../ui-core/src/i18n";
import { RescueChat, type RescueChatView } from "../screens/RescueChat";
import { AppRescue, AppRescueConversation, AppRescuePlacement, RescueHeldRow } from "../screens/app-rescue";
import { fixtureDb, fixtureModel } from "../../../ui-core/test/fixture";
import { FakeTransport, settle } from "../../../data/test/harness";
import { ownSendRow } from "../../../ui-core/src/own-send-presentation";
import { OWN_SEND_STATES, OWN_SEND_THREAD, heldRowOwnSend, shownOwnSend } from "./fixtures/own-send";
import { transitionRescueChat as step, type RescueChatState, type RescueIntent } from "../screens/rescue-chat-state";
import { SchedulerContext } from "../system/scheduler-context";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const t = translator("en");
const idle: RescueState = { starting: false, closing: false, session: null, thread: null, problem: null, totals: null, seed_problem: null };
const active = { ...idle, session: "session-one", thread: "thread-one" };
const refusing: CallReply = { ok: false, error: { kind: "bridge", code: "busy", diagnosticText: "Rescue action refused" } };
const intent = (state: RescueChatState, rescue: RescueState, intent: RescueIntent) => step(state, { type: "intent", rescue, intent });
const button = (root: ParentNode, name: string) => [...root.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name);
let host: HTMLElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });
function draw(state: RescueState, options: Partial<RescueChatView> = {}, onIntent = vi.fn()) {
  host ??= document.body.appendChild(document.createElement("div"));
  act(() => render(<RescueChat view={{ t, state, mainReady: false, local: {}, ...options }} onIntent={onIntent}>
    {state.thread && <textarea aria-label="Rescue conversation" />}
  </RescueChat>, host!));
  return host;
}

it("dispatches Open and exact-session Close once, preserves the conversation through Ready, and restores the normal shell on export", () => {
  const send = vi.fn((_command: RescueRequest) => new Promise<CallReply>(() => {}));
  const scope = {};
  let current: RescueState = idle;
  host = document.body.appendChild(document.createElement("div"));
  const root = host;
  const show = (state: RescueState, mainReady: boolean) => {
    current = state;
    act(() => render(<AppRescuePlacement startupVisible={!mainReady} state={state}
      startup={<header>Startup</header>} normal={<main>Normal shell</main>}
      rescue={<AppRescue t={t} state={state} mainReady={mainReady} scope={scope} readRescue={() => current} send={send}>
        {state.thread && <textarea aria-label="Rescue conversation" />}
      </AppRescue>} />, root));
  };
  show(idle, false);
  const toggle = root.querySelector<HTMLElement>(".help-chat summary")!;
  act(() => { toggle.click(); toggle.click(); });
  expect(send.mock.calls).toEqual([[{ action: "open" }]]);
  show({ ...idle, starting: true }, false);
  expect(root.textContent).toContain(t("rescue.starting"));
  show(active, false);
  const draft = root.querySelector("textarea")!;
  draft.value = "Unsent question";
  show(active, true);
  expect(root.querySelector("textarea")).toBe(draft);
  expect(draft.value).toBe("Unsent question");
  expect(root.textContent).toContain(t("rescue.mainReady"));
  expect(root.querySelector("main")).toBeNull();
  const close = button(root, t("rescue.end"))!;
  act(() => { close.click(); close.click(); });
  expect(send.mock.calls).toEqual([[{ action: "open" }], [{ action: "close", session: active.session }]]);
  show({ ...active, closing: true }, true);
  expect(root.querySelector("textarea")).toBeNull();
  expect(root.querySelector("main")?.textContent).toBe("Normal shell");
  expect(root.textContent).toContain(t("rescue.exporting"));
});

it("returns to the normal shell on export, then shows and dismisses the export problem", () => {
  const onIntent = vi.fn();
  const closing = { ...active, closing: true };
  const root = draw(closing, { mainReady: true }, onIntent);
  expect(root.querySelector(".help-chat")).toBeNull();
  expect(root.textContent).toContain(t("rescue.exporting"));
  const problem = { ...idle, problem: "Cannot write Thread export" };
  draw(problem, { mainReady: true }, onIntent);
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(problem.problem);
  act(() => button(root, t("rescue.dismiss"))?.click());
  expect(onIntent.mock.calls).toEqual([["dismiss"]]);
  const dismissed = intent({}, problem, "dismiss");
  draw(problem, { mainReady: true, local: dismissed });
  expect(root.querySelector('[role="alert"]')).toBeNull();
  const cleared = step(dismissed, { type: "frame", rescue: idle });
  draw(problem, { mainReady: true, local: cleared });
  expect(root.querySelector('[role="alert"]')?.textContent).toContain(problem.problem);
});

it.each(["refused", "unconfirmed"] as const)("renders the %s startup seed reason without hiding the conversation", kind => {
  const reason = "Synthetic seed result";
  const root = draw({ ...active, seed_problem: { kind, reason } });
  expect([...root.querySelectorAll('[role="status"]')].some(status => status.textContent?.includes(reason))).toBe(true);
  expect(root.querySelector("textarea")?.disabled).toBe(false);
});

it("shows the current refusal and blocks an action while its request is pending", () => {
  expect(intent({}, idle, "close").pending).toBeUndefined();
  const open = intent({}, idle, "open");
  const refused = step(open, { type: "result", rescue: idle, request: open.pending!, reply: refusing });
  expect(refused.pending).toBeUndefined();
  expect(draw(idle, { local: refused }).querySelector('[role="alert"]')?.textContent).not.toContain(refusing.error.diagnosticText);
  const close = intent({}, active, "close");
  const onIntent = vi.fn();
  const root = draw(active, { local: close }, onIntent);
  const control = button(root, t("rescue.end"))!;
  expect(control.getAttribute("aria-disabled")).toBe("true");
  act(() => control.click());
  expect(onIntent).not.toHaveBeenCalled();
});

it("does not attach late refusals to a newer request or an advanced launcher state", () => {
  const close = intent({}, active, "close");
  const replacement = { ...active, session: "session-two" };
  const observed = step(close, { type: "frame", rescue: replacement });
  const newClose = intent(observed, replacement, "close");
  const late = step(newClose, { type: "result", rescue: replacement, request: close.pending!, reply: refusing });
  expect(late.pending?.command).toEqual({ action: "close", session: replacement.session });
  expect(late.feedback).toBeUndefined();
  expect(step(close, { type: "result", rescue: { ...active, closing: true }, request: close.pending!, reply: refusing }).feedback).toBeUndefined();
  const open = intent({}, idle, "open");
  expect(step(open, { type: "result", rescue: active, request: open.pending!, reply: refusing }).feedback).toBeUndefined();
});

it("shows the Rescue conversation in the main app's language and follows a change of it", async () => {
  const main = await fixtureModel({ lang: "ja" });
  const transport = new FakeTransport();
  host = document.body.appendChild(document.createElement("div"));
  const root = host;
  act(() => render(<AppRescueConversation main={main.model} session="rescue" thread="lead" transport={transport} />, root));
  await act(async () => {
    transport.open();
    transport.push({ t: "hello", enrolled_owner: null, bridge_version: "0.9.1", owner: { state: "connected", info: { protocol_version: 85, instance_id: "i1", operation_epoch: "i1.0", capabilities: ["history.window"] } } });
    await settle(transport, fixtureDb());
  });
  const ja = translator("ja"), en = translator("en");
  const placeholder = () => root.querySelector("textarea")?.getAttribute("placeholder");
  expect(placeholder()).toBe(ja("composer.placeholder"));
  expect(root.querySelector(`button[aria-label="${ja("composer.send")}"]`)).not.toBeNull();
  expect(ja("composer.placeholder")).not.toBe(en("composer.placeholder"));
  await act(async () => { main.model.lang.value = "en"; });
  expect(placeholder()).toBe(en("composer.placeholder"));
  render(null, root);
  main.model.dispose(); main.data.stop();
});

it("keeps one always-present held row in Rescue that changes in place, with no notice and no explanatory sentence (#553)", async () => {
  const main = await fixtureModel({ lang: "en", route: "conversation", threadId: "lead" });
  host = document.body.appendChild(document.createElement("div"));
  const root = host;
  const model = main.model;
  act(() => render(<RescueHeldRow model={model} />, root));
  const row = root.querySelector<HTMLElement>('[data-conversation-row="held"]')!;
  const lead = row.querySelector<HTMLElement>('[data-row-lane="lead"]')!;
  expect(row.querySelectorAll('[data-row-lane="lead"]')).toHaveLength(1);
  expect(row.firstElementChild).toBe(lead);
  expect(lead.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(t("rescue.pendingNone"));
  expect(row.querySelector("[data-state-word]")?.textContent).toBe(t("rescue.pendingNone"));
  expect(row.querySelector("button")).toBeNull();
  act(() => { model.ownSends.value = [{ thread: "lead", instance: "i1", operationId: "epoch-1:op", place: "tail", text: "My question", kind: "files", state: "unconfirmed" }]; });
  expect(root.querySelector('[data-conversation-row="held"]')).toBe(row);
  expect(row.firstElementChild).toBe(lead);
  expect(lead.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(t("composer.pending.unconfirmed"));
  expect(row.textContent).toContain("My question");
  expect(row.querySelectorAll("button").length).toBeGreaterThanOrEqual(2);
  expect(button(row, t("composer.discard"))).toBeDefined();
  expect(row.querySelector(".conversation-line-open")).toBeNull();
  expect(root.querySelector(".notice")).toBeNull();
  act(() => { model.ownSends.value = []; });
  expect(root.querySelector('[data-conversation-row="held"]')).toBe(row);
  expect(row.querySelector("[data-state-word]")?.textContent).toBe(t("rescue.pendingNone"));
  expect(translator("ja")("rescue.pendingNone")).toBe("送信待ちなし");
  const disclosed = draw(active);
  expect(disclosed.textContent).not.toContain("can run commands");
  expect(disclosed.textContent).not.toContain("コマンドを実行できます");
  render(null, root);
  main.model.dispose(); main.data.stop();
});

it("maps every send state through the one own-send projection, as the Conversation footer's held row does (#558 test 12)", async () => {
  const main = await fixtureModel({ lang: "en", route: "conversation", threadId: "lead" });
  host = document.body.appendChild(document.createElement("div"));
  const root = host;
  act(() => render(<RescueHeldRow model={main.model} />, root));
  for (const state of OWN_SEND_STATES) {
    act(() => { main.model.ownSends.value = state ? [state] : []; });
    expect(heldRowOwnSend(root.querySelector('[data-conversation-row="held"]')!, t("composer.pending.unconfirmed"))).toEqual(shownOwnSend(ownSendRow(state, OWN_SEND_THREAD)));
  }
  render(null, root);
  main.model.dispose(); main.data.stop();
});

it("keeps a running Rescue refusal and its actions at the tail while the next send is accepted", async () => {
  const main = await fixtureModel({ lang: "en" });
  const transport = new FakeTransport(), db = fixtureDb();
  const root = host = document.body.appendChild(document.createElement("div"));
  const a = () => root.querySelector('[data-send-state="refused"]');
  const appears = (selector: string) => new Promise<void>(resolve => {
    const observer = new MutationObserver(() => { if (root.querySelector(selector)) { observer.disconnect(); resolve(); } });
    observer.observe(root, { subtree: true, attributes: true, childList: true });
  });
  const send = async (text: string) => {
    const request = transport.request("message.send", frame => (frame.args as { text?: string }).text === text);
    await act(async () => {
      const box = root.querySelector("textarea")!;
      box.value = text; box.dispatchEvent(new Event("input", { bubbles: true }));
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    return request;
  };
  try {
    act(() => render(<SchedulerContext.Provider value={{ ...idleScheduler, frame: run => { queueMicrotask(() => run(0)); return () => {}; } }}><AppRescueConversation main={main.model} session="rescue" thread="lead" transport={transport} /></SchedulerContext.Provider>, root));
    await act(async () => {
      transport.open();
      transport.push({ t: "hello", enrolled_owner: null, bridge_version: "0.9.1", owner: { state: "connected", info: { protocol_version: 85, instance_id: "i1", operation_epoch: "i1.0", capabilities: ["history.window"] } } });
      await settle(transport, db);
    });
    const first = await send("Rescue refusal A");
    if (!first.operation_id) transport.announce(first.id, "i1.0:rescue-a");
    const refused = appears('[data-send-state="refused"]');
    await act(async () => { transport.ownerError(first.id, "temporary_failure", "Rescue refused A"); });
    await refused;
    expect(a()?.textContent).toContain("Rescue refused A");
    const discard = button(a()!, t("composer.discard"));
    expect(discard).toBeDefined();
    const second = await send("Rescue next B");
    if (!second.operation_id) transport.announce(second.id, "i1.0:rescue-b");
    expect(root.querySelector('[data-send-state="sending"]')?.textContent).toContain("Rescue next B");
    expect(discard?.isConnected).toBe(true);
    const accepted = appears('[data-send-state="accepted"]');
    await act(async () => { transport.ok(second.id, { thread_id: "lead", message_id: "rescue-b", delivery_status: "held" }); });
    await accepted;
    expect(root.querySelector('[data-send-state="accepted"]')?.textContent).toContain("Rescue next B");
    expect(button(a()!, t("composer.retry"))?.disabled).toBe(false);
    act(() => discard?.click());
    expect(a()).toBeNull();
  } finally { render(null, root); main.model.dispose(); main.data.stop(); }
});
