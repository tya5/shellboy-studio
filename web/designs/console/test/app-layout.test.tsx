// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { signalArrival } from "../../../test-support/signal-arrival";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { loadPrefs } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import defaultLayout from "../layout/default.json";
import { createLayoutFiles } from "../../../app/layout-files";
import { admitConsoleLayout } from "../layout";
import { App } from "../screens/App";
import { AppearanceChoices } from "../screens/Appearance";
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { fixtureConversation } from "../../../ui-core/test/fixture";
import { publicConversationFixture } from "./conversation-fixture";

const legacySidebar = [{ container: "tabs", children: [{ part: "thread" }, { part: "decisions" }, { part: "activity" }] }];

const custom = { ...defaultLayout, regions: { ...defaultLayout.regions,
  leftSidebar: [...defaultLayout.regions.leftSidebar].reverse(),
  rightSidebar: [{container: "tabs", children: [{part: "thread"}, {part: "decisions"}, {part: "activity"}, {part: "outputs"}]}],
} };

it.each(["console", "light", "terminal"])("uses one layout binding and keeps the theme on whole-file rejection and reset (%s)", async theme => {
  const fixture = await publicConversationFixture({nodes:[{node_id:"launch", kind:"user", excerpt:"Review the launch checklist"}]});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({ read: () => JSON.stringify({theme}), write() {} }, DESIGNS));
  const updatePrefs = (patch: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = {...prefs.value, ...patch(prefs.value)}; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({layoutFile})), admitConsoleLayout);
  const settings = { model: fixture.model, prefs, designs: DESIGNS, updatePrefs, layoutFiles, submitToken: async () => false };
  const revision = "a".repeat(64);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const apply = (source: unknown) => {
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(source), {headers: {etag: `"${revision}"`}}));
    return layoutFiles.select("work", revision);
  };
  const t = fixture.model.t.value;
  const defaultTabs = [t("panel.tab.decisions"), t("panel.tab.work"), t("panel.tab.outputs"), t("panel.tab.thread")];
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
    expect(tabNames()).toEqual([t("panel.tab.thread"), t("panel.tab.decisions"), t("panel.tab.work"), t("panel.tab.outputs")]);
    expect(searchPrecedesThreads()).toBe(false);
    expect(resetInStatus()).toBeUndefined();
    const unsupported = {...custom, regions: {...custom.regions, rightSidebar: legacySidebar}};
    await act(() => apply(unsupported));
    expect(tabNames()).toEqual(defaultTabs);
    expect(searchPrecedesThreads()).toBe(true);
    // The notice names the entry and the field.
    const unnamed = {part: "app", name: "monitor", threadId: "lead", height: "compact"};
    await act(() => apply({...custom, regions: {...custom.regions, footer: [...custom.regions.footer, unnamed]}}));
    const notice = host.querySelector('[role="status"]')!.textContent;
    expect(notice).toContain("regions.footer[1]");
    expect(notice).toContain('"params"');
    await act(() => apply(unsupported));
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



it("admits one tab group per path while allowing tabs and stacks to compose", () => {
  const parts = [{part: "decisions"}, {part: "activity"}, {part: "thread"}, {part: "outputs"}];
  const app = {part: "app", name: "monitor", threadId: "lead", height: "compact", params: {}};
  const admit = (outer: string, inner: string) => admitConsoleLayout(JSON.stringify({version: 1, regions: {
    ...defaultLayout.regions,
    rightSidebar: [{container: outer, children: [...parts, {container: inner, children: [app]}]}],
  }}));
  expect(admit("tabs", "tabs")).toEqual({ok: false, rejection: {reason: "entry", at: "regions.rightSidebar[0].children[4].container", problem: {kind: "container", container: "tabs"}}});
  expect(admit("horizontal", "tabs").ok).toBe(true);
  expect(admit("tabs", "vertical").ok).toBe(true);
});

it.each([
  [{rightSidebar: defaultLayout.regions.rightSidebar.slice(1)}, "regions.rightSidebar", {kind: "missingPart"}],
  [{main: [...defaultLayout.regions.main, {part: "thread"}]}, "regions.main[1].part", {kind: "value"}],
  [{header: [...defaultLayout.regions.header, {part: "thread"}]}, "regions.header[1]", {kind: "tooManyItems", limit: 1}],
  [{header: [{part: "thread"}, ...defaultLayout.regions.header]}, "regions.header[0]", {kind: "tooManyItems", limit: 1}],
  [{header: []}, "regions.header", {kind: "missingPart", part: "route-header"}],
  [{footer: [{part: "app", name: "monitor", threadId: "lead", params: {}, height: "compact"}]}, "regions.footer[0].part", {kind: "value"}],
  [{footer: [{part: "app", name: "monitor", threadId: "lead", params: {}, height: "compact"}, ...defaultLayout.regions.footer]}, "regions.footer[0]", {kind: "firstPart"}],
])("names where an arrangement is not admitted %j", (regions, at, problem) => {
  expect(admitConsoleLayout(JSON.stringify({version: 1, regions: {...defaultLayout.regions, ...regions}})))
    .toMatchObject({ok: false, rejection: {reason: "entry", at, problem}});
});

it("does not offer a part the region already has", () => {
  const result = admitConsoleLayout(JSON.stringify({version: 1, regions: {...defaultLayout.regions, main: [{part: "thread"}, ...defaultLayout.regions.main]}}));
  expect(result).toMatchObject({ok: false, rejection: {at: "regions.main[0].part", problem: {values: expect.not.arrayContaining(["route-content"])}}});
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
  const owners = new OwnerSwitch(fixture.data.retainedBudget, watchBaseline(endpoint, async path => path === "changes" ? new Promise(() => {}) : {owner: endpoint, state: "ready", page: {limit: 50, filters: {}, items: []}}), new WatchClock());
  owners.follow(endpoint);
  const context = {model: fixture.model, owners, prefs, updatePrefs() {}, designs: DESIGNS, layoutFiles: files, submitToken: async () => false};
  const t = fixture.model.t.value;
  const sidebar = () => host.querySelector(`aside[aria-label="${t("threads.title")}"]`)!;
  const ownerSection = (name: string) => sidebar().querySelector(`[aria-label="${name}"]`)!;
  const local = () => ownerSection(t("owners.local"));
  const remote = () => ownerSection("enrolled.example");
  const awaiting = () => [...sidebar().querySelectorAll("button")].find(el =>
    el.getAttribute("aria-label") === t("sidebar.needsYou"))!;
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
    expect(precedes(local(), remote())).toBe(true);
    expect(precedes(tree(), threadSearch())).toBe(true);
    // An omitted Awaiting section follows the Thread tools (#609).
    expect(precedes(threadSearch(), awaiting())).toBe(true);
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

it("offers the built-in and named layouts as choices and keeps the built-in choice when discovery fails", async () => {
  const fixture = await publicConversationFixture({nodes: []});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({read: () => JSON.stringify({theme: "light"}), write() {}}, DESIGNS));
  const updatePrefs = (patch: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = {...prefs.value, ...patch(prefs.value)}; };
  const files = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({layoutFile})), admitConsoleLayout);
  const context = {model: fixture.model, prefs, updatePrefs, designs: DESIGNS, layoutFiles: files, submitToken: async () => false};
  const t = fixture.model.t.value;
  const revision = "c".repeat(64);
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({work: revision}));
  vi.stubGlobal("fetch", fetch);
  const layout = () => host.querySelector<HTMLElement>(`section[aria-label="${t("layout.setting")}"]`);
  // The single-choice button of a Layout row (absent when the row cannot be chosen), and whether the row is the chosen one.
  const choice = (name: string) => [...layout()?.querySelectorAll("button") ?? []].find(button => button.textContent?.trim() === name);
  const chosen = (name: string) => [...layout()?.querySelectorAll<HTMLElement>("[data-panel-row-id]") ?? []]
    .find(row => row.textContent?.trim() === name)?.dataset.rowSelected === "true";
  const afterPublication = async (published: () => boolean, trigger: () => void) => {
    const observer = domPublication(host, published);
    try { act(trigger); await observer.promise; } finally { observer.dispose(); }
  };
  try {
    await afterPublication(() => !!choice("work"), () => render(<AppearanceChoices context={context} searchable />, host));
    expect([...layout()!.querySelectorAll("button")].map(button => button.textContent?.trim())).toEqual([t("layout.defaultChoice"), "work"]);
    expect(choice(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("true");
    expect(choice("work")?.getAttribute("aria-pressed")).toBe("false");
    fetch.mockResolvedValueOnce(new Response(JSON.stringify(custom), {headers: {etag: `"${revision}"`}}));
    await afterPublication(() => choice("work")?.getAttribute("aria-pressed") === "true", () => choice("work")!.click());
    expect(choice(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("false");
    for (const response of [Response.json({}), Response.json({work: null}), new Response(null, {status: 503})]) {
      fetch.mockResolvedValueOnce(response);
      await act(() => files.refresh());
      expect(choice("work")).toBeUndefined();
      expect(chosen("work")).toBe(true);
      expect(choice(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("false");
    }
    expect(layout()?.dataset.sectionState).toBe("stale");
    act(() => choice(t("layout.defaultChoice"))!.click());
    expect(choice(t("layout.defaultChoice"))?.getAttribute("aria-pressed")).toBe("true");
    // The failed re-read keeps the last scan's "work" entry; it is no longer the chosen layout.
    expect(chosen("work")).toBe(false);
    expect(prefs.value).toMatchObject({theme: "light", layoutFile: undefined});
  } finally {
    act(() => render(null, host)); host.remove(); fixture.model.dispose(); fixture.data.stop(); vi.unstubAllGlobals();
  }
});


it("mounts nested containers in Console and navigates a mixed tab group by keyboard", async () => {
  const fixture = await fixtureConversation({nodes: [{node_id: "one", kind: "user", excerpt: "Only one route"}], ownerResponds: call => !call.command.startsWith("apps.")});
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal(loadPrefs({read: () => null, write() {}}, DESIGNS));
  const updatePrefs = (patch: import("../../../ui-core/src/prefs").PrefChange) => { prefs.value = {...prefs.value, ...patch(prefs.value)}; };
  const layoutFiles = createLayoutFiles(undefined, layoutFile => updatePrefs(() => ({layoutFile})), admitConsoleLayout);
  const endpoint = "https://enrolled.example";
  const listedId = "enrolled-thread";
  const ready = (page: object) => ({ owner: endpoint, state: "ready", page });
  const owners = new OwnerSwitch(fixture.data.retainedBudget, watchBaseline(endpoint, async (path, args) => {
    if (path === "changes") return new Promise(() => {});
    if (path === "thread-list") return ready({ limit: 50, filters: {}, items: [{ thread_id: listedId, title: "Enrolled Thread", state: "active", has_children: false, awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true }] });
    if (path === "history" && "thread_id" in args && args.thread_id === listedId) return ready({ thread_id: listedId, revision: 1, total: 1,
      items: [{ node_id: "saved", kind: "user", excerpt: "Only the enrolled route", selection: { ordinal: 0 } }] });
  }), new WatchClock());
  owners.follow(endpoint);
  const enrolled = owners.remote.peek()!;
  owners.enableAwaiting(enrolled);
  const session = owners.session.peek()!;
  const demand = session.data.trackThreadList();
  const listed = signalArrival(() => session.data.threadList.value.acceptedRows?.some(row => row.thread_id === listedId) || undefined);
  const context = {model: fixture.model, owners, prefs, designs: DESIGNS, updatePrefs, layoutFiles, submitToken: async () => false};
  const app = (name: string) => ({part: "app", name, threadId: "lead", params: {}, height: "compact"});
  const exactApp = (id: string) => fixture.t.request("apps.availability", call => { const args = call.args as { name: string; thread: string }; return args.name === id && args.thread === "lead"; });
  const installed = exactApp("main-monitor");
  const missing = exactApp("missing-monitor");
  const regions = {...defaultLayout.regions,
    leftSidebar: [{container: "tabs", children: [...defaultLayout.regions.leftSidebar, app("main-monitor")]}],
    rightSidebar: [{container: "vertical", children: defaultLayout.regions.rightSidebar}],
    main: [{container: "tabs", children: [{container: "horizontal", children: [{part: "route-content"}]}, app("main-monitor"), app("missing-monitor")]}],
  };
  expect(admitConsoleLayout(JSON.stringify({version: 1, regions: {...regions,
    main: [...regions.main, {part: "route-content"}],
  }}))).toEqual({ok: false, rejection: {reason: "entry", at: "regions.main[1]", problem: {kind: "duplicatePart", part: "route-content"}}});
  const revision = "b".repeat(64);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({version: 1, regions}), {headers: {etag: `"${revision}"`}})));
  try {
    await act(async () => render(<App context={context} />, host));
    await act(() => layoutFiles.select("work", revision));
    const t = fixture.model.t.value;
    const tab = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(button => button.getAttribute("aria-label") === name)!;
    const route = () => [...host.querySelectorAll(".view")].filter(view => view.textContent?.includes("Only one route"));
    const viewTab = tab(t("layout.routeContent"));
    const appTabs = () => [...host.querySelectorAll<HTMLButtonElement>('[role="tab"][aria-label="main-monitor"]')];
    for (const label of [t("sidebar.needsYou"), t("layout.threadTools"), t("owners.local"), "enrolled.example"]) {
      expect(tab(label)).toBeDefined();
    }
    expect(route()).toHaveLength(1);
    expect(route()[0]?.closest("[hidden]")).toBeNull();
    expect(tab("main-monitor")).toBeUndefined();
    expect(tab("missing-monitor")).toBeUndefined();
    const [present, absent] = await Promise.all([installed, missing]);
    const admitted = domPublication(host, () => appTabs().length === 2);
    try {
      act(() => {
        fixture.t.ok(present.id, {installed: true});
        fixture.t.ok(absent.id, {installed: false});
      });
      await admitted.promise;
    } finally { admitted.dispose(); }
    expect(tab("missing-monitor")).toBeUndefined();
    expect(host.querySelector('iframe[title="Main monitor"]')).toBeNull();
    const open = fixture.t.request("apps.open", call => {
      const args = call.args as { name?: string; embedded_thread?: string };
      return args.name === "main-monitor" && args.embedded_thread === "lead";
    });
    act(() => { viewTab.focus(); viewTab.dispatchEvent(new KeyboardEvent("keydown", {key: "End", bubbles: true, cancelable: true})); });
    const appTab = viewTab.closest('[role="tablist"]')!.querySelector<HTMLButtonElement>('[aria-label="main-monitor"]')!;
    expect(document.activeElement?.getAttribute("aria-label")).toBe("main-monitor");
    const call = await open;
    const frame = () => host.querySelector<HTMLIFrameElement>('iframe[title="Main monitor"]');
    const presented = domPublication(host, () => !!frame());
    try {
      act(() => fixture.t.ok(call.id, {name: "main-monitor", title: "Main monitor", thread: "lead", url: `/a/${"a".repeat(32)}/index.html`, params: {}, page: false}));
      await presented.promise;
    } finally { presented.dispose(); }
    expect(frame()?.closest("[hidden]")).toBeNull();
    expect(frame()?.getAttribute("sandbox")).not.toContain("allow-same-origin");
    act(() => { appTab.dispatchEvent(new KeyboardEvent("keydown", {key: "Home", bubbles: true, cancelable: true})); });
    expect(route()).toHaveLength(1);
    expect(route()[0]?.closest("[hidden]")).toBeNull();
    expect(frame()?.closest("[hidden]")).not.toBeNull();
    await listed.promise;
    const threadTools = tab(t("layout.threadTools"));
    expect(threadTools).toBeDefined();
    const enrolledHistory = domPublication(host, () => host.textContent?.includes("Only the enrolled route") ?? false);
    try {
      act(() => fixture.model.navigate(owners.routeFor(session.data.threadContext(listedId))!));
      await enrolledHistory.promise;
      const selectedPage = document.getElementById(tab(t("layout.routeContent")).getAttribute("aria-controls")!)!;
      expect(selectedPage.textContent).toContain("Only the enrolled route");
      expect(selectedPage.closest("[hidden]")).toBeNull();
      expect(appTabs()).toHaveLength(2);
      expect(tab(t("layout.threadTools"))).toBe(threadTools);
      expect(frame()?.closest("[hidden]")).not.toBeNull();
    } finally { enrolledHistory.dispose(); }
  } finally {
    vi.unstubAllGlobals();
    await act(async () => render(null, host));
    listed.dispose(); demand.close(); session.data.retireReadOwner();
    host.remove(); fixture.model.dispose(); fixture.data.stop();
  }
});
