// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { OverlayHost } from "../system/components/OverlayHost";
import { WorkSheet } from "../system/components/WorkSheet";

it.each([true, false])("retiring the confirmation respects focus ownership: %s", async ownsFocus => {
  const host = document.body.appendChild(document.createElement("div"));
  const activate = vi.fn();
  const paint = (visible: boolean, pending: boolean) => act(async () => render(<OverlayHost>
    <WorkSheet open title="Trim" role="alertdialog" close={{ label: "Cancel", placement: "compact-footer", focus: "initial" }}
      onClose={() => {}} getReturnFocusTarget={() => null} confirmation={{ label: "Trim now", visible, pending, activate }}>
      <button>Other action</button>
    </WorkSheet>
  </OverlayHost>, host));
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
    .find(b => b.textContent?.trim() === label)!;
  try {
    await paint(true, false);
    const cancel = button("Cancel"), confirm = button("Trim now"), other = button("Other action");
    expect(document.activeElement).toBe(cancel);
    confirm.focus();
    confirm.click();
    expect(activate).toHaveBeenCalledOnce();
    await paint(true, true);
    expect(button("Trim now")).toBe(confirm);
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(confirm);
    confirm.click();
    expect(activate).toHaveBeenCalledOnce();
    if (!ownsFocus) other.focus();
    await paint(false, false);
    expect(confirm.hidden).toBe(true);
    expect(document.activeElement).toBe(ownsFocus ? cancel : other);
  } finally {
    await act(async () => render(null, host));
    host.remove();
  }
});
