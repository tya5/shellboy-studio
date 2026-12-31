// @vitest-environment happy-dom
// Studio #734 cut 3: the docked inspector's place is one shell fact, taken from where the conversation docks it. The
// sidebar, the inspector and the panes are drawn from it whether or not the inspector shows a Thread, so a drag of its
// edge moves the panes with it and a Thread arriving moves nothing. An inspector action opens for the pane it came from.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { details, summary, type CallFrame, type FakeOwnerDb } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

const SLOT = 1400;
const opens = (id: string) => (call: CallFrame) => (call.args as { thread_id?: string }).thread_id === id;

async function mount(prefs: Partial<Prefs>, configure?: (db: FakeOwnerDb) => void, held?: (call: CallFrame) => boolean) {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: call => !(call.command === "thread.get" && held?.(call)), configure(db) {
    db.threads = { lead: summary("lead", { title: "Attendance" }), child: summary("child", { title: "Lunch order" }) };
    db.details.lead = details("lead", { title: "Attendance" });
    db.details.child = details("child", { title: "Lunch order" });
    configure?.(db);
  } });
  const root = document.body.appendChild(document.createElement("div"));
  const saved = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 }, ...prefs });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs: saved, updatePrefs: update => { saved.value = { ...saved.value, ...update(saved.value) }; }, submitToken: async () => true };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches(".conversation-columns") ? new DOMRect(0, 0, SLOT, 700) : new DOMRect(0, 0, 0, 0);
  });
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const pane = (id: string) => root.querySelector<HTMLElement>(`.convo[data-conversation-thread="${id}"]`);
  const composer = (id: string) => pane(id)?.querySelector("[data-conversation-composer]");
  /** A Thread's open answered as Core would. */
  const answer = (call: CallFrame) => { const result = f.db.answer(call); if (result.ok) f.t.ok(call.id, result.result); };
  const stop = () => { act(() => render(null, root)); root.remove(); f.model.dispose(); vi.restoreAllMocks(); };
  return { f, root, prefs: saved, context, when, pane, composer, answer, stop };
}

it("keeps the split beside the docked inspector through a drag of its edge, its rail, and a current Thread still opening", async () => {
  // A theme whose rail is not the built-in one.
  const theme = document.head.appendChild(document.createElement("style"));
  theme.textContent = ".shell{--size-shell-rail:56px}";
  const m = await mount({ rightPanelWidth: 340 });
  const { root, pane, when } = m;
  /** Where each pane and the line between them are drawn. */
  const split = () => [pane("lead"), pane("child"), root.querySelector<HTMLElement>("[role=separator][data-edge=column]")]
    .map(node => node && [node.style.left, node.style.width].join(" "));
  const paneEnd = () => Math.max(...["lead", "child"].map(id => parseFloat(pane(id)?.style.left ?? "") + parseFloat(pane(id)?.style.width ?? "")));
  /** What the docked inspector takes as drawn: its width, or the rail while collapsed. */
  const shell = () => root.querySelector<HTMLElement>(".shell")!;
  const dock = () => parseFloat(root.querySelector(".details.details-collapsed")
    ? getComputedStyle(shell()).getPropertyValue("--size-shell-rail") : shell().style.getPropertyValue("--size-right-panel"));
  const meets = () => paneEnd() + dock() === SLOT;
  const pointer = (type: string, clientX: number) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true, button: 0, clientX });
  try {
    await when(() => !!m.composer("lead"), () => render(<App context={m.context} />, root));
    // The second pane opens on the right and becomes current; its Thread is still opening, so the inspector has none.
    const opening = m.f.t.request("thread.get", opens("child"));
    act(() => { expect(m.f.model.conversationTabAct({ kind: "right", id: "child" })).toBe(true); });
    const call = await opening;
    await when(() => !!pane("child")?.style.width && meets());
    expect(m.composer("child")).toBeFalsy();
    const before = split();
    // Its Thread arrives: the inspector shows it and the split stays where it was.
    await when(() => !!m.composer("child"), () => m.answer(call));
    expect(split()).toEqual(before);

    // Dragging the inspector's edge moves the panes with it before the release, and the release keeps them there.
    const separator = root.querySelector<HTMLElement>("[role=separator][data-edge=right]")!;
    separator.setPointerCapture = () => {};
    separator.hasPointerCapture = () => true;
    separator.releasePointerCapture = () => {};
    act(() => { separator.dispatchEvent(pointer("pointerdown", 900)); });
    await when(() => dock() === 380 && meets(), () => { separator.dispatchEvent(pointer("pointermove", 860)); });
    const dragged = split();
    expect(dragged).not.toEqual(before);
    await when(() => separator.getAttribute("aria-valuenow") === "380", () => { separator.dispatchEvent(pointer("pointerup", 860)); });
    expect(meets()).toBe(true);
    expect(split()).toEqual(dragged);

    // Collapsed to its rail, the panes take the rest; expanded again, they return to where they were.
    await when(() => meets() && split().join() !== dragged.join(), () => { m.prefs.value = { ...m.prefs.value, panelCollapsed: true }; });
    await when(() => split().join() === dragged.join(), () => { m.prefs.value = { ...m.prefs.value, panelCollapsed: false }; });
    expect(meets()).toBe(true);
  } finally { m.stop(); theme.remove(); }
});

it("draws the sidebar and the inspector the same while a Thread opens in the one pane and once it is shown", async () => {
  const m = await mount({ sidebarWidth: 700, rightPanelWidth: 340 }, undefined, opens("child"));
  const app = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("app") ? 1400 : 0; });
  const drawn = () => { const shell = m.root.querySelector<HTMLElement>(".shell"); return ["--size-sidebar", "--size-right-panel"].map(name => shell?.style.getPropertyValue(name)); };
  try {
    await m.when(() => !!m.composer("lead"), () => render(<App context={m.context} />, m.root));
    const before = drawn();
    // A tab of the same pane shows a Thread still opening: the inspector has no Thread to show.
    await m.when(() => !!m.pane("child"), () => { expect(m.f.model.conversationTabAct({ kind: "place", id: "child" })).toBe(true); });
    expect(m.composer("child")).toBeFalsy();
    expect(drawn()).toEqual(before);
    await m.when(() => !!m.composer("child"), () => m.answer(m.f.t.calls("thread.get").find(opens("child"))!));
    expect(drawn()).toEqual(before);
  } finally { app.mockRestore(); m.stop(); }
});

it("opens Work for the pane whose held row was clicked, making that pane current", async () => {
  const held = (thread: string, excerpt: string) => [{ kind: "message", id: `${thread}-held`, message_id: `${thread}-held`, thread_id: thread, state: "held", excerpt }];
  const m = await mount({}, db => {
    db.work.lead = held("lead", "Count the attendees"); db.work.child = held("child", "Order twelve sandwiches");
    db.bodies["lead-held"] = "Count the attendees"; db.bodies["child-held"] = "Order twelve sandwiches";
  });
  const inspector = () => m.root.querySelector(".conversation-inspector")?.textContent ?? "";
  const row = (id: string) => m.pane(id)!.querySelector<HTMLElement>('button[data-conversation-row="held"]')!;
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  try {
    await m.when(() => !!m.composer("lead"), () => render(<App context={m.context} />, m.root));
    act(() => { expect(m.f.model.conversationTabAct({ kind: "right", id: "child" })).toBe(true); });
    await m.when(() => !!m.composer("child") && row("lead")?.textContent?.includes("Count the attendees") === true);
    for (const [pressed, shown, other] of [["lead", "Count the attendees", "Order twelve sandwiches"], ["child", "Order twelve sandwiches", "Count the attendees"]] as const) {
      act(() => m.f.model.setPanelTab("outputs"));
      await m.when(() => inspector().includes(shown), () => click(row(pressed)));
      expect(inspector()).not.toContain(other);
      expect(m.composer(pressed === "lead" ? "child" : "lead")).toBeTruthy();
    }
    // An action whose pane no longer shows its Thread changes nothing.
    const arrangement = m.f.model.arrangement.peek();
    const leadPane = m.f.model.conversationProjection.peek()!.panes.find(rect => rect.selected.selected === "lead")!.selected.key;
    expect(m.f.model.currentFromPane(leadPane, "child")).toBe(false);
    expect(m.f.model.arrangement.peek()).toBe(arrangement);
  } finally { m.stop(); }
});
