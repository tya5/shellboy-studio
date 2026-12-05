// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src";
import { ConversationComposerView } from "../screens/ConversationComposer";
import { ConversationStatusView } from "../screens/ConversationStatusView";
import { AcceptedHistoryNotes, ConversationHistoryView, ConversationSurfaceView } from "../screens/ConversationSurfaceView";
import { qualifiedSettingsDestination, transitionConversationSurface } from "../screens/conversation-surface-state";

import { buttonAccessibleName } from "./fixtures/accessible-name";

const t = translator("en");
let host: HTMLDivElement;
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, host); host.remove(); });
const noop = () => {};
const noFocus = () => null;
const baseSurface = { t, createThread: noop, panelCollapsed: false, phonePanel: false, focusSheetClose: false,
  returnPhoneFocus: noFocus, closeShellStop: noop, returnShellFocus: noFocus, confirmShellStop: noop };

it.each(["running", "completed"] as const)("shows one authoritative status for accepted %s facts", activity => {
  act(() => render(<ConversationSurfaceView {...baseSurface} admitted history={<section data-accepted-history />}
    status={<ConversationStatusView t={t} lang="en" activity={activity} awaitingHuman={false} interruptedByShutdown={false}
      work={{ running: [], pending: [], partial: false }} clock={signal(0)} />} />, host));
  const statuses = host.querySelectorAll(".conversation-status");
  expect(statuses).toHaveLength(1);
  expect(statuses[0]?.checkVisibility()).toBe(true);
  expect(statuses[0]?.hasAttribute("role")).toBe(false);
  expect(host.querySelector("[data-accepted-history]")).not.toBeNull();
  const announcements = host.querySelectorAll('[data-conversation-announcement][role="status"][aria-live="polite"]');
  expect(announcements).toHaveLength(1);
  expect(announcements[0]?.textContent?.trim()).toBeTruthy();
});

it("renders no selection, loading, unavailable, and accepted History without a fallback reader", () => {
  const createThread = vi.fn();
  act(() => render(<ConversationSurfaceView {...baseSurface} admitted={false} createThread={createThread} status={null}
    composer={<textarea />} />, host));
  expect(host.querySelector(".dock")).toBeNull();
  expect(host.textContent).toContain(t("convo.noThread"));
  act(() => host.querySelector("button")?.click());
  expect(createThread).toHaveBeenCalledOnce();
  const history = (state: "loading" | "unsupported" | "window") => act(() => render(<ConversationHistoryView t={t} state={state}>
    <div data-accepted-item /><AcceptedHistoryNotes t={t} unavailable overflow />
  </ConversationHistoryView>, host));
  history("loading");
  expect(host.querySelector("[data-accepted-item]")).toBeNull();
  expect(host.querySelector(`[aria-label="${t("convo.loading")}"]`)).not.toBeNull();
  history("unsupported");
  expect(host.querySelector("[data-accepted-item]")).toBeNull();
  expect(host.textContent).toContain(t("convo.unsupportedOwner"));
  history("window");
  expect(host.querySelector("[data-accepted-item]")).not.toBeNull();
  expect(host.querySelector("[data-work-scope-rejected]")?.getAttribute("data-state-source")).toBe("client");
  expect(host.querySelector("[data-live-overflow]")?.textContent).toBe(t("convo.handoffLimit"));
});

it.each([
  { turn: undefined, canStop: false, reason: "composer.stopIdle" },
  { turn: "turn-1", canStop: true, reason: undefined },
  { turn: "turn-1", canStop: false, reason: "composer.stopUnavailable" },
] as const)("renders the simple Composer from admitted turn facts: $reason", async ({ turn, canStop, reason }) => {
  const stopModel = vi.fn();
  const sendModel = vi.fn(async () => true);
  act(() => render(<ConversationComposerView t={t} turn={turn} allowStop canStop={canStop} stopModel={stopModel}
    send={{ kind: "idle" }} draft={{ text: "", images: [] }} connected ownSendBlocked={false}
    corePicker={noFocus} pick={noop} remove={noop} removePath={noop} read={() => ""} update={noop}
    admission={() => "ready"} onSend={sendModel} start={<button type="button">Composer help</button>} />, host));
  const entry = host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${t("composer.label")}"]`)!;
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => buttonAccessibleName(node) === name)!;
  const stop = button(t("composer.stop"));
  const routeOrTiming = /\b(?:send (?:input )?to|send (?:timing|destination|target)|shell (?:input|routing)|delivery timing)\b/i;
  const eof = /\b(?:EOF|end of (?:file|input))\b/i;
  expect([...host.querySelectorAll('select, fieldset, [role="combobox"], [role="group"], [role="radiogroup"], [role="menu"], [aria-haspopup], button')]
    .some(control => routeOrTiming.test(control instanceof HTMLButtonElement ? buttonAccessibleName(control)
      : control.getAttribute("aria-label") ?? control.querySelector("legend")?.textContent ?? ""))).toBe(false);
  expect([...host.querySelectorAll('button, [role="button"], [role="menuitem"]')]
    .some(control => eof.test(control instanceof HTMLButtonElement ? buttonAccessibleName(control)
      : control.getAttribute("aria-label") ?? control.textContent ?? ""))).toBe(false);
  expect(stop.getAttribute("aria-disabled")).toBe(reason ? "true" : null);
  if (reason) expect(document.getElementById(stop.getAttribute("aria-describedby")!)?.textContent).toBe(t(reason));
  act(() => stop.click());
  if (reason) expect(stopModel).not.toHaveBeenCalled();
  else expect(stopModel).toHaveBeenCalledExactlyOnceWith(turn);
  act(() => {
    entry.value = "Message for the model";
    entry.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => button(t("composer.send")).click());
  expect(sendModel).toHaveBeenCalledExactlyOnceWith("Message for the model", expect.any(Function));
});

it("retains the newer destination across a stale consume and retires it on scope change", () => {
  const a = { thread: "a", field: "connection", consume: noop } as const;
  const b = { thread: "a", field: "connection", consume: noop } as const;
  let state = transitionConversationSurface({}, { type: "destination", destination: a });
  state = transitionConversationSurface(state, { type: "destination", destination: b });
  const current = { thread: "a", tab: "settings" } as const;
  const switchedThread = { thread: "b", tab: "settings" } as const;
  const switchedTab = { thread: "a", tab: "info" } as const;
  state = transitionConversationSurface(state, { type: "consume", destination: a });
  expect(qualifiedSettingsDestination(state.destination, current)).toBe(b);
  expect(transitionConversationSurface(state, { type: "consume", destination: b }).destination).toBeUndefined();
  for (const scope of [switchedThread, switchedTab]) {
    expect(qualifiedSettingsDestination(state.destination, scope)).toBeUndefined();
    expect(transitionConversationSurface(state, { type: "scope", ...scope }).destination).toBeUndefined();
  }
  expect(transitionConversationSurface(state, { type: "scope", ...current }).destination).toBe(b);
});

it("retires only the destination on scope change, and clears the captured confirmation when dismissed", () => {
  const destination = { thread: "a", field: "connection", consume: noop } as const;
  let state = transitionConversationSurface({}, { type: "destination", destination });
  state = transitionConversationSurface(state, { type: "sheet-label", label: "Activity" });
  const target = { executionId: "shell-1", command: "echo ready" };
  state = transitionConversationSurface(state, { type: "shell-stop", target });
  state = transitionConversationSurface(state, { type: "scope", thread: "b", tab: "settings" });
  expect(state.destination).toBeUndefined();
  expect(state.sheetLabel).toBe("Activity");
  expect(state.shellStop).toBe(target);
  expect(transitionConversationSurface(state, { type: "shell-stop", target: undefined }).shellStop).toBeUndefined();
});
