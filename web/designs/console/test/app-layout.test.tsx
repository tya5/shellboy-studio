// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import defaultLayout from "../layout/default.json";
import { createLayoutFiles } from "../../../app/layout-files";
import { admitConsoleLayout } from "../layout";
import { App } from "../screens/App";
import { AppearanceChoices } from "../screens/Appearance";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { publicConversationFixture } from "./conversation-fixture";

const custom = { ...defaultLayout, regions: { ...defaultLayout.regions,
  leftSidebar: [...defaultLayout.regions.leftSidebar].reverse(),
  rightSidebar: [{container: "tabs", children: [{part: "thread"}, {part: "decisions"}, {part: "activity"}]}],
} };

it.each(["console", "light", "terminal"])("uses one layout binding and keeps the theme on whole-file rejection and reset (%s)", async theme => {
  const fixture = await publicConversationFixture({nodes:[{node_id:"launch", kind:"user", excerpt:"Review the launch checklist"}]});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({theme}), write() {} }, DESIGNS));
  const setPrefs = (patch: Partial<typeof prefs.value>) => { prefs.value = {...prefs.value, ...patch}; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => setPrefs({layoutFile}), admitConsoleLayout);
  const settings = { model: fixture.model, prefs, designs: DESIGNS, setPrefs, layoutFiles, submitToken: async () => false };
  const revision = "a".repeat(64);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const apply = (source: unknown) => {
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(source), {headers: {etag: `"${revision}"`}}));
    return layoutFiles.select("work", revision);
  };
  const t = fixture.model.t.value;
  const defaultTabs = [t("panel.tab.decisions"), t("panel.tab.work"), t("panel.tab.thread")];
  const tabNames = () => [...host.querySelectorAll(`[role="tablist"][aria-label="${t("panel.title")}"] [role="tab"]`)]
    .map(tab => tab.getAttribute("aria-label") ?? tab.textContent?.trim());
  const searchPrecedesThreads = () => {
    const sidebar = host.querySelector(`aside[aria-label="${t("threads.title")}"]`)!;
    const search = sidebar.querySelector(`input[aria-label="${t("threads.search")}"]`)!;
    const threads = sidebar.querySelector('[role="tree"]')!;
    return !!(search.compareDocumentPosition(threads) & Node.DOCUMENT_POSITION_FOLLOWING);
  };
  const resetInStatus = () => [...host.querySelectorAll<HTMLButtonElement>('[role="status"] button')]
    .find(button => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === t("layout.reset"));
  try {
    await act(async () => render(<App context={settings} />, host));
    expect(tabNames()).toEqual(defaultTabs);
    await act(() => apply(custom));
    expect(tabNames()).toEqual([t("panel.tab.thread"), t("panel.tab.decisions"), t("panel.tab.work")]);
    expect(searchPrecedesThreads()).toBe(false);
    expect(resetInStatus()).toBeUndefined();
    const unsupported = {...custom, regions: {...custom.regions, footer: [{part: "app"}]}};
    await act(() => apply(unsupported));
    expect(tabNames()).toEqual(defaultTabs);
    expect(searchPrecedesThreads()).toBe(true);
    const reset = resetInStatus();
    expect(reset).toBeDefined();
    act(() => reset!.click());
    expect(resetInStatus()).toBeUndefined();
    expect(tabNames()).toEqual(defaultTabs);
    expect(searchPrecedesThreads()).toBe(true);
    expect(prefs.value).toMatchObject({theme, design: "console", layoutFile: undefined});
  } finally {
    vi.unstubAllGlobals();
    act(() => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});


it("admits a valid layout containing three Apps", () => {
  const app = (name: string) => ({part: "app", name, threadId: "lead", params: {}, height: "compact"});
  const regions = {...defaultLayout.regions, leftSidebar: [...defaultLayout.regions.leftSidebar, app("one"), app("two"), app("three")]};
  const result = admitConsoleLayout(JSON.stringify({version: 1, regions}));
  expect(result.ok).toBe(true);
});

it("keeps Awaiting and owner sections when selecting or restoring a #439 layout", async () => {
  const fixture = await publicConversationFixture({nodes: []});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({read: () => null, write() {}}, DESIGNS));
  let saved: string | undefined;
  const persist = (id: string | undefined) => { saved = id; };
  const files = createLayoutFiles(undefined, persist, admitConsoleLayout);
  const endpoint = "https://enrolled.example";
  const owners = new OwnerSwitch(fixture.data.retainedBudget, async path => path === "owner" ? {owner: endpoint}
    : {owner: endpoint, state: "ready", page: {limit: 50, filters: {}, items: []}});
  await owners.discover();
  const context = {model: fixture.model, owners, prefs, setPrefs() {}, designs: DESIGNS, layoutFiles: files, submitToken: async () => false};
  const t = fixture.model.t.value;
  const sidebar = () => host.querySelector(`aside[aria-label="${t("threads.title")}"]`)!;
  const ownerSection = (name: string) => sidebar().querySelector(`[aria-label="${name}"]`)!;
  const local = () => ownerSection(t("owners.local"));
  const remote = () => ownerSection("enrolled.example");
  const awaiting = () => [...sidebar().querySelectorAll("summary")].find(el => el.textContent === t("sidebar.needsYou"))!;
  const revision = "a".repeat(64);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const legacy = [{part: "thread-list"}, {part: "thread-tools"}];
  const response = (leftSidebar: readonly {part: string}[]) => Response.json(
    {...defaultLayout, regions: {...defaultLayout.regions, leftSidebar}}, {headers: {etag: `"${revision}"`}});
  const select = async (leftSidebar: readonly {part: string}[]) => {
    fetch.mockResolvedValueOnce(response(leftSidebar));
    await act(() => files.select("work", revision));
  };
  const precedes = (first: Element, second: Element) => !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
  const threadSearch = () => sidebar().querySelector(`input[aria-label="${t("threads.search")}"]`)!;
  const tree = () => sidebar().querySelector('[role="tree"]')!;
  const expectLegacyPlacement = () => {
    expect(precedes(awaiting(), local())).toBe(true);
    expect(precedes(local(), remote())).toBe(true);
    expect(precedes(tree(), threadSearch())).toBe(true);
  };
  try {
    act(() => render(<App context={context} />, host));
    expect(precedes(local(), remote())).toBe(true);
    await select([...defaultLayout.regions.leftSidebar].reverse());
    expect(precedes(remote(), local())).toBe(true);
    await select(legacy);
    expectLegacyPlacement();
    act(() => render(null, host));
    const restored = createLayoutFiles(saved, persist, admitConsoleLayout);
    fetch.mockResolvedValueOnce(response(legacy));
    await restored.restore();
    act(() => render(<App context={{...context, layoutFiles: restored}} />, host));
    expectLegacyPlacement();
    act(() => restored.reset());
    expect(precedes(local(), remote())).toBe(true);
    expect(precedes(threadSearch(), tree())).toBe(true);
  } finally {
    act(() => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop(); vi.unstubAllGlobals();
  }
});

it("offers the built-in and named layouts as choices and keeps reset when discovery fails", async () => {
  const fixture = await publicConversationFixture({nodes: []});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({read: () => JSON.stringify({theme: "light"}), write() {}}, DESIGNS));
  const setPrefs = (patch: Partial<typeof prefs.value>) => { prefs.value = {...prefs.value, ...patch}; };
  const files = createLayoutFiles(undefined, layoutFile => setPrefs({layoutFile}), admitConsoleLayout);
  const context = {model: fixture.model, prefs, setPrefs, designs: DESIGNS, layoutFiles: files, submitToken: async () => false};
  const t = fixture.model.t.value;
  const revision = "c".repeat(64);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({work: revision}));
  vi.stubGlobal("fetch", fetch);
  const buttons = (root: ParentNode, name: string) => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === name);
  const inCatalogue = (name: string) => {
    const group = host.querySelector(`[role="group"][aria-label="${t("layout.files")}"]`);
    return group ? buttons(group, name) : undefined;
  };
  const afterPublication = async (published: () => boolean, trigger: () => void) => {
    const observer = domPublication(host, published);
    try { act(trigger); await observer.promise; } finally { observer.dispose(); }
  };
  try {
    await afterPublication(() => !!inCatalogue("work"), () => render(<AppearanceChoices context={context} searchable />, host));
    expect(inCatalogue(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("true");
    expect(inCatalogue("work")?.getAttribute("aria-pressed")).toBe("false");
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(custom), {headers: {etag: `"${revision}"`}}));
    await afterPublication(() => inCatalogue("work")?.getAttribute("aria-pressed") === "true", () => inCatalogue("work")!.click());
    expect(inCatalogue("work")?.getAttribute("aria-pressed")).toBe("true");
    expect(inCatalogue(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("false");
    const active = () => [...host.querySelectorAll('[role="status"]')].some(row => row.textContent === t("layout.applied", {name: "work"}));
    expect(active()).toBe(false);
    for (const response of [Response.json({}), Response.json({work: null}), new Response(null, {status: 503})]) {
      fetch.mockResolvedValueOnce(response);
      await act(() => files.refresh());
      expect(inCatalogue("work")).toBeUndefined();
      expect(active()).toBe(true);
      expect(inCatalogue(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("false");
    }
    act(() => buttons(host, t("layout.reset"))!.click());
    expect(active()).toBe(false);
    expect(inCatalogue(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("true");
    expect(prefs.value).toMatchObject({theme: "light", layoutFile: undefined});
  } finally {
    act(() => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop(); vi.unstubAllGlobals();
  }
});


it("mounts nested containers in Console and navigates a mixed tab group by keyboard", async () => {
  const fixture = await publicConversationFixture({nodes: [{node_id: "one", kind: "user", excerpt: "Only one route"}]});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({read: () => null, write() {}}, DESIGNS));
  const setPrefs = (patch: Partial<typeof prefs.value>) => { prefs.value = {...prefs.value, ...patch}; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => setPrefs({layoutFile}), admitConsoleLayout);
  const context = {model: fixture.model, prefs, designs: DESIGNS, setPrefs, layoutFiles, submitToken: async () => false};
  const app = (name: string) => ({part: "app", name, threadId: "lead", params: {}, height: "compact"});
  const rightTabs = defaultLayout.regions.rightSidebar[0]!;
  const regions = {...defaultLayout.regions,
    leftSidebar: [{container: "horizontal", children: defaultLayout.regions.leftSidebar}],
    rightSidebar: [{container: "vertical", children: [rightTabs, app("side-monitor")]}],
    main: [{container: "tabs", children: [{container: "horizontal", children: [{part: "route-content"}]}, app("main-monitor")]}],
  };
  expect(admitConsoleLayout(JSON.stringify({version: 1, regions: {...regions,
    main: [...regions.main, {part: "route-content"}],
  }}))).toEqual({ok: false, reason: "unsupported"});
  const revision = "b".repeat(64);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({version: 1, regions}), {headers: {etag: `"${revision}"`}})));
  try {
    await act(async () => render(<App context={context} />, host));
    await act(() => layoutFiles.select("work", revision));
    expect(host.querySelector(".side .layout-horizontal input")).not.toBeNull();
    expect(host.querySelector(".details .layout-vertical [role=tablist]")).not.toBeNull();
    const main = host.querySelector(".main-region")!;
    const appTab = [...main.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => tab.textContent === "main-monitor")!;
    const selected = () => main.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!;
    const route = () => main.querySelector(".layout-horizontal .view");
    expect(route()).not.toBeNull();
    await act(async () => { selected().focus(); selected().dispatchEvent(new KeyboardEvent("keydown", {key: "End", bubbles: true})); });
    expect(selected().textContent).toBe("main-monitor");
    expect(document.activeElement?.textContent).toBe("main-monitor");
    expect(route()?.closest('[role="tabpanel"]')?.hasAttribute("hidden")).toBe(true);
    expect(document.getElementById(appTab.getAttribute("aria-controls")!)?.hasAttribute("hidden")).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    await act(async () => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});
