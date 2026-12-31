// @vitest-environment happy-dom
// Studio #734 cut 3: the panes end where the docked inspector begins. The shell's one width fact (the dragged or saved
// width, or the rail) places both, so a drag moves them together and the split stays put while the inspector has no
// Thread to show and when it has one again.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { details, settle, summary } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

const SLOT = 1400;

it("keeps the split beside the docked inspector through a drag of its edge, its rail, and a current Thread still opening", async () => {
  let holdChild = true;
  const f = await fixtureModel({ route: "conversation", threadId: "lead",
    ownerResponds: call => !(holdChild && call.command === "thread.get" && (call.args as { thread_id?: string }).thread_id === "child"),
    configure(db) {
      db.threads = { lead: summary("lead", { title: "Attendance" }), child: summary("child", { title: "Lunch order" }) };
      db.details.lead = details("lead", { title: "Attendance" });
      db.details.child = details("child", { title: "Lunch order" });
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, rightPanelWidth: 340, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches(".conversation-columns") ? new DOMRect(0, 0, SLOT, 700) : new DOMRect(0, 0, 0, 0);
  });
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const pane = (id: string) => root.querySelector<HTMLElement>(`.convo[data-conversation-thread="${id}"]`);
  /** Where each pane and the line between them are drawn. */
  const split = () => [pane("lead"), pane("child"), root.querySelector<HTMLElement>("[role=separator][data-edge=column]")]
    .map(node => node && [node.style.left, node.style.width].join(" "));
  const paneEnd = () => Math.max(...["lead", "child"].map(id => parseFloat(pane(id)?.style.left ?? "") + parseFloat(pane(id)?.style.width ?? "")));
  /** What the docked inspector takes as drawn: its width, or the rail while collapsed. */
  const dock = () => prefs.value.panelCollapsed ? 51 : parseFloat(root.querySelector<HTMLElement>(".shell")!.style.getPropertyValue("--size-right-panel"));
  const meets = () => paneEnd() + dock() === SLOT;
  const edge = () => root.querySelector<HTMLElement>('[role=separator][data-edge=right]');
  const pointer = (type: string, clientX: number) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX });
  const inspectorThread = () => root.querySelector(".conversation-inspector")?.getAttribute("data-conversation-panel");
  try {
    await when(() => !!root.querySelector("[data-conversation-composer]"), () => render(<App context={context} />, root));
    // The second pane opens on the right; its Thread is still opening, so the inspector has no Thread of it to show.
    act(() => { expect(f.model.conversationTabAct({ kind: "right", id: "child" })).toBe(true); });
    await when(() => !!pane("child")?.style.width && meets());
    expect(pane("child")!.querySelector("[data-conversation-composer]")).toBeNull();
    const opening = split();
    // Its Thread arrives: the inspector shows it and the split stays where it was.
    holdChild = false;
    await settle(f.t, f.db);
    await when(() => !!pane("child")!.querySelector("[data-conversation-composer]"));
    expect(inspectorThread()).toBe("docked");
    expect(split()).toEqual(opening);

    // Dragging the inspector's edge moves the panes with it before the release, and the release keeps them there.
    const separator = edge()!;
    separator.setPointerCapture = () => {};
    separator.hasPointerCapture = () => true;
    separator.releasePointerCapture = () => {};
    act(() => { separator.dispatchEvent(pointer("pointerdown", 900)); });
    await when(() => dock() === 380 && meets(), () => { separator.dispatchEvent(pointer("pointermove", 860)); });
    expect(prefs.value.rightPanelWidth).toBe(340);
    const dragged = split();
    expect(dragged).not.toEqual(opening);
    await when(() => prefs.value.rightPanelWidth === 380, () => { separator.dispatchEvent(pointer("pointerup", 860)); });
    expect(meets()).toBe(true);
    expect(split()).toEqual(dragged);

    // Collapsed to its rail, the panes take the rest; expanded again, they return to where they were.
    await when(() => meets() && split().join() !== dragged.join(), () => { prefs.value = { ...prefs.value, panelCollapsed: true }; });
    await when(() => split().join() === dragged.join(), () => { prefs.value = { ...prefs.value, panelCollapsed: false }; });
    expect(meets()).toBe(true);
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); vi.restoreAllMocks(); }
});

it("opens the inspector for the pane whose status row was pressed, making that pane current first", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, configure(db) {
    db.threads = { lead: summary("lead", { title: "Attendance" }), child: summary("child", { title: "Lunch order" }) };
    db.details.lead = details("lead", { title: "Attendance" });
    db.details.child = details("child", { title: "Lunch order" });
  } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches(".conversation-columns") ? new DOMRect(0, 0, SLOT, 700) : new DOMRect(0, 0, 0, 0);
  });
  try {
    await when(() => !!root.querySelector("[data-conversation-composer]"), () => render(<App context={context} />, root));
    act(() => { expect(f.model.conversationTabAct({ kind: "right", id: "child" })).toBe(true); });
    const pane = (id: string) => root.querySelector<HTMLElement>(`.convo[data-conversation-thread="${id}"]`);
    const held = (id: string) => pane(id)!.querySelector<HTMLElement>('button[data-conversation-row="held"]');
    const press = (node: HTMLElement) => {
      node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true, button: 0 }));
      node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    };
    await settle(f.t, f.db);
    await when(() => !!pane("child")?.querySelector("[data-conversation-composer]") && !!held("lead") && !!held("child"));
    for (const [pressed, other] of [["lead", "child"], ["child", "lead"]] as const) {
      act(() => f.model.setPanelTab("outputs"));
      await when(() => pane(pressed)!.dataset.conversationPanel === "docked" && f.model.panelTab.value === "work", () => press(held(pressed)!));
      expect(pane(other)!.dataset.conversationPanel).toBe("absent");
      expect(pane(other)!.querySelector("[data-conversation-composer]")).not.toBeNull();
    }
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); vi.restoreAllMocks(); }
});
