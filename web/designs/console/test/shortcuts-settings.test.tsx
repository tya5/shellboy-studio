// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { loadPrefs, type DesignContext } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

it.each([1440, 390])("looks up a pressed default in the App at %d px without dispatching it", async width => {
  const { model } = await fixtureModel({ route: "settings", section: "shortcuts", ownerResponds: () => true });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS));
  const context: DesignContext = { model, prefs, designs: DESIGNS, submitToken: async () => true,
    updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; } };
  const viewport = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  const t = model.t.value;
  const press = (target: EventTarget, key: string, ctrlKey = false) =>
    target.dispatchEvent(new KeyboardEvent("keydown", { key, code: key === "b" ? "KeyV" : key, ctrlKey, bubbles: true, cancelable: true }));
  const when = async (published: () => boolean, action: () => void) => {
    const ready = domPublication(root, published);
    try { act(action); await ready.promise; } finally { ready.dispose(); }
  };
  try {
    act(() => render(<App context={context} />, root));
    const field = root.querySelector<HTMLInputElement>(`input[aria-label="${t("shortcuts.capture")}"]`)!;
    const row = (name: string) => [...root.querySelectorAll("dt")].find(term => term.textContent?.startsWith(name))?.parentElement;
    const sidebar = t("commands.nav");
    const toggle = (label: string) => root.querySelector(`button[aria-label="${label}"]`);
    expect(row(sidebar)?.textContent).toContain(t(width === 390 ? "shortcuts.unavailable" : "shortcuts.default"));
    expect(row(t("commands.panel"))?.textContent).toContain(t("shortcuts.default"));
    expect(row(t("commands.history"))?.textContent).toContain(t("shortcuts.default"));
    await when(() => field.value === "Ctrl+B" && !!row(sidebar) && !row(t("view.apps")), () => {
      field.focus(); press(field, "b", true);
    });
    if (width === 1440) expect(toggle(t("nav.collapse"))).not.toBeNull();
    await when(() => row(t("commands.history"))?.textContent?.includes("Escape") === true, () => { press(field, "Escape"); });
    expect(document.activeElement).not.toBe(field);
    if (width === 1440) {
      await when(() => !!toggle(t("nav.expand")), () => { press(document.activeElement!, "b", true); });
    }
  } finally { act(() => render(null, root)); root.remove(); viewport.mockRestore(); model.dispose(); }
});
