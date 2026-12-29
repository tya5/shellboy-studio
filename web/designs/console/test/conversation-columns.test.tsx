// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { details, summary } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

it("opens right from a Thread menu, resizes, folds and restores, then merges without navigating", async () => {
  const writes: string[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true,
    onNavigate: (hash, _, mode) => writes.push(`${mode} ${hash}`), configure(db) {
      db.threads = { lead: summary("lead", { title: "Attendance" }), child: summary("child", { title: "Lunch order" }) };
      db.details.lead = details("lead", { title: "Attendance" });
      db.details.child = details("child", { title: "Lunch order" });
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: true, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const composer = (id: string) => root.querySelector(`[data-conversation-thread="${id}"] [data-conversation-composer]`);
  const line = () => root.querySelector<HTMLElement>('[role=separator][data-edge=column]');
  const trigger = (id = "child") => root.querySelector(`a[href="#/conversation/${id}"]`)?.closest('[data-thread-row]')?.querySelector<HTMLElement>('button[aria-haspopup=menu]');
  const item = (label: string) => [...root.querySelectorAll<HTMLElement>('[role=menuitem]')].find(row => row.textContent?.trim() === label);
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  try {
    f.model.setConversationWidth(1001);
    await when(() => !!composer("lead") && !!trigger(), () => render(<App context={context} />, root));
    const unchanged = composer("lead");
    await when(() => !!item("Open to the right"), () => { click(trigger()!); });
    await when(() => !!composer("child") && !!line(), () => { click(item("Open to the right")!); });
    expect(composer("lead")).toBe(unchanged);
    await when(() => !!composer("child")?.contains(document.activeElement));
    expect(writes).toEqual(["push #/conversation/child"]);
    const shown = Number(line()!.getAttribute("aria-valuenow"));
    await when(() => Number(line()?.getAttribute("aria-valuenow")) > shown, () => {
      line()!.focus();
      line()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    await when(() => !composer("lead") && !!composer("child") && !line(), () => f.model.setConversationWidth(820));
    const retained = composer("child");
    await when(() => !!composer("lead") && !!line(), () => f.model.setConversationWidth(1001));
    expect(composer("child")).toBe(retained);
    await when(() => !!item("Open to the right"), () => { click(trigger("lead")!); });
    await when(() => !line(), () => f.model.setConversationWidth(820));
    await when(() => !item("Open to the right"), () => { click(item("Open to the right")!); });
    expect(writes).toEqual(["push #/conversation/child"]);
    await when(() => !!line(), () => f.model.setConversationWidth(1001));
    await when(() => !!item("Return to one column"), () => { click(trigger()!); });
    await when(() => !line() && !composer("lead") && !!root.querySelector('[data-conversation-tab="lead"]'), () => { click(item("Return to one column")!); });
    expect(composer("child")).toBeTruthy();
    expect(writes).toEqual(["push #/conversation/child"]);
  } finally { act(() => render(null, root)); root.remove(); f.model.dispose(); }
});
