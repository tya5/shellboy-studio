// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { fixtureModel, fixturePendingAdapter } from "../../../ui-core/test/fixture";
import { invokeCommand, loadPrefs, type DesignContext } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { SettingsView } from "../screens/SettingsView";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { OverlayHost } from "../system/components/OverlayHost";

it("looks up a pressed default without leaving Settings or toggling the sidebar", async () => {
  const { model } = await fixtureModel({ route: "settings", section: "shortcuts", ownerResponds: () => true });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS));
  const context: DesignContext = { model, prefs, designs: DESIGNS, submitToken: async () => true,
    updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; } };
  const t = model.t.value;
  const press = (field: HTMLInputElement, key: string, modifiers: KeyboardEventInit = {}) =>
    field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }));
  const mount = (apps: boolean) => render(<OverlayHost><SectionLayoutContext.Provider value={{ ...context, narrow: false, t }}><SettingsView context={context} shortcutAvailability={{ apps, sidebar: true }} /></SectionLayoutContext.Provider></OverlayHost>, root);
  try {
    act(() => mount(false));
    const field = root.querySelector<HTMLInputElement>(`input[aria-label="${t("shortcuts.capture")}"]`)!;
    const row = (name: string) => [...root.querySelectorAll("dt")].find(term => term.textContent?.startsWith(name))?.parentElement;
    expect(row(t("view.apps"))?.textContent).toContain(t("shortcuts.unavailable"));
    const toggle = t("commands.nav");
    const ready = domPublication(root, () => field.value === "Cmd/Ctrl+B" && !!row(toggle) && !row(t("view.apps")));
    try { act(() => { field.focus(); press(field, "b", { ctrlKey: true }); }); await ready.promise; } finally { ready.dispose(); }
    expect(prefs.value.navCollapsed).not.toBe(true);
    act(() => { press(field, "Escape"); });
    expect(document.activeElement).not.toBe(field);
    expect(row(t("commands.history"))?.textContent).toContain("Escape");
    expect([...root.querySelectorAll("h2")].some(heading => heading.textContent === t("set.section.shortcuts"))).toBe(true);
  } finally { act(() => render(null, root)); root.remove(); model.dispose(); }
});

it("opens waiting Inbox questions in list order and stops at the last one", async () => {
  const { model } = await fixtureModel({ route: "conversation", pending: fixturePendingAdapter(), ownerResponds: () => true });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS));
  const context: DesignContext = { model, prefs, designs: DESIGNS, updatePrefs: () => {}, submitToken: async () => true };
  const run = () => invokeCommand("request.open-next", { openNext: () => model.openNextQuestion() });
  const select = async (excerpt: string) => {
    const ready = domPublication(root, () => root.querySelector(".qdetail")?.textContent?.includes(excerpt) === true);
    try { act(() => { expect(run()).toBe(true); }); await ready.promise; } finally { ready.dispose(); }
  };
  try {
    act(() => render(<App context={context} />, root));
    await select("company A or B");
    await select("drafted 3 replies");
    expect(run()).toBe(false);
  } finally { act(() => render(null, root)); root.remove(); model.dispose(); }
});
