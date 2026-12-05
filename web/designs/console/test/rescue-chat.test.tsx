// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { CallReply, RescueState } from "../../../data/src";
import { translator } from "../../../ui-core/src/i18n";
import { RescueChat, type RescueChatView } from "../screens/RescueChat";
import { rescuePlacement, transitionRescueChat as step, type RescueChatState, type RescueIntent } from "../screens/rescue-chat-state";

const t = translator("en");
const idle: RescueState = { starting: false, closing: false, session: null, thread: null, problem: null, totals: null, seed_problem: null };
const active = { ...idle, session: "session-one", thread: "thread-one" };
const refusing: CallReply = { ok: false, error: { kind: "bridge", code: "busy", message: "Rescue action refused" } };
const intent = (state: RescueChatState, rescue: RescueState, intent: RescueIntent) => step(state, { type: "intent", rescue, intent });
const button = (root: ParentNode, name: string) => [...root.querySelectorAll("button")].find(node => node.textContent === name);
let host: HTMLElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });
function draw(state: RescueState, options: Partial<RescueChatView> = {}, onIntent = vi.fn()) {
  host ??= document.body.appendChild(document.createElement("div"));
  act(() => render(<RescueChat view={{ t, state, mainReady: false, local: {}, ...options }} onIntent={onIntent}>
    {state.thread && <textarea aria-label="Rescue conversation" />}
  </RescueChat>, host!));
  return host;
}

it("opens from startup, keeps the same panel when Core becomes ready, and emits Close for an open rescue", () => {
  const onIntent = vi.fn();
  const root = draw(idle, {}, onIntent);
  expect(rescuePlacement(true, idle)).toBe("startup");
  act(() => root.querySelector(".help-chat summary")?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  expect(onIntent).toHaveBeenLastCalledWith("open");
  draw({ ...idle, starting: true }, {}, onIntent);
  const panel = root.querySelector(".help-chat");
  expect(panel?.textContent).toContain(t("rescue.starting"));
  draw(active, { mainReady: true }, onIntent);
  expect(rescuePlacement(false, active)).toBe("startup");
  expect(root.querySelector(".help-chat")).toBe(panel);
  expect(panel?.textContent).toContain(t("rescue.mainReady"));
  act(() => button(root, t("rescue.close"))?.click());
  expect(onIntent.mock.calls).toEqual([["open"], ["close"]]);
});

it("returns to the normal shell on export, then shows and dismisses the export problem", () => {
  const onIntent = vi.fn();
  const closing = { ...active, closing: true };
  const root = draw(closing, { mainReady: true }, onIntent);
  expect(rescuePlacement(false, closing)).toBe("shell");
  expect(root.querySelector(".help-chat")).toBeNull();
  expect(root.textContent).toContain(t("rescue.exporting"));
  const problem = { ...idle, problem: "Cannot write Thread export" };
  expect(rescuePlacement(false, problem)).toBe("shell");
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
  expect(root.querySelector('[role="status"]')?.textContent).toBe(t(`rescue.seed.${kind}`, { reason }));
  expect(root.querySelector("textarea")?.disabled).toBe(false);
});

it("sends an exact command once and shows only its current refusal", () => {
  expect(intent({}, idle, "close").pending).toBeUndefined();
  const open = intent({}, idle, "open");
  expect(open.pending?.command).toEqual({ action: "open" });
  const repeated = intent(open, idle, "open");
  const refused = step(repeated, { type: "result", rescue: idle, request: open.pending!, reply: refusing });
  expect(refused.pending).toBeUndefined();
  expect(draw(idle, { local: refused }).querySelector('[role="alert"]')?.textContent).toContain(refusing.error.message);
  const close = intent({}, active, "close");
  expect(close.pending?.command).toEqual({ action: "close", session: active.session });
  const onIntent = vi.fn();
  const root = draw(active, { local: close }, onIntent);
  const control = button(root, t("rescue.close"))!;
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
