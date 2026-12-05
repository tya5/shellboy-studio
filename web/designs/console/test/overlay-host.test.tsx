// @vitest-environment happy-dom
import "../system/components.css";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
// @ts-expect-error Vitest reads the system CSS with Node; web types intentionally exclude Node.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { OverlayHost } from "../system/components/OverlayHost";
import { Menu } from "../system/components/Menu";
import { WorkSheet } from "../system/components/WorkSheet";
import { Picker } from "../system/components/Picker";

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
      {open ? <WorkSheet open title="Outer editor" close={{ label: "Close" }} getReturnFocusTarget={() => element("outer-trigger")} onClose={() => setOpen(false)}>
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
    await act(async () => menu.click());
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
    return <OverlayHost><Picker title="Choose parent" cancelLabel="Cancel" chooseLabel="Choose" ghostCancel
      onChoose={() => setPreview(true)} onClose={() => {}} returnFocus={() => null} results={<button>Candidate</button>} choice="Candidate"
      preview={preview ? { body: <p>Under Candidate</p>, actions: <button onClick={() => commits++}>Move</button> } : undefined} /></OverlayHost>;
  }
  try {
    await act(async () => render(<Fixture />, base));
    const dialog = base.querySelector<HTMLDialogElement>("dialog[open]")!;
    const choose = [...dialog.querySelectorAll("button")].find(button => button.textContent === "Choose")!;
    await act(async () => choose.click());
    expect(base.querySelector("dialog[open]")).toBe(dialog);
    expect(dialog.hasAttribute("data-picker-preview")).toBe(true);
    expect(dialog.textContent).toContain("Under Candidate");
    expect(dialog.querySelector("[data-picker-layout]")).toBeNull();
    expect(commits).toBe(0);
  } finally { await act(async () => render(null, base)); base.remove(); }
});

it("reserves the full Field outline in both shared modal scrollports", () => {
  const read = (path: string) => readFileSync(`designs/console/system/${path}`, "utf8");
  const [, width, offset] = read("components/Field/style.css").match(/\.form-field-root:focus-within\{outline:(\d+)px[^;]+;outline-offset:(\d+)px/) ?? [];
  const [, gutter] = read("components/WorkSheet/style.css").match(/\.work-sheet-body, \.work-sheet \[data-picker-layout\] > \* \{ padding:var\(--(space-\d+)\)/) ?? [];
  expect(Number(width) + Number(offset)).toBeGreaterThan(0);
  for (const theme of ["console", "light", "terminal"]) {
    const values = [...read(`tokens/${theme}.css`).matchAll(new RegExp(`--${gutter}:\\s*(\\d+)px`, "g"))];
    expect(values.length).toBeGreaterThan(0);
    for (const [, pixels] of values) expect(Number(pixels)).toBeGreaterThanOrEqual(Number(width) + Number(offset));
  }
});
