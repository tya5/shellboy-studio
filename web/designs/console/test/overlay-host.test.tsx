// @vitest-environment happy-dom
import "../system/components.css";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { OverlayHost } from "../system/components/OverlayHost";
import { Menu } from "../system/components/Menu";
import { WorkSheet } from "../system/components/WorkSheet";
import { Picker } from "../system/components/Picker";
import { translator } from "../../../ui-core/src/i18n";
const t = translator("en");

it("owns the root and modal menu slots and dismisses only the active layer", async () => {
  const base = document.createElement("div");
  document.body.append(base);
  function Fixture() {
    const [open, setOpen] = useState(false);
    const [outerMenu, setOuterMenu] = useState(false);
    const [innerMenu, setInnerMenu] = useState(false);
    const element = (id: string) => document.getElementById(id);
    return <OverlayHost><button id="outer-trigger" onClick={() => setOuterMenu(true)}>Commands</button>
      <Menu open={outerMenu} anchor={element("outer-trigger")} id="outer-menu" labelledBy="outer-trigger" onClose={() => setOuterMenu(false)} entries={[
        { key: "edit", icon: "thread.rename", label: "Edit", modalHandoff: true, onSelect: () => setOpen(true) },
      ]} />
      {open ? <WorkSheet t={t} open title="Outer editor" close={{}} getReturnFocusTarget={() => element("outer-trigger")} onClose={() => setOpen(false)}>
        <button id="inner-trigger" onClick={() => setInnerMenu(true)}>Child commands</button>
        <Menu open={innerMenu} anchor={element("inner-trigger")} id="inner-menu" labelledBy="inner-trigger" onClose={() => setInnerMenu(false)} entries={[
          { key: "read", icon: "thread.rename", label: "Read" },
        ]} />
      </WorkSheet> : null}</OverlayHost>;
  }
  try {
    await act(async () => render(<Fixture />, base));
    const outer = base.querySelector<HTMLButtonElement>("#outer-trigger")!;
    await act(async () => outer.click());
    const root = base.querySelector("[data-overlay-root]")!;
    const menu = root.querySelector<HTMLElement>('#outer-menu [role="menuitem"]')!;
    expect(menu.closest(".popover-panel")?.parentElement).toBe(root);
    const early = vi.fn();
    outer.addEventListener("focus", early);
    await act(async () => menu.click());
    // A command that opens an editor gives its trigger no focus ahead of the editor (#595).
    expect(early).not.toHaveBeenCalled();
    expect(root.querySelector("#outer-menu")).toBeNull();
    const dialog = root.querySelector<HTMLDialogElement>("dialog[open]")!;
    const inner = dialog.querySelector<HTMLButtonElement>("#inner-trigger")!;
    await act(async () => inner.click());
    const child = dialog.querySelector<HTMLElement>('[data-overlay-slot] #inner-menu [role="menuitem"]')!;
    child.focus();
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { child.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector("#inner-menu")).toBeNull();
    expect(document.activeElement).toBe(inner);
    await act(async () => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(root.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(outer);
  } finally { await act(async () => render(null, base)); base.remove(); }
});

it("advances Picker in place without remounting the modal", async () => {
  const base = document.createElement("div");
  document.body.append(base);
  let commits = 0;
  function Fixture() {
    const [preview, setPreview] = useState(false);
    return <OverlayHost><Picker title="Choose parent" t={t} cancel={{ label: "Cancel" }} chooseLabel="Choose"
      onChoose={() => setPreview(true)} onClose={() => {}} returnFocus={() => null} results={<button>Candidate</button>} choice="Candidate"
      preview={preview ? { body: <p>Under Candidate</p>, actions: <button onClick={() => commits++}>Move</button> } : undefined} /></OverlayHost>;
  }
  try {
    await act(async () => render(<Fixture />, base));
    const dialog = base.querySelector<HTMLDialogElement>("dialog[open]")!;
    const button = (label: string) => [...dialog.querySelectorAll("button")].find(node => node.textContent === label);
    expect(button("Candidate")).toBeDefined();
    const choose = button("Choose")!;
    await act(async () => choose.click());
    expect(base.querySelector("dialog[open]")).toBe(dialog);
    expect(button("Candidate")).toBeUndefined();
    expect(button("Move")?.disabled).toBe(false);
    expect(dialog.textContent).toContain("Under Candidate");
    expect(commits).toBe(0);
  } finally { await act(async () => render(null, base)); base.remove(); }
});

it("does not let a root menu consume Escape from a modal without a child", async () => {
  const base = document.body.appendChild(document.createElement("div"));
  function Fixture() {
    const [menu, setMenu] = useState(false);
    const [modal, setModal] = useState(false);
    const opener = () => base.querySelector<HTMLButtonElement>("#commands");
    return <OverlayHost>
      <button id="commands" onClick={() => setMenu(true)}>Commands</button>
      <Menu open={menu} anchor={opener()} id="commands-menu" labelledBy="commands" onClose={() => setMenu(false)} entries={[
        { key: "open", label: "Open sheet", icon: "thread.rename", keepOpen: true, onSelect: () => setModal(true) },
      ]} />
      {modal && <WorkSheet t={t} open title="Sheet" close={{}} onClose={() => setModal(false)} getReturnFocusTarget={opener}>
        <input aria-label="Name" />
      </WorkSheet>}
    </OverlayHost>;
  }
  try {
    await act(async () => render(<Fixture />, base));
    await act(async () => base.querySelector<HTMLButtonElement>("#commands")!.click());
    await act(async () => base.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    const dialog = base.querySelector<HTMLDialogElement>("dialog[open]")!;
    const field = dialog.querySelector("input")!;
    field.focus();
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
    expect(base.querySelector("#commands-menu")).not.toBeNull();
    // happy-dom does not produce native dialog cancel from synthetic Escape.
    await act(async () => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(base.querySelector("dialog[open]")).toBeNull();
    expect(base.querySelector("#commands-menu")).not.toBeNull();
  } finally { await act(async () => render(null, base)); base.remove(); }
});
