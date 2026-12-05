// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src";
import { ConversationComposerView } from "../screens/ConversationComposer";
import { ConversationStatusView } from "../screens/ConversationStatusView";
import { AcceptedHistoryNotes, ConversationHistoryView, ConversationSurfaceView } from "../screens/ConversationSurfaceView";
import { transitionConversationSurface } from "../screens/conversation-surface-state";

const t = translator("en");
let host: HTMLDivElement;
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, host); host.remove(); });
const noop = () => {};
const noFocus = () => null;
const baseSurface = { t, createThread: noop, panelCollapsed: false, phonePanel: false, focusSheetClose: false,
  returnPhoneFocus: noFocus, closeShellStop: noop, returnShellFocus: noFocus, confirmShellStop: noop };

it.each([["running", "Running"], ["completed", "No activity"]] as const)("shows one authoritative status for accepted %s facts", (activity, label) => {
  act(() => render(<ConversationSurfaceView {...baseSurface} admitted history={<section data-accepted-history>Accepted History</section>}
    status={<ConversationStatusView t={t} lang="en" activity={activity} awaitingHuman={false} interruptedByShutdown={false}
      work={{ running: [], pending: [], partial: false }} clock={signal(0)} />} />, host));
  const statuses = host.querySelectorAll(".conversation-status");
  expect(statuses).toHaveLength(1);
  expect(statuses[0]?.parentElement).toBe(host.querySelector(".convo"));
  expect(statuses[0]?.hasAttribute("role")).toBe(false);
  expect(host.querySelector("[data-accepted-history]")?.textContent).toBe("Accepted History");
  const announcements = host.querySelectorAll('[data-conversation-announcement][role="status"][aria-live="polite"]');
  expect(announcements).toHaveLength(1);
  expect(announcements[0]?.textContent).toBe(label);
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
] as const)("renders the simple Composer from admitted turn facts: $reason", ({ turn, canStop, reason }) => {
  const stopModel = vi.fn();
  act(() => render(<ConversationComposerView t={t} turn={turn} allowStop canStop={canStop} stopModel={stopModel}
    send={{ kind: "idle" }} draft={{ text: "", images: [] }} connected ownSendBlocked={false}
    corePicker={noFocus} pick={noop} remove={noop} removePath={noop} read={() => ""} update={noop}
    admission={() => "ready"} onSend={async () => false} />, host));
  expect(host.querySelector(".composer-above")).toBeNull();
  for (const selector of ['[aria-label="Send input to:"]', '[aria-label="Send timing"]', 'button[aria-label^="Send EOF"]', 'button[aria-label="Interrupt Turn"]']) {
    expect(host.querySelector(selector)).toBeNull();
  }
  expect(host.querySelector("textarea")?.placeholder).toBe(t("composer.placeholder"));
  const stop = host.querySelector<HTMLButtonElement>('button[aria-label="Stop model"]')!;
  expect(stop).not.toBeNull();
  expect(stop.getAttribute("aria-disabled")).toBe(reason ? "true" : null);
  if (reason) expect(document.getElementById(stop.getAttribute("aria-describedby")!)?.textContent).toBe(t(reason));
  act(() => stop.click());
  if (reason) expect(stopModel).not.toHaveBeenCalled();
  else expect(stopModel).toHaveBeenCalledExactlyOnceWith(turn);
});

it("retains the newer destination across a stale consume and retires it on scope change", () => {
  const a = { thread: "a", field: "connection", consume: noop } as const;
  const b = { thread: "a", field: "connection", consume: noop } as const;
  let state = transitionConversationSurface({}, { type: "destination", destination: a });
  state = transitionConversationSurface(state, { type: "destination", destination: b });
  expect(transitionConversationSurface(state, { type: "consume", destination: a })).toBe(state);
  expect(transitionConversationSurface(state, { type: "consume", destination: b }).destination).toBeUndefined();
  state = transitionConversationSurface(state, { type: "sheet-label", label: "Activity" });
  const target = { executionId: "shell-1", command: "echo ready" };
  state = transitionConversationSurface(state, { type: "shell-stop", target });
  state = transitionConversationSurface(state, { type: "scope", thread: "b", settings: true });
  expect(state).toEqual({ destination: undefined, sheetLabel: "Activity", shellStop: target });
  expect(transitionConversationSurface(state, { type: "shell-stop", target: undefined }).shellStop).toBeUndefined();
});
