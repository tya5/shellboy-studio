// @vitest-environment happy-dom
// Studio #734 cut 3: the panes are fitted to the width left after the docked inspector, whether or not a Thread shows the
// inspector at that moment, so showing or hiding it can never refold the panes (no fold loop).
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

it("reserves the docked inspector's width, or its rail when collapsed, in the panes' fit", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true });
  const root = document.body.appendChild(document.createElement("div"));
  const tokens = document.head.appendChild(document.createElement("style"));
  tokens.textContent = ".conversation-columns{--size-right-panel:340px;--size-shell-rail:51px}";
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches(".conversation-columns") ? new DOMRect(0, 0, 1200, 700) : new DOMRect(0, 0, 0, 0);
  });
  const width = () => f.model.conversationProjection.value?.size.width;
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  try {
    await when(() => !!root.querySelector("[data-conversation-composer]"), () => render(<App context={context} />, root));
    act(() => { expect(f.model.conversationTabAct({ kind: "right", id: "child" })).toBe(true); });
    await when(() => width() === 860);
    await when(() => width() === 1149, () => { prefs.value = { ...prefs.value, panelCollapsed: true }; });
  } finally { act(() => render(null, root)); root.remove(); tokens.remove(); f.model.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
