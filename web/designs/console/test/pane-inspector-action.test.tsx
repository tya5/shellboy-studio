// @vitest-environment happy-dom
// Studio #734 cut 3: an inspector action inside a pane opens the inspector for that pane's Thread. It makes the pane
// current itself (a click alone, without a pointer-down or focus first), and from another view it changes nothing.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { details, summary } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

const held = (thread: string, excerpt: string) => [{ kind: "message", id: `${thread}-held`, message_id: `${thread}-held`, thread_id: thread, state: "held", excerpt }];

async function mount(two: boolean) {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, configure(db) {
    db.threads = { lead: summary("lead", { title: "Attendance" }), child: summary("child", { title: "Lunch order" }) };
    db.details.lead = details("lead", { title: "Attendance" });
    db.details.child = details("child", { title: "Lunch order" });
    db.work.lead = held("lead", "Count the attendees"); db.work.child = held("child", "Order twelve sandwiches");
    db.bodies["lead-held"] = "Count the attendees"; db.bodies["child-held"] = "Order twelve sandwiches";
  } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  // happy-dom has no layout: the Conversation slot is given a size so the two panes sit side by side.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches(".conversation-columns") ? new DOMRect(0, 0, 1400, 700) : new DOMRect(0, 0, 0, 0);
  });
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const pane = (id: string) => root.querySelector<HTMLElement>(`.convo[data-conversation-thread="${id}"]`);
  const composer = (id: string) => pane(id)?.querySelector("[data-conversation-composer]");
  const row = (id: string) => pane(id)!.querySelector<HTMLElement>('button[data-conversation-row="held"]')!;
  const inspector = () => root.querySelector(".conversation-inspector")?.textContent ?? "";
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  await when(() => !!composer("lead"), () => render(<App context={context} />, root));
  if (two) act(() => { expect(f.model.conversationTabAct({ kind: "right", id: "child" })).toBe(true); });
  await when(() => (!two || !!composer("child")) && row("lead")?.textContent?.includes("Count the attendees") === true);
  const stop = () => { act(() => render(null, root)); root.remove(); f.model.dispose(); vi.restoreAllMocks(); };
  return { f, root, when, pane, composer, row, inspector, click, stop };
}

it("opens Work for the pane whose held row was clicked, making that pane current", async () => {
  const m = await mount(true);
  try {
    for (const [pressed, shown, other] of [["lead", "Count the attendees", "Order twelve sandwiches"], ["child", "Order twelve sandwiches", "Count the attendees"]] as const) {
      act(() => m.f.model.setPanelTab("outputs"));
      await m.when(() => m.inspector().includes(shown), () => m.click(m.row(pressed)));
      expect(m.inspector()).not.toContain(other);
      expect(m.composer(pressed === "lead" ? "child" : "lead")).toBeTruthy();
    }
  } finally { m.stop(); }
});

const tab = (root: HTMLElement) => root.querySelector('.conversation-inspector [data-panel-tab][aria-selected="true"]')?.getAttribute("data-panel-tab");

it("changes neither the pane nor the inspector when a kept pane action runs from another view", async () => {
  const m = await mount(true);
  try {
    await m.when(() => tab(m.root) === "outputs", () => m.f.model.setPanelTab("outputs"));
    // The held row of the current pane, kept while the person goes to another view.
    const kept = m.row("child");
    const panes = () => [...m.root.querySelectorAll(".convo[data-conversation-thread]")].map(node => [node.getAttribute("data-conversation-thread"), node.getAttribute("data-conversation-panel")]);
    const before = panes();
    expect(before).toEqual([["lead", "absent"], ["child", "docked"]]);
    await m.when(() => !m.pane("child"), () => m.f.model.navigate({ view: "branches" }));
    act(() => { m.click(kept); });
    // Back to the bare Conversation address: the arrangement decides which Thread is current.
    await m.when(() => !!m.composer("lead") && !!m.composer("child") && !!tab(m.root), () => m.f.model.navigate({ view: "conversation" }));
    expect(panes()).toEqual(before);
    expect(tab(m.root)).toBe("outputs");
  } finally { m.stop(); }
});

it("changes nothing when the one pane's kept action runs from another view", async () => {
  const m = await mount(false);
  try {
    const kept = m.row("lead");
    await m.when(() => !m.pane("lead"), () => m.f.model.navigate({ view: "branches" }));
    // Leaving the Conversation resets its inspector; the tab chosen here is what the kept action must not change.
    act(() => m.f.model.setPanelTab("outputs"));
    act(() => { m.click(kept); });
    expect(m.f.model.panelTab.peek()).toBe("outputs");
    expect(m.f.model.route.peek().view).toBe("branches");
  } finally { m.stop(); }
});
