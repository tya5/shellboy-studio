// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { ShellboyData, WebSocketTransport } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";

import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { AppModel, noPending, Preferences, type AnalyticsSection, type DesignContext, type Lang, type Route } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { OverlayHost } from "../system/components/OverlayHost";
import { Analytics } from "../screens/Analytics";
import { AppsHost } from "../screens/Apps";
import { SettingsView } from "../screens/SettingsView";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const screens = { apps: AppsHost, settings: ({ context }: { context: DesignContext }) => <SettingsView context={context} shortcutAvailability={{ offered: new Set(), sidebar: false, conversation: false, panel: false }} />, analytics: Analytics };
type MenuView = keyof typeof screens;

function mount(lang: Lang = "en") {
  const host = document.body.appendChild(document.createElement("div"));
  let saved = JSON.stringify({ sectionNavCollapsed: { apps: true, settings: false, analytics: "true" } });
  const store = { read: () => saved, write: (value: string) => { saved = value; } };
  let preferences = new Preferences(store, DESIGNS);
  const transport = new WebSocketTransport({ url: "ws://unused.invalid", createSocket() { throw new Error("Section menus must not connect"); } });
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, connect: () => transport, retainedBudget: new RetainedBudget() });
  const model = new AppModel({ data, pending: noPending, scheduler: idleScheduler });
  model.lang.value = lang;
  const context: DesignContext = { model, get prefs() { return preferences.value; }, designs: DESIGNS, submitToken: async () => true,
    updatePrefs: change => preferences.update(change) };
  const t = model.t.peek();
  const show = (view: MenuView, narrow = false, route: Route = { view }) => {
    const Screen = screens[view];
    act(() => {
      model.applyRoute(route);
      render(<OverlayHost><SectionLayoutContext.Provider value={{ ...context, narrow, t }}>
        <Screen context={context} />
      </SectionLayoutContext.Provider></OverlayHost>, host);
    });
  };
  const button = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].find(node => buttonAccessibleName(node) === label);
  const toggle = (expanded: boolean) => {
    const control = button(host, t(expanded ? "sections.collapse" : "sections.expand"));
    expect(control?.getAttribute("aria-expanded")).toBe(String(expanded));
    return control!;
  };
  const link = (root: ParentNode, view: MenuView) => {
    const label = t(view === "settings" ? "set.title" : `view.${view}`);
    return root.querySelector(`nav[aria-label="${label}"] a[aria-current="page"]`);
  };
  const restore = () => { act(() => render(null, host)); preferences = new Preferences(store, DESIGNS); };
  return { host, model, t, show, button, toggle, link, restore, close: () => { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); } };
}

it.each(["apps", "settings", "analytics"] as const)("toggles and restores the %s menu independently", view => {
  const m = mount();
  const other = view === "apps" ? "settings" : "apps";
  const initiallyExpanded = view !== "apps";
  const expectMenu = (visibleView: MenuView, expanded: boolean) => {
    expect(Boolean(m.link(m.host, visibleView))).toBe(expanded);
    return m.toggle(expanded);
  };
  try {
    m.show(view);
    act(() => expectMenu(view, initiallyExpanded).click());
    expectMenu(view, !initiallyExpanded);
    m.restore();
    m.show(other);
    expectMenu(other, other === "settings");
    m.show(view);
    act(() => expectMenu(view, !initiallyExpanded).click());
    expectMenu(view, initiallyExpanded);
  } finally { m.close(); }
});

it.each(["apps", "settings", "analytics"] as const)("opens and closes the %s phone sheet without changing its saved desktop menu", view => {
  const m = mount();
  try {
    m.show(view, true);
    const opener = m.toggle(false);
    const toolbar = m.host.querySelector(view === "apps" ? ".apps-list > .head" : ".page-header-top");
    expect(toolbar?.firstElementChild).toBe(opener);
    expect(m.host.querySelector(".subview-nav")).toBeNull();
    act(() => opener.click());
    m.toggle(true);
    const dialog = m.host.querySelector("dialog[open]");
    expect(dialog).not.toBeNull();
    expect(m.link(dialog!, view)).not.toBeNull();
    act(() => m.button(dialog!, m.t("common.close"))!.click());
    expect(m.host.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement).toBe(m.toggle(false));
    m.restore();
    m.show(view);
    expect(Boolean(m.link(m.host, view))).toBe(view !== "apps");
  } finally { m.close(); }
});


it("keeps the app frame mounted while moving the shared opener between toolbars", () => {
  const m = mount();
  const { model, host } = m;
  try {
    model.apps.tabs.value = [{ id: 1, name: "board", query: "", title: "Board", params: {}, labels: [], url: "/fixture-app.html", session: "fixture",
      thread: undefined, threadTitle: undefined, threadState: "unbound", errors: [], send: { kind: "idle" } }];
    const open = { view: "apps", appName: "board", appQuery: "" } as const;
    m.show("apps", true, open);
    const toolbar = host.querySelector(".apps-toolbar")!;
    const opener = m.toggle(false);
    expect(toolbar.contains(opener)).toBe(true);
    expect(opener.compareDocumentPosition(toolbar.querySelector("strong")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const frame = host.querySelector("iframe");
    expect(frame).not.toBeNull();
    m.show("apps", true);
    expect(host.querySelector(".apps-list > .head")?.firstElementChild).toBe(m.toggle(false));
    expect(host.querySelector("iframe.off")).toBe(frame);
    m.show("apps", false, open);
    expect(host.querySelector(".subview-nav button")).not.toBeNull();
    expect(host.querySelector("iframe:not(.off)")).toBe(frame);
  } finally { m.close(); }
});

it("puts the Settings Instructions opener outside the inset card", () => {
  const m = mount();
  try {
    m.show("settings", true, { view: "settings", section: "instructions" });
    const card = m.host.querySelector(".subview-main .sect");
    const opener = m.toggle(false);
    expect(card).not.toBeNull();
    expect(card?.contains(opener)).toBe(false);
    expect(m.host.querySelector(".subview-main .page-header-top")?.firstElementChild).toBe(opener);
    m.show("settings", false, { view: "settings", section: "instructions" });
    expect(m.host.querySelector(".subview-main .sect")).toBe(card);
    expect(card?.querySelector("h3")?.textContent).toBe(m.t("instructions.title"));
  } finally { m.close(); }
});


it.each([
  { lang: "en", narrow: false, headings: ["Usage", "Resources"] },
  { lang: "en", narrow: true, headings: ["Usage", "Resources"] },
  { lang: "ja", narrow: false, headings: ["使用量", "資源"] },
  { lang: "ja", narrow: true, headings: ["使用量", "資源"] },
] as const)("groups Analytics sections in order (locale: $lang, phone: $narrow)", ({ lang, narrow, headings }) => {
  const m = mount(lang);
  try {
    m.show("analytics", narrow);
    if (narrow) act(() => m.toggle(false).click());
    const root = narrow ? m.host.querySelector("dialog[open]") : m.host;
    const nav = root?.querySelector(`nav[aria-label="${m.t("view.analytics")}"]`);
    expect(nav).toBeTruthy();
    const groups = [...nav!.querySelectorAll("[aria-label]")];
    const usage = groups.find(group => group.getAttribute("aria-label") === headings[0]);
    const resources = groups.find(group => group.getAttribute("aria-label") === headings[1]);
    const checkGroup = (group: Element | undefined, heading: string, sections: readonly AnalyticsSection[]) => {
      expect(group?.textContent).toContain(heading);
      const links = [...group!.querySelectorAll("a[href]")];
      let previous = -1;
      for (const section of sections) {
        const index = links.findIndex(link => link.getAttribute("href") === `#/analytics/${section}` && link.textContent === m.t(`ana.section.${section}`));
        expect(index).toBeGreaterThan(previous);
        previous = index;
      }
    };
    checkGroup(usage, headings[0], ["overview", "tokens", "compaction", "threads"]);
    checkGroup(resources, headings[1], ["storage", "memory", "index"]);
    expect(groups.indexOf(usage!)).toBeLessThan(groups.indexOf(resources!));
    expect(m.link(root!, "analytics")?.getAttribute("href")).toBe("#/analytics/overview");
  } finally { m.close(); }
});
