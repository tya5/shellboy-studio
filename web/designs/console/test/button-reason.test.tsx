// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Button, IconButton } from "../system/components/Button";
import { HELD, running, UNAVAILABLE, type ControlState } from "../system/connection-status";
import { accessibleDescription as description, visibleText } from "./fixtures/accessible-name";

it("keeps the same icon trigger and gates activation while its reason is present", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (reason?: string) => act(() => render(<IconButton glyph="action.retry" label="Refresh" reason={reason} onClick={activate} />, host));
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
    <Button variant="outline" reasonSlot reason={reason} onClick={activate}>Refresh</Button>, host,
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

it("shows a text action's reason as its tooltip where a caption would push content, keeping the button (Studio issue 671)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const draw = (reason?: string) => act(() => render(<Button variant="ghost" tooltipSlot reason={reason}>Measure all</Button>, host));
  try {
    draw();
    const button = host.querySelector("button")!;
    button.focus();
    draw("This list may be out of date.");
    expect([host.querySelector("button"), document.activeElement]).toEqual([button, button]);
    expect([button.getAttribute("aria-disabled"), description(button), host.querySelector(".caption")]).toEqual(["true", "This list may be out of date.", null]);
    expect(button.nextElementSibling?.getAttribute("role")).toBe("tooltip");
    draw();
    expect([host.querySelector("button"), description(button)]).toEqual([button, ""]);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("does not turn a raw icon action's accessible name into an enabled hint", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const draw = (reason?: string) => act(() => render(
    <Button variant="ghost" icon tooltipSlot label="Stop" reason={reason}><svg aria-hidden="true" /></Button>, host,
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

// Studio issues 590, 624: a background read holds a control without words; it keeps the focus and declines activation.
it("keeps focus and declines activation while held by a background read, then can be pressed", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (state?: ControlState) => act(() => render(<Button variant="outline" state={state} onClick={activate}>Answer</Button>, host));
  try {
    draw();
    const button = host.querySelector("button")!;
    button.focus();
    draw(HELD);
    expect(host.querySelector("button")).toBe(button);
    expect([button.disabled, button.getAttribute("aria-disabled"), description(button)]).toEqual([false, "true", ""]);
    expect(document.activeElement).toBe(button);
    act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 })); });
    expect(activate).not.toHaveBeenCalled();
    draw();
    act(() => button.click());
    expect(activate).toHaveBeenCalledTimes(1);
  } finally { act(() => render(null, host)); host.remove(); }
});

it("names a status shown elsewhere, and is natively disabled with nothing to say", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const draw = (state: ControlState) => act(() => render(<><span id="connection">Disconnected</span><Button variant="outline" state={state}>Send</Button></>, host));
  try {
    draw({ kind: "unavailable", by: "connection" });
    const button = host.querySelector("button")!;
    expect([button.disabled, button.getAttribute("aria-disabled"), description(button)]).toEqual([false, "true", "Disconnected"]);
    draw(UNAVAILABLE);
    expect(host.querySelector("button")).toBe(button);
    expect([button.disabled, button.hasAttribute("aria-disabled"), description(button)]).toEqual([true, false, ""]);
  } finally { act(() => render(null, host)); host.remove(); }
});

// Studio issue 624: while an action of its card runs a Button only dims. It keeps its element, focus, place and label,
// declines activation, is aria-busy, and the running words join its computed description after the caller's own; a
// standing reason the person can act on stays shown. After settlement the same button can be pressed again.
it("composes the running words into the description without a visible line and keeps a standing reason", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (state?: ControlState) => act(() => render(<div class="acts"><span id="help">Sends to the agent</span>
    <Button variant="primary" state={state} aria-describedby="help" reasonSlot onClick={activate}>Send answer</Button>
    <Button variant="ghost" state={state} reasonSlot reason="Enter an answer first" onClick={activate}>Decline</Button></div>, host));
  try {
    draw();
    const [send, decline] = [...host.querySelectorAll("button")] as [HTMLButtonElement, HTMLButtonElement];
    const shown = "Sends to the agentSend answerDeclineEnter an answer first";
    expect(host.textContent).toBe(shown);
    expect([description(send), description(decline)]).toEqual(["Sends to the agent", "Enter an answer first"]);
    send.focus();
    draw(running("Waiting for the current action to finish."));
    expect([...host.querySelectorAll("button")]).toEqual([send, decline]);
    expect(document.activeElement).toBe(send);
    expect([description(send), description(decline)]).toEqual(["Sends to the agent Waiting for the current action to finish.", "Enter an answer first Waiting for the current action to finish."]);
    for (const button of [send, decline]) {
      expect([button.disabled, button.getAttribute("aria-disabled"), button.getAttribute("aria-busy"), button.hasAttribute("aria-description")]).toEqual([false, "true", "true", false]);
      act(() => button.click());
    }
    expect(activate).not.toHaveBeenCalled();
    // No visible line: the running words are only in a hidden node, so the shown text does not change.
    expect(visibleText(host)).toBe(shown);
    draw();
    expect([...host.querySelectorAll("button")]).toEqual([send, decline]);
    expect(document.activeElement).toBe(send);
    expect([description(send), send.hasAttribute("aria-busy"), send.hasAttribute("aria-disabled")]).toEqual(["Sends to the agent", false, false]);
    act(() => send.click());
    expect(activate).toHaveBeenCalledTimes(1);
  } finally { act(() => render(null, host)); host.remove(); }
});

// Touch has no hover: the reason of an action that declines opens by a tap, and only by the person's act (Studio issue 671).
it("shows a declined action's reason on tap without running it, until a tap elsewhere or the reason ends", () => {
  const matches = Element.prototype.matches;
  const spy = vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
    return selector === ":popover-open" ? this.hasAttribute("data-open") : selector === ":focus-visible" ? false : matches.call(this, selector);
  });
  HTMLElement.prototype.showPopover = function () { this.setAttribute("data-open", ""); };
  HTMLElement.prototype.hidePopover = function () { this.removeAttribute("data-open"); };
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (reason?: string) => act(() => render(<Button variant="ghost" tooltipSlot reason={reason} onClick={activate}>Measure all</Button>, host));
  const touch = (target: Element, type: string, bubbles = true) => { const event = new MouseEvent(type, { bubbles }); Object.defineProperty(event, "pointerType", { value: "touch" }); target.dispatchEvent(event); };
  const tap = (target: HTMLElement) => act(() => { touch(target, "pointerdown"); touch(target, "pointerup"); touch(target.parentElement!, "pointerleave", false); target.focus(); target.click(); });
  const shown = () => { const open = host.querySelector(".tooltip-bubble[data-open]"); return open && open.textContent; };
  try {
    draw("Cannot measure in this Core session.");
    const button = host.querySelector("button")!;
    expect(shown()).toBeNull();
    tap(button);
    expect([shown(), activate.mock.calls.length]).toEqual(["Cannot measure in this Core session.", 0]);
    act(() => touch(document.body, "pointerdown"));
    expect(shown()).toBeNull();
    tap(button);
    draw();
    expect(shown()).toBeNull();
    draw("Another reason");
    expect(shown()).toBeNull();
    draw();
    tap(button);
    expect([shown(), activate.mock.calls.length]).toEqual([null, 1]);
  } finally {
    act(() => render(null, host)); host.remove(); spy.mockRestore();
    delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover; delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover;
  }
});


it("keeps focus and one reason when a caption takes over from an Answer tooltip", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const draw = (reason?: string) => act(() => render(
    <Button variant="primary" reasonSlot tooltipSlot reason={reason} passingReason="Enter a reply" onClick={activate}>Answer</Button>, host,
  ));
  const answer = () => host.querySelector("button")!;
  try {
    draw();
    act(() => answer().focus());
    expect(description(answer())).toBe("Enter a reply");
    draw("The result is unknown");
    expect(document.activeElement).toBe(answer());
    expect(description(answer())).toBe("The result is unknown");
    expect(visibleText(host)).toContain("The result is unknown");
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
    act(() => answer().click());
    expect(activate).not.toHaveBeenCalled();
    draw();
    expect(document.activeElement).toBe(answer());
    expect(description(answer())).toBe("Enter a reply");
  } finally { act(() => render(null, host)); host.remove(); }
});
