// @vitest-environment happy-dom
import "../system/components.css";
import "../system/tokens/console.css";
import { render as drawFixture, type ComponentChildren } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";

const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { WorkSheet } from "../system/components/WorkSheet";
import { type ControlState, running } from "../system/connection-status";
import { translator } from "../../../ui-core/src/i18n";
const t = translator("en");


it("only dismisses on a genuine primary backdrop click", async () => {
  const host = document.createElement("div");
  const opener = document.createElement("button");
  opener.textContent = "Open";
  document.body.append(host, opener);
  opener.focus();
  let open = true;
  const onClose = vi.fn(() => { open = false; draw(); });
  const returnTarget = vi.fn(() => opener);
  const draw = () => render(<WorkSheet t={t} open={open} title="Work" close={{}} getReturnFocusTarget={returnTarget} onClose={onClose}><p>Details</p></WorkSheet>, host);
  await act(async () => { draw(); await Promise.resolve(); });
  const dialog = host.querySelector<HTMLDialogElement>("dialog")!;
  const rect = { x: 100, y: 100, left: 100, top: 100, right: 400, bottom: 500, width: 300, height: 400, toJSON: () => ({}) };
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(rect);
  expect(dialog.open).toBe(true);
  expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)).toBe(dialog.querySelector("h2"));
  expect(document.getElementById(dialog.getAttribute("aria-describedby")!)?.contains(dialog.querySelector("p"))).toBe(true);

  const context = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 50, clientY: 150 });
  const modifiedPrimary = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true, clientX: 50, clientY: 150 });
  const paddingClick = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 200 });
  await act(async () => { dialog.dispatchEvent(context); dialog.dispatchEvent(modifiedPrimary); dialog.dispatchEvent(paddingClick); await Promise.resolve(); });
  expect(onClose).not.toHaveBeenCalled();
  expect(dialog.open).toBe(true);

  const backdropClick = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 50, clientY: 150 });
  await act(async () => { dialog.dispatchEvent(backdropClick); await Promise.resolve(); });
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
  render(null, host); host.remove(); opener.remove();
});

it("looks up the focus target when the sheet is dismissed", async () => {
  const host = document.createElement("div");
  const initial = document.createElement("button");
  const current = document.createElement("button");
  document.body.append(host, initial, current);
  let returnTarget = initial;
  let open = true;
  const getReturnFocusTarget = vi.fn(() => returnTarget);
  const draw = () => render(<WorkSheet t={t} open={open} title="Work" close={{}} getReturnFocusTarget={getReturnFocusTarget} onClose={() => { open = false; draw(); }}><p>Details</p></WorkSheet>, host);
  await act(async () => { draw(); await Promise.resolve(); });
  returnTarget = current;
  await act(async () => { host.querySelector<HTMLButtonElement>(".work-sheet-head button")!.click(); await Promise.resolve(); });
  expect(getReturnFocusTarget).toHaveBeenCalled();
  expect(document.activeElement).toBe(current);
  render(null, host); host.remove(); initial.remove(); current.remove();
});

it("allows Escape to cancel alertdialog while blocking outside dismissal", async () => {
  const host = document.createElement("div");
  const opener = document.createElement("button");
  document.body.append(host, opener); opener.focus();
  let open = true;
  const onClose = vi.fn(() => { open = false; draw(); });
  const draw = () => render(<WorkSheet t={t} open={open} role="alertdialog" dismissOnOutside={false} title="Delete" close={{ focus: "initial" }} describedBy="delete-summary" getReturnFocusTarget={() => opener} onClose={onClose}><p id="delete-summary">Confirm delete?</p></WorkSheet>, host);
  await act(async () => { draw(); await Promise.resolve(); });
  const dialog = host.querySelector<HTMLDialogElement>("dialog")!;
  const cancel = dialog.querySelector<HTMLButtonElement>(".work-sheet-head button")!;
  expect(dialog.getAttribute("role")).toBe("alertdialog");
  expect(document.activeElement).toBe(cancel);
  const rect = { x: 100, y: 100, left: 100, top: 100, right: 400, bottom: 500, width: 300, height: 400, toJSON: () => ({}) };
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(rect);
  await act(async () => { dialog.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 50, clientY: 150 })); await Promise.resolve(); });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { dialog.dispatchEvent(new Event("cancel", { bubbles: true, cancelable: true })); await Promise.resolve(); });
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
  render(null, host); host.remove(); opener.remove();
});

it.each([390, 1280])("keeps title and Close outside the content body at %ipx", async width => {
  const host = document.createElement("div"); host.style.width = `${width}px`; document.body.append(host);
  await act(async () => render(<WorkSheet t={t} open title="Long selection" close={{}} onClose={() => {}} getReturnFocusTarget={() => null}><ul>{Array.from({length: 30}, (_, i) => <li key={i}>Preview row {i}</li>)}</ul></WorkSheet>, host));
  const dialog = host.querySelector("dialog")!;
  const title = dialog.querySelector(".work-sheet-head h2");
  expect(title).not.toBeNull();
  const close = dialog.querySelector(".work-sheet-head button[aria-label='Close']");
  expect(close?.querySelector("svg")).not.toBeNull();
  const body = dialog.querySelector(".work-sheet-body")!;
  expect(body.contains(dialog.querySelector("ul"))).toBe(true);
  expect(body.contains(title)).toBe(false);
  expect(body.contains(close)).toBe(false);
  render(null, host); host.remove();
});

const sheetHost = () => { const host = document.createElement("div"); document.body.append(host); return host; };

it("draws no footer once neither Cancel nor an action is left (Studio 640)", async () => {
  const host = sheetHost();
  const draw = (cancel: boolean, confirm: boolean) => render(<WorkSheet t={t} open title="Remove" close={{ placement: "compact-footer", cancel: cancel ? { label: "Cancel" } : undefined }}
    confirmation={{ label: "Remove", visible: confirm, activate: () => {} }} onClose={() => {}} getReturnFocusTarget={() => null}><p>Details</p></WorkSheet>, host);
  const footer = () => host.querySelector<HTMLElement>("dialog footer")!;
  await act(async () => draw(true, true));
  expect(footer().hidden).toBe(false);
  await act(async () => draw(false, true));
  expect(footer().hidden).toBe(false);
  await act(async () => draw(false, false));
  expect(footer().hidden).toBe(true);
  expect(host.querySelector(".work-sheet-head button[aria-label='Close']")).not.toBeNull();
  render(null, host); host.remove();
});

it("focuses the body's first tab stop, the icon when the body has none, and Cancel when asked (Studio 640)", async () => {
  const host = sheetHost();
  const focused = () => document.activeElement;
  await act(async () => render(<WorkSheet t={t} open title="Edit" close={{}} onClose={() => {}} getReturnFocusTarget={() => null}><div hidden><button>Retired</button></div><input type="hidden" /><p>Name</p><input aria-label="Name" /></WorkSheet>, host));
  // A retired (hidden) control and a hidden input are not tab stops.
  expect(focused()).toBe(host.querySelector("input[aria-label=Name]"));
  await act(async () => render(null, host));
  await act(async () => render(<WorkSheet t={t} open title="Read" close={{}} onClose={() => {}} getReturnFocusTarget={() => null}><p>Only words</p></WorkSheet>, host));
  expect(focused()).toBe(host.querySelector(".work-sheet-head button[aria-label='Close']"));
  await act(async () => render(null, host));
  await act(async () => render(<WorkSheet t={t} open role="alertdialog" title="Delete" close={{ placement: "compact-footer", focus: "initial", cancel: { label: "Cancel" } }}
    onClose={() => {}} getReturnFocusTarget={() => null}><input aria-label="Name" /></WorkSheet>, host));
  expect((focused() as HTMLElement | null)?.textContent).toBe("Cancel");
  render(null, host); host.remove();
});

it("makes the confirmation unavailable by its reason at the footer's start, and drops the reason while it runs (Studio 640)", async () => {
  const host = sheetHost();
  const draw = (state?: ControlState) => render(<WorkSheet t={t} open title="Open" close={{ placement: "compact-footer", cancel: { label: "Cancel" } }}
    confirmation={{ label: "Open", visible: true, state, reason: "Fill in the project", activate: () => {} }} onClose={() => {}} getReturnFocusTarget={() => null}><p>Form</p></WorkSheet>, host);
  const confirm = () => host.querySelector<HTMLButtonElement>("dialog footer .work-sheet-confirmation")!;
  const described = () => (confirm().getAttribute("aria-describedby") ?? "").split(" ").map(id => document.getElementById(id)?.textContent ?? "");
  await act(async () => draw());
  expect(confirm().getAttribute("aria-disabled")).toBe("true");
  expect(described()).toContain("Fill in the project");
  expect(host.querySelector("dialog footer")!.firstElementChild?.textContent).toBe("Fill in the project");
  await act(async () => draw(running("Working")));
  expect(confirm().getAttribute("aria-busy")).toBe("true");
  expect(host.querySelector("dialog footer")!.textContent).not.toContain("Fill in the project");
  render(null, host); host.remove();
});

it("hands off only the focus owned by a successful outcome Retry", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  let phase: "refused" | "retrying" | "retried" = "refused";
  let showField = true;
  let showConfirmation = true;
  let showCancel = true;
  const draw = () => render(<WorkSheet t={t} open title="Open app" close={{ placement: "footer", cancel: showCancel ? { label: "Cancel" } : undefined }}
    getReturnFocusTarget={() => null} onClose={() => {}}
    confirmation={{ visible: phase === "retried" && showConfirmation, label: "Open", activate: () => {} }}
    outcome={phase === "retried" ? undefined : { kind: "refused", message: "Could not read app options",
      action: { run: () => { phase = "retrying"; draw(); }, state: phase === "retrying" ? running("Reading") : undefined } }}>
    {phase === "retried" && showField ? <input aria-label="Name" /> : null}
  </WorkSheet>, host);
  const show = async (next: typeof phase) => { await act(async () => { phase = next; draw(); }); };
  const retry = () => host.querySelector<HTMLButtonElement>("[data-sheet-outcome] button")!;
  const press = async () => { await act(async () => { retry().focus(); retry().click(); }); };
  try {
    await show("refused");
    const button = retry();
    expect(button.textContent).toBe(t("action.retry"));
    await press();
    expect(button.getAttribute("aria-busy")).toBe("true");
    await show("refused");
    expect(retry()).toBe(button);
    expect(document.activeElement).toBe(button);
    await press();
    await show("retried");
    expect(document.activeElement).toBe(host.querySelector("input"));

    showField = false;
    await show("refused");
    await press();
    await show("retried");
    expect(document.activeElement).toBe(host.querySelector(".work-sheet-confirmation"));

    showConfirmation = false;
    await show("refused");
    await press();
    await show("retried");
    expect(document.activeElement).toBe(host.querySelector("[data-sheet-actions] button:not([hidden])"));

    showCancel = false;
    await show("refused");
    await press();
    await show("retried");
    const close = host.querySelector<HTMLButtonElement>("[data-sheet-head] button")!;
    expect(document.activeElement).toBe(close);

    showField = true;
    await show("refused");
    await press();
    const stillClose = host.querySelector<HTMLButtonElement>("[data-sheet-head] button")!;
    stillClose.focus();
    await show("retried");
    expect(document.activeElement).toBe(stillClose);
  } finally { render(null, host); host.remove(); }
});
