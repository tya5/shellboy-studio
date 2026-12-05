// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { loadPrefs, savePrefs, translator, type ViewName } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { OverlayHost } from "../system/components/OverlayHost";
import { SectionLayoutContext, SectionNav } from "../system/components/SectionNav";
import { buttonAccessibleName } from "./fixtures/accessible-name";

function mount() {
  const host = document.body.appendChild(document.createElement("div"));
  let saved = JSON.stringify({ sectionNavCollapsed: { apps: true, settings: false, analytics: "true", branches: true } });
  const store = { read: () => saved, write: (value: string) => { saved = value; } };
  const prefs = signal(loadPrefs(store, DESIGNS));
  const t = translator("en");
  const show = (view: ViewName, narrow = false) => act(() => render(<OverlayHost>
    <SectionLayoutContext.Provider value={{ narrow, t, prefs, setPrefs: patch => {
      prefs.value = { ...prefs.peek(), ...patch };
      savePrefs(store, prefs.peek());
    } }}>
      <SectionNav key={view} view={view} title={view} items={[{ key: "example", href: "#example", role: "nav.apps", label: "Example section", current: true }]} />
    </SectionLayoutContext.Provider>
  </OverlayHost>, host));
  const button = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].find(node => buttonAccessibleName(node) === label);
  const toggle = (expanded: boolean) => {
    const control = button(host, t(expanded ? "sections.collapse" : "sections.expand"));
    expect(control?.getAttribute("aria-expanded")).toBe(String(expanded));
    return control!;
  };
  const link = (root: ParentNode) => [...root.querySelectorAll('nav a[aria-current="page"]')].find(node => node.textContent === "Example section");
  const restore = () => { act(() => render(null, host)); prefs.value = loadPrefs(store, DESIGNS); };
  return { host, t, show, button, toggle, link, restore, close: () => { act(() => render(null, host)); host.remove(); } };
}

it.each(["apps", "settings", "analytics", "branches"] as const)("toggles and restores the %s menu independently", view => {
  const m = mount();
  const other = view === "apps" ? "settings" : "apps";
  const initiallyExpanded = view !== "apps" && view !== "branches";
  const expectMenu = (expanded: boolean) => {
    expect(Boolean(m.link(m.host))).toBe(expanded);
    return m.toggle(expanded);
  };
  try {
    m.show(view);
    act(() => expectMenu(initiallyExpanded).click());
    expectMenu(!initiallyExpanded);
    m.restore();
    m.show(other);
    expectMenu(other === "settings");
    m.show(view);
    act(() => expectMenu(!initiallyExpanded).click());
    expectMenu(initiallyExpanded);
  } finally { m.close(); }
});

it.each(["apps", "settings", "analytics"] as const)("opens and closes the %s phone sheet without changing its saved desktop menu", view => {
  const m = mount();
  try {
    m.show(view, true);
    act(() => m.toggle(false).click());
    m.toggle(true);
    const dialog = m.host.querySelector("dialog[open]");
    expect(dialog).not.toBeNull();
    expect(m.link(dialog!)).toBeDefined();
    act(() => m.button(dialog!, m.t("common.close"))!.click());
    expect(m.host.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement).toBe(m.toggle(false));
    m.restore();
    m.show(view);
    expect(Boolean(m.link(m.host))).toBe(view !== "apps");
  } finally { m.close(); }
});
