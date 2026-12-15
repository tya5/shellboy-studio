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

it("wraps text for a visible blocked reason or an explicit slot, not for an enabled reason prop", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const draw = (disabled: boolean, reasonSlot = false) => act(() => render(
    <Button disabled={disabled} reasonSlot={reasonSlot} disabledReason="Waiting for the owner">Refresh</Button>, host,
  ));
  try {
    draw(false);
    expect(host.querySelector(".btn-with-reason")).toBeNull();
    expect(host.textContent).toBe("Refresh");
    draw(true);
    const action = host.querySelector(".btn-with-reason > button")!;
    expect(action.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(action.getAttribute("aria-describedby")!)?.textContent).toBe("Waiting for the owner");
    draw(false, true);
    expect(host.querySelector(".btn-with-reason > button")?.hasAttribute("aria-describedby")).toBe(false);
    expect(host.textContent).toBe("Refresh");
  } finally { act(() => render(null, host)); host.remove(); }
});
