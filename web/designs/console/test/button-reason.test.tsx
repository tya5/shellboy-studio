// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Button, IconButton } from "../system/components/Button";

it("keeps the same icon trigger and gates activation while its reason is present", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (reason?: string) => act(() => render(<IconButton glyph="action.retry" label="Refresh" disabled={reason !== undefined} disabledReason={reason} onClick={activate} />, host));
  try {
    draw();
    const trigger = host.querySelector("button")!;
    act(() => trigger.click());
    expect(activate).toHaveBeenCalledTimes(1);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    for (const reason of ["Waiting for refresh", "Waiting for the owner"]) {
      draw(reason);
      expect(host.querySelector("button")).toBe(trigger);
      expect(document.activeElement).toBe(trigger);
      expect(trigger.getAttribute("aria-disabled")).toBe("true");
      expect(document.getElementById(trigger.getAttribute("aria-describedby")!)?.textContent).toBe(reason);
      // happy-dom does not synthesize keyboard activation; dispatch its click shape explicitly.
      act(() => { trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })); });
      act(() => { trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); });
      expect(activate).toHaveBeenCalledTimes(1);
    }
    draw();
    expect(host.querySelector("button")).toBe(trigger);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.hasAttribute("aria-describedby")).toBe(false);
    act(() => trigger.click());
    expect(activate).toHaveBeenCalledTimes(2);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("keeps focus and describes a blocked text action without activating it", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const button = () => host.querySelector<HTMLButtonElement>("button")!;
  const draw = (reason?: string) => act(() => render(
    <Button reasonSlot disabled={reason !== undefined} disabledReason={reason} onClick={activate}>Refresh</Button>, host,
  ));
  try {
    draw();
    button().focus();
    draw("Waiting for the owner");
    expect(document.activeElement).toBe(button());
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(button().getAttribute("aria-describedby")!)?.textContent).toBe("Waiting for the owner");
    act(() => { button().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })); });
    expect(activate).not.toHaveBeenCalled();
    draw();
    expect(document.activeElement).toBe(button());
    expect(button().hasAttribute("aria-describedby")).toBe(false);
    act(() => button().click());
    expect(activate).toHaveBeenCalledOnce();
  } finally { act(() => render(null, host)); host.remove(); }
});

it("does not turn a raw icon action's accessible name into an enabled hint", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const draw = (reason?: string) => act(() => render(
    <Button icon tooltipSlot label="Stop" disabled={reason !== undefined} disabledReason={reason}><svg aria-hidden="true" /></Button>, host,
  ));
  try {
    draw();
    expect(host.querySelector('button[aria-label="Stop"]')).not.toBeNull();
    draw("Nothing to stop");
    const description = host.querySelector("button")?.getAttribute("aria-describedby");
    expect(document.getElementById(description!)?.textContent).toBe("Nothing to stop");
    draw();
  } finally { act(() => render(null, host)); host.remove(); }
});

// Studio issue 590: a blocker described by its region (an Inbox read in flight is the list's aria-busy) keeps the focus.
it("keeps focus and declines activation while aria-disabled without a reason", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (blocked: boolean) => act(() => render(<Button aria-disabled={blocked || undefined} onClick={activate}>Answer</Button>, host));
  try {
    draw(false);
    const button = host.querySelector("button")!;
    button.focus();
    draw(true);
    expect(host.querySelector("button")).toBe(button);
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(button);
    act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })); });
    expect(activate).not.toHaveBeenCalled();
    draw(false);
    act(() => button.click());
    expect(activate).toHaveBeenCalledTimes(1);
  } finally { act(() => render(null, host)); host.remove(); }
});

// Studio issue 624: while its own action runs a Button only dims. It keeps its element, focus, place and label, declines
// activation, is aria-busy, and its pending words are only its description; a reason the person can act on stays shown.
it("dims a running action without a caption and keeps an actionable reason visible", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (busy?: string) => act(() => render(<div class="acts"><Button variant="primary" busy={busy} disabled={!busy && false} reasonSlot onClick={activate}>Send answer</Button>
    <Button variant="ghost" busy={busy} disabled reasonSlot disabledReason="Enter an answer first" onClick={activate}>Decline</Button></div>, host));
  try {
    draw();
    const [send, decline] = [...host.querySelectorAll("button")] as [HTMLButtonElement, HTMLButtonElement];
    const before = host.innerHTML;
    expect(host.textContent).toBe("Send answerDeclineEnter an answer first");
    send.focus();
    draw("Waiting for the current action to finish.");
    expect([...host.querySelectorAll("button")]).toEqual([send, decline]);
    expect(document.activeElement).toBe(send);
    for (const button of [send, decline]) {
      expect([button.disabled, button.getAttribute("aria-disabled"), button.getAttribute("aria-busy"), button.getAttribute("aria-description")])
        .toEqual([false, "true", "true", "Waiting for the current action to finish."]);
      act(() => button.click());
    }
    expect(activate).not.toHaveBeenCalled();
    expect(host.textContent).toBe("Send answerDeclineEnter an answer first");
    draw();
    expect(host.innerHTML).toBe(before);
    act(() => send.click());
    expect(activate).toHaveBeenCalledTimes(1);
  } finally { act(() => render(null, host)); host.remove(); }
});
