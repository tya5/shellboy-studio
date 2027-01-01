import { countFact } from "../system/components/StableValue";
import { fixtureThread } from "../../../data/test/read-session";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { manualScheduler } from "../../../test-support/manual-scheduler";
// @vitest-environment happy-dom

import { domPublication } from "../../../test-support/dom-publication";

import { signalArrival } from "../../../test-support/signal-arrival";
import { accessibleDescription, buttonAccessibleName, visibleText } from "./fixtures/accessible-name";
import "@preact/signals";
import { childPageKey, PAGE_LIMIT, type ChildPageState } from "../../../data/src/store";
import { DELETE_SET_LIMIT } from "../../../data/src";
import type { ThreadListArgs, ThreadSummary } from "../../../data/src/protocol";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it, onTestFinished, vi } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { DesignContext } from "../../../ui-core/src";
import { activeCursor, summary, details, settle, flush, respondAsOwner, type FakeTransport } from "../../../data/test/harness";
import { formatNumber } from "../../../ui-core/src/format";
import { translator } from "../../../ui-core/src/i18n";
import { sidebarTree, type SidebarOccurrence } from "../../../ui-core/src/sidebar";
import { loadPrefs, Preferences } from "../../../ui-core/src/prefs";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { SidebarOccurrenceNode } from "../screens/OwnerThreadList";
import { projectThread } from "../../../ui-core/src";
import { AppSidebarOccurrence, sidebarLinkId } from "../screens/AppFrame";
import { SettingsView } from "../screens/SettingsView";
import { StatusMark } from "../system/components/StatusMark";
import { ThreadGroup } from "../system/components/ThreadGroup";

const treeItem = (link: Element | null | undefined) => link?.closest<HTMLElement>('[role="treeitem"]');
const press = (target: HTMLElement, key: string) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

const pageCalls = (transport: FakeTransport) => transport.calls("thread.list")
  .filter(call => !(call.args as { count_only?: boolean }).count_only);

it("marks All only after a fenced Active read settles incomplete", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const ready = summary("active", { state: "failed", activity: "failed", archived_at: "2026-01-01T00:00:00Z" });
  const create = () => fixtureModel({ route: "inbox", ownerResponds: () => true, configure(db) {
    db.threads.active = ready;
  } });
  let f!: Awaited<ReturnType<typeof create>>;
  let initial!: ReturnType<typeof signalArrival<true>>;
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const t = translator("en");
  const label = t("sidebar.all");
  const description = t("threads.activePartial");
  const heading = () => host.querySelector<HTMLButtonElement>(`section[aria-label="${label}"] button[aria-expanded]`)!;
  const hasMark = () => heading()?.textContent?.includes("!") === true;
  try {
    await act(async () => {
      f = await create();
      initial = signalArrival(() => f.data.activeThreadIds.value.includes(ready.thread_id) && !f.data.activePartial.value ? true : undefined);
      render(<App context={{ model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs() {} }} />, host);
    });
    await act(async () => { await initial.promise; });
    expect(heading()).not.toBeNull();
    expect(hasMark()).toBe(false);

    const discovery = f.t.request("thread.active", () => true);
    await act(async () => {
      f.t.push({ t: "resync" });
      await discovery;
    });
    expect(hasMark()).toBe(false);
    expect(buttonAccessibleName(heading())).not.toContain(description);

    const partial = signalArrival(() => f.data.activePartial.value ? true : undefined);
    try {
      const held = await discovery;
      await act(async () => {
        f.t.ok(held.id, { coverage: "incomplete" });
        await partial.promise;
      });
      expect(hasMark()).toBe(true);
      expect(accessibleDescription(heading())).toContain(description);
      expect(visibleText(heading())).not.toContain(description);
    } finally { partial.dispose(); }
  } finally {
    initial?.dispose();
    await act(async () => { render(null, host); f?.model.dispose(); f?.data.stop(); });
    host.remove();
  }
});

// Studio issue 587: the folded parent's mark comes from the awaiting read, so an incomplete Active set does not hide it.
it("marks a folded parent from the awaiting read while the Active set is incomplete", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const parent = summary("parent", { title: "Parent", has_children: true });
  const asking = summary("asking", { parent_thread_id: "parent", awaiting_named_count: 1 });
  const f = await fixtureModel({ route: "inbox", ownerResponds: () => true, configure(db) {
    db.threads = { parent, asking };
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (call.command === "thread.active") return { ok: true, result: { coverage: "incomplete" } };
      const args = call.args as ThreadListArgs | undefined;
      // The child is on no listed page; only the awaiting read names it.
      if (call.command === "thread.list" && !args?.thread_ids && !(args as { count_only?: boolean } | undefined)?.count_only) return { ok: true, result: { items: args?.awaiting === "human" ? [asking] : [parent] } };
      return answer(call);
    };
  } });
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  const marked = signalArrival(() => f.data.awaitingHuman.state.value.items.length ? true : undefined);
  try {
    await act(async () => { render(<App context={context} />, host); });
    await act(async () => { await settle(f.t, f.db); });
    await act(async () => { await marked.promise; await settle(f.t, f.db); });
    const item = treeItem([...host.querySelectorAll("a")].find(link => link.textContent?.includes("Parent")));
    expect(f.data.activeThreadIds.value).toEqual([]);
    expect(item?.querySelector("[data-urgency]")?.getAttribute("data-urgency")).toBe("awaiting");
  } finally {
    marked.dispose();
    await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); });
    host.remove();
  }
});

it("updates joined header images and keeps the saved value fixed during effective refresh", async () => {
  const before = summary("lead", { title: "Header before", cwd: "/work/before", detail_revision: 0 });
  const after = { ...before, title: "Header from image", cwd: "/work/after", detail_revision: 1 };
  let exactCut = { items: [before], change_cursor: activeCursor(1) };
  const exact = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.list"
    && (call.args as ThreadListArgs).thread_ids?.includes(before.thread_id) === true;
  const detail = (call: ReturnType<FakeTransport["calls"]>[number]) => call.command === "thread.get"
    && (call.args as { thread_id?: string }).thread_id === before.thread_id;
  const host = document.createElement("div"); document.body.append(host);
  const initial = details(before.thread_id, { title: before.title, cwd: before.cwd, model: "Earlier Model", max_tokens: 100, effective_max_tokens: 123 });
  let holdDetail = false;
  const f = await fixtureModel({ route: "conversation", threadId: before.thread_id, capabilities: ["events.thread_summary", "history.window"], ownerResponds: call => !holdDetail || !detail(call), configure(db) {
    db.threads = { lead: before, settled: summary("settled", { state: "failed", activity: "failed", archived_at: "2026-01-01T00:00:00Z" }) };
    db.details.lead = initial;
    const answer = db.answer.bind(db);
    db.answer = call => exact(call) ? { ok: true, result: exactCut } : answer(call);
  } });
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write() {} }, DESIGNS)), designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  const mainTitle = (title: string) => [...host.querySelectorAll("header b")].some(node => node.textContent === title);
  const row = signalArrival(() => f.data.activeThreadIds.value.includes("settled") && f.data.threadRows.value.get(before.thread_id)?.title === before.title ? true : undefined);
  try {
    await act(async () => { render(<App context={context} />, host); await row.promise; });
    expect(mainTitle(before.title)).toBe(true);
    const changed = signalArrival(() => f.model.selectedRow.value?.summary.title === after.title ? true : undefined);
    holdDetail = true;
    const nextDetail = f.t.request("thread.get", detail);
    const older = f.t.request("thread.list", exact);
    const olderRead = f.data.holdThreadRows([before.thread_id]);
    try {
      const old = await older;
      await act(async () => {
        f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: [before.thread_id],
          summaries: { from: activeCursor(1), to: activeCursor(2), changes: [{ seq: 2, thread_id: before.thread_id, summary: { ...after, active: false } }] } });
        await nextDetail;
        await changed.promise;
      });
      expect(mainTitle(after.title)).toBe(true);
      expect(f.model.details.value?.model).toBe("Earlier Model");
      const accepted = signalArrival(() => f.model.details.value?.model === "Updated Model" ? true : undefined);
      try {
        const call = await nextDetail;
        await act(async () => { f.t.ok(call.id, { ...initial, detail_revision: 1, model: "Updated Model" }); await accepted.promise; });
      } finally { accepted.dispose(); }
      await act(async () => {
        f.t.ok(old.id, { items: [before], change_cursor: activeCursor(1) });
        await olderRead;
      });
      expect(mainTitle(after.title)).toBe(true);
      exactCut = { items: [after], change_cursor: activeCursor(3) };
      f.db.threads.lead = after;
      expect(f.model.threadSettings.value?.maxTokens).toBe(100);
      expect(f.model.threadSettings.value?.effectiveMaxTokens).toBe(123);
      const configDetail = f.t.request("thread.get", detail);
      const effective = signalArrival(() => f.model.threadSettings.value?.effectiveMaxTokens === 456 ? true : undefined);
      try {
        await act(async () => {
          f.t.push({ t: "changed", list: false, config_changed: true, thread_ids: [before.thread_id],
            summaries: { from: activeCursor(2), to: activeCursor(3), changes: [{ seq: 3, thread_id: before.thread_id, summary: after }] } });
          f.t.ok((await configDetail).id, { ...initial, detail_revision: 1, model: "Updated Model", effective_max_tokens: 456 });
          await effective.promise;
        });
        expect(mainTitle(after.title)).toBe(true);
        expect(f.model.threadSettings.value?.maxTokens).toBe(100);
        expect(f.model.binding.value?.handle?.savedSettings.value?.model).toBe("Updated Model");
      } finally { effective.dispose(); }
    } finally { changed.dispose(); }
  } finally {
    row.dispose();
    await act(async () => { render(null, host); f.model.dispose(); f.data.stop(); });
    host.remove();
  }
});

it("keeps theme choices in Appearance, not the header or its quick settings", async () => {
  const f = await fixtureModel({ route: "settings" });
  const host = document.createElement("div");
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  const theme = `[role="group"][aria-label="${f.model.t.peek()("settings.theme")}"]`;
  try {
    act(() => render(<App context={context} />, host));
    const header = host.querySelector("header.top")!;
    expect(header.querySelector(theme)).toBeNull();
    act(() => header.querySelector<HTMLButtonElement>("[data-settings-toggle]")!.click());
    const quickSettings = host.querySelector("aside.panel")!;
    expect(quickSettings.querySelector(theme)).toBeNull();
    act(() => f.model.applyRoute({ view: "settings", section: "appearance" }));
    act(() => render(<SectionLayoutContext.Provider value={{ ...context, t: context.model.t.value, narrow: false }}><SettingsView context={context} sidebarAvailable={false} /></SectionLayoutContext.Provider>, host));
    expect(host.querySelector(theme)?.querySelector('[aria-pressed="true"]')).not.toBeNull();
  } finally { act(() => render(null, host)); f.model.dispose(); f.data.stop(); }
});

it("resets legacy band preferences once and keeps visible folds on reload", async () => {
  const f = await fixtureModel({ route: "inbox", capabilities: ["thread.tags"], ownerResponds: () => true, configure(db) {
    db.threads = {
      pin: summary("pin", { tags: ["pin"] }),
      live: summary("live"),
      archived: summary("archived", { archived_at: "2026-01-01T00:00:00Z" }),
    };
  } });
  const host = document.createElement("div"); document.body.append(host);
  let saved = JSON.stringify({ sidebarClosedGroups: ["pins", "all"], sidebarOpenGroups: ["archive"] });
  const store = { read: () => saved, write(value: string) { saved = value; } };
  const mount = () => {
    const preferences = new Preferences(store, DESIGNS);
    const context: DesignContext = { model: f.model, prefs: preferences.value, designs: DESIGNS, submitToken: async () => false,
      updatePrefs: change => preferences.update(change) };
    act(() => render(<App context={context} />, host));
  };
  const links = (name: string, id: string) => host.querySelector(`section[aria-label="${name}"] a[href="#/conversation/${id}"]`);
  const toggle = (label: string, expanded: boolean) => {
    const button = host.querySelector<HTMLButtonElement>(`section[aria-label="${label}"] .tgroup-toggle[aria-expanded="${expanded}"]`);
    expect(button, label).not.toBeNull();
    button!.click();
  };
  const reload = () => { act(() => render(null, host)); mount(); };
  const rows = signalArrival(() =>
    f.data.pinnedThreads.value.some(row => row.thread_id === "pin") &&
    f.data.threadList.value.items.some(row => row.thread_id === "live") ? true : undefined);
  try {
    mount();
    await act(async () => { await rows.promise; });
    expect(links("Pinned", "pin")).not.toBeNull();
    expect(links("All", "live")).not.toBeNull();
    expect(links("Archived", "archived")).toBeNull();
    await act(async () => { toggle("Pinned", true); toggle("All", true); toggle("Archived", false); });
    reload();
    expect(links("Pinned", "pin")).toBeNull();
    expect(links("All", "live")).toBeNull();
    expect(links("Archived", "archived")).not.toBeNull();
    await act(async () => { toggle("Pinned", false); toggle("All", false); });
    reload();
    expect(links("Pinned", "pin")).not.toBeNull();
    expect(links("All", "live")).not.toBeNull();
    expect(links("Archived", "archived")).not.toBeNull();
  } finally { rows.dispose(); render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("archives selected Threads in one press while Delete retains its preview", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
    db.threads = { lead: summary("lead"), other: summary("other") };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context = { model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false };
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find(el => el.getAttribute("aria-label") === name || el.textContent?.trim() === name)!;
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Thread list actions"]')!.click());
    const select = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Select Threads")!;
    await act(async () => select.click());
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Select t-lead"]')!.click());
    expect(button(f.model.t.value("action.archive"))).toBeTruthy();
    expect(button(f.model.t.value("thread.deleteSetAction"))).toBeTruthy();
    const more = host.querySelector<HTMLButtonElement>(".selbar .row-menu-trigger button")!;
    await act(async () => more.click());
    const descendants = [...document.querySelectorAll<HTMLElement>("[role='menuitemcheckbox']")]
      .find(item => item.textContent?.includes(f.model.t.value("org.descendants")))!;
    expect(descendants.getAttribute("aria-checked")).toBe("true");
    await act(async () => descendants.click());
    await act(async () => { button(f.model.t.value("action.archive")).click(); await settle(f.t, f.db); });
    expect(f.t.calls("thread.archive")).toHaveLength(1);
    // Selection clears for archived rows; a fresh selection still opens the Delete preview.
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Select t-other"]')!.click());
    await act(async () => button(f.model.t.value("thread.deleteSetAction")).click());
    expect(host.querySelector('[role="alertdialog"]')).toBeTruthy();
  } finally { render(null, host); host.remove(); document.head.querySelector("#test-styles")?.remove(); f.model.dispose(); f.data.stop(); }
});

it("moves keyboard focus from Include descendants to Close when Tab exits its menu", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
    db.threads = { lead: summary("lead") };
    db.details.lead = details("lead");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const namedButton = (root: ParentNode, name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    await act(async () => namedButton(host, "Thread list actions")!.click());
    const select = [...document.querySelectorAll<HTMLElement>("[role='menuitem']")]
      .find(item => item.textContent?.trim() === f.model.t.value("thread.deleteSetSelect"))!;
    await act(async () => select.click());
    const overflow = namedButton(host, "Thread list actions")!;
    expect(overflow).toBeTruthy();
    await act(async () => overflow.click());
    const include = [...document.querySelectorAll<HTMLElement>("[role='menuitemcheckbox']")]
      .find(item => item.textContent?.trim() === f.model.t.value("org.descendants"))!;
    include.focus();
    await act(async () => { include.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    const closeName = f.model.t.value("common.close");
    expect(document.activeElement).toBe(namedButton(host, closeName));
    expect(document.querySelector('[role="menu"]')).toBeNull();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("moves keyboard focus from Include descendants back to named Delete on Shift+Tab", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
    db.threads = { lead: summary("lead") };
    db.details.lead = details("lead");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const namedButton = (root: ParentNode, name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    await act(async () => namedButton(host, "Thread list actions")!.click());
    const select = [...document.querySelectorAll<HTMLElement>("[role='menuitem']")]
      .find(item => item.textContent?.trim() === f.model.t.value("thread.deleteSetSelect"))!;
    await act(async () => select.click());
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Select t-lead"]')!.click());
    const deleteName = f.model.t.value("thread.deleteSetAction");
    const deleteButton = namedButton(host, deleteName)!;
    expect(deleteButton).toBeTruthy();
    await act(async () => namedButton(host, "Thread list actions")!.click());
    const include = [...document.querySelectorAll<HTMLElement>("[role='menuitemcheckbox']")]
      .find(item => item.textContent?.trim() === f.model.t.value("org.descendants"))!;
    include.focus();
    await act(async () => { include.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(deleteButton);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("enforces the phone selection limit and restores destinations and focus on Close", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
    db.threads = { lead: summary("lead") };
    db.details.lead = details("lead");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const style = document.createElement("style");
  style.textContent = ".shell{--thread-sidebar-mode:drawer}";
  document.head.append(style);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const named = (root: ParentNode, name: string) => [...root.querySelectorAll<HTMLElement>("[aria-label]")]
    .find(element => element.getAttribute("aria-label") === name);
  const button = (root: ParentNode, name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")]
    .find(element => (element.getAttribute("aria-label") ?? element.textContent?.trim()) === name);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    await act(async () => { button(host, f.model.t.value("threads.open"))!.click(); await flush(); });
    const sidebar = named(host, f.model.t.value("threads.title"))!;
    const views = f.model.t.value("nav.views");
    const actionLabel = f.model.t.value("sidebar.threadActions");
    expect(named(sidebar, views)).toBeTruthy();
    await act(async () => button(sidebar, actionLabel)!.click());
    const selectName = f.model.t.value("thread.deleteSetSelect");
    const select = [...document.querySelectorAll<HTMLElement>("[role='menuitem']")]
      .find(item => item.textContent?.trim() === selectName)!;
    await act(async () => select.click());
    expect(named(sidebar, views)).toBeUndefined();
    const threadName = f.model.t.value("org.selectOne", { title: "t-lead" });
    const thread = named(sidebar, threadName) as HTMLInputElement;
    expect(thread).toBeTruthy();
    await act(async () => thread.click());
    expect(thread.checked).toBe(true);
    const actions = f.model.threadActions.value;
    const session = actions.selection.value.session;
    await act(async () => {
      thread.click();
      for (let i = 0; i < DELETE_SET_LIMIT; i++) actions.toggleSelectedThread(session, `selected-${i}`, `Selected ${i}`, false);
    });
    const limit = document.getElementById(thread.getAttribute("aria-describedby")!)!;
    expect(limit.textContent).toBe(f.model.t.value("org.selectionLimit", { n: DELETE_SET_LIMIT }));
    expect(limit.closest("[hidden], [popover]")).toBeNull();
    expect(getComputedStyle(limit).display).not.toBe("none");
    thread.focus();
    expect(document.activeElement).toBe(thread);
    expect(thread.getAttribute("aria-disabled")).toBe("true");
    expect(sidebar.contains(limit)).toBe(true);
    expect(getComputedStyle(limit).position).not.toMatch(/^(absolute|fixed)$/);
    await act(async () => thread.click());
    expect(thread.checked).toBe(false);
    const closeName = f.model.t.value("common.close");
    const close = button(sidebar, closeName)!;
    close.focus();
    expect(document.activeElement).toBe(close);
    const observation = new AbortController();
    onTestFinished(() => observation.abort());
    const restoredFocus = new Promise<HTMLButtonElement>(resolve => {
      sidebar.addEventListener("focusin", event => {
        const restoredActions = button(sidebar, actionLabel);
        if (!restoredActions || event.target !== restoredActions) return;
        observation.abort();
        resolve(restoredActions);
      }, { signal: observation.signal });
    });
    act(() => close.click());
    const restoredActions = await restoredFocus;
    expect(named(sidebar, views)).toBeTruthy();
    expect(document.activeElement).toBe(restoredActions);
    expect(named(sidebar, threadName)).toBeUndefined();
  } finally { render(null, host); host.remove(); style.remove(); f.model.dispose(); f.data.stop(); }
});

it("reads an older re-parented child only after its visible parent expands", async () => {
  const filler = Object.fromEntries(Array.from({ length: 49 }, (_, index) => [`f${index}`, summary(`f${index}`)]));
  const f = await fixtureModel({ route: "conversation", threadId: "parent", configure(db) {
    db.threads = { parent: summary("parent"), ...filler, old: summary("old", { parent_thread_id: "parent" }) };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const link = (id: string) => host.querySelector<HTMLAnchorElement>(`.side-list a[href="#/conversation/${id}"]`);
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    expect(link("old")).toBeNull();
    expect(pageCalls(f.t).some(call => (call.args as { parent?: string }).parent === "parent")).toBe(false);
    const fold = link("parent")!.closest("[data-thread-row]")!.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label]:not([aria-haspopup])')!;
    await act(async () => { fold.click(); });
    await act(async () => { await settle(f.t, f.db); });
    expect(treeItem(link("old"))?.getAttribute("aria-level")).toBe("2");
    expect(treeItem(link("old"))?.getAttribute("role")).toBe("treeitem");
    expect(treeItem(link("old"))?.parentElement?.closest('[role="group"]')).not.toBeNull();
    expect(pageCalls(f.t).some(call => (call.args as { parent?: string }).parent === "parent")).toBe(true);
  } finally { await act(async () => { render(null, host); }); host.remove(); }
});

it("renders the selected pin once and keeps its accepted child expansion", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "parent", capabilities: ["thread.tags"], configure(db) {
    db.threads = { parent: summary("parent", { tags: ["pin"], has_children: true }), child: summary("child", { parent_thread_id: "parent" }) };
    db.details.parent = details("parent");
    db.details.child = details("child");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const copy = (band: string) => host.querySelector<HTMLAnchorElement>(`section[aria-label="${band}"] a[href="#/conversation/parent"]`);
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: change => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    expect(copy("All")).toBeNull();
    expect(copy("Pinned")?.getAttribute("aria-current")).toBe("true");
    expect(copy("Pinned")).toBeTruthy();
    await act(async () => {
      copy("Pinned")!.closest("[data-thread-row]")!.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label]:not([aria-haspopup])')!.click();
    });
    await act(async () => { await settle(f.t, f.db); });
    expect(copy("Pinned")!.closest("section")!.querySelector('a[href="#/conversation/child"]')).not.toBeNull();
    expect(pageCalls(f.t).filter(call => (call.args as { parent?: string }).parent === "parent")).toHaveLength(1);
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("closes nested and later sibling continuations at their own branch boundaries", async () => {
  const children: Record<string, ReturnType<typeof summary>> = {};
  const addBranch = (parent: string, count: number, first?: string) => {
    for (let index = 0; index < count; index++) {
      const id = index === 0 && first ? first : `${parent}-child-${index}`;
      children[id] = summary(id, { parent_thread_id: parent, ...(["nested", "parent-child-50"].includes(id) ? { has_children: true } : {}) });
    }
  };
  addBranch("parent", 51, "nested");
  addBranch("nested", 51);
  addBranch("sibling", 51);
  // The case looks only at the sidebar. On Settings no Thread is open, so no Conversation or right panel reads or draws (Studio #596).
  const f = await fixtureModel({ route: "settings", configure(db) {
    db.threads = { parent: summary("parent", { has_children: true }), sibling: summary("sibling", { has_children: true }), ...children };
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarOpenParents: [] as string[] });
  const link = (id: string) => host.querySelector<HTMLAnchorElement>(`.side-list a[href="#/conversation/${id}"]`);
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: change => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    link("parent")!.closest("[data-thread-row]")!.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label]:not([aria-haspopup])')!.click();
    link("sibling")!.closest("[data-thread-row]")!.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label]:not([aria-haspopup])')!.click();
    await act(async () => { await settle(f.t, f.db); });
    const inner = treeItem(link("nested"))!;
    const outer = treeItem(link("parent"))!;
    inner.focus();
    await act(async () => { press(inner, "ArrowRight"); await flush(); });
    await act(async () => { await settle(f.t, f.db); });
    const ownedGroup = (node: HTMLElement) => node.querySelector<HTMLElement>(':scope > [role="group"]')!;
    const footers = [inner, outer, treeItem(link("sibling"))!].map(node => ownedGroup(node).querySelector<HTMLButtonElement>(':scope > [data-tree-continuation]:last-child > button')!);
    expect(footers.map(footer => [footer.tagName, buttonAccessibleName(footer), footer.getAttribute("aria-level")])).toEqual([
      ["BUTTON", f.model.t.value("threads.more"), "3"], ["BUTTON", f.model.t.value("threads.more"), "2"], ["BUTTON", f.model.t.value("threads.more"), "2"],
    ]);
    expect(ownedGroup(outer).contains(inner)).toBe(true);
    expect(link("nested-child-50")).toBeNull();
    const readsBefore = pageCalls(f.t).length;
    expect(footers[0]!.disabled).toBe(false);
    footers[0]!.focus();
    await act(async () => { footers[0]!.click(); });
    await act(async () => { await settle(f.t, f.db); });
    expect(link("nested-child-50")).not.toBeNull();
    expect(document.activeElement).toBe(treeItem(link("nested-child-50")));
    expect(pageCalls(f.t).slice(readsBefore).map(call => call.args)).toEqual([{ parent: "nested", archived: "exclude", limit: 50, cursor: expect.any(String) }]);
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("gates child reads behind the hidden phone drawer", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "parent", capabilities: ["thread.tags"], configure(db) {
    db.threads = { parent: summary("parent", { tags: ["pin"], has_children: true }), child: summary("child", { parent_thread_id: "parent" }) };
    db.details.parent = details("parent");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const style = document.createElement("style"); style.textContent = ".shell{--thread-sidebar-mode:drawer}"; document.head.append(style);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarOpenParents: [JSON.stringify(["pins", "parent"])] });
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    expect(pageCalls(f.t).filter(call => (call.args as { parent?: string }).parent === "parent")).toHaveLength(0);
    const allCount = () => host.querySelector('section[aria-label="All"] .tgroup-count')?.textContent;
    expect(allCount()).toBe("Threads: 0");
    const open = host.querySelector<HTMLButtonElement>('button[aria-label="Open thread list"]');
    expect(open).not.toBeNull();
    await act(async () => { open!.click(); await settle(f.t, f.db); });
    expect(pageCalls(f.t).filter(call => (call.args as { parent?: string }).parent === "parent")).toHaveLength(1);
    expect(allCount()).toBe("Threads: 0");
  } finally { render(null, host); host.remove(); style.remove(); f.model.dispose(); f.data.stop(); }
});

it("projects the final child continuation treeitem and focuses the first newly accepted child", async () => {
  const children = Object.fromEntries(Array.from({ length: 51 }, (_, index) => {
    const id = `child-${String(index).padStart(2, "0")}`;
    return [id, summary(id, { parent_thread_id: "parent" })];
  }));
  const f = await fixtureModel({ route: "conversation", threadId: "parent", configure(db) {
    db.threads = { parent: summary("parent"), ...children };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const link = (id: string) => host.querySelector<HTMLAnchorElement>(`.side-list a[href="#/conversation/${id}"]`);
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: change => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    const parent = link("parent")!;
    expect(parent).toBeTruthy();
    expect(pageCalls(f.t).some(call => (call.args as { parent?: string }).parent === "parent")).toBe(false);
    await act(async () => { parent.closest("[data-thread-row]")!.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label]:not([aria-haspopup])')!.click(); });
    await act(async () => { await settle(f.t, f.db); });
    const tree = link("parent")!.closest('[role="tree"]')!;
    const continuation = tree.querySelector<HTMLButtonElement>('button[id^="thread-tree-more-"][role="treeitem"]')!;
    expect(continuation).toBeTruthy();
    expect(tree.querySelectorAll('[role="treeitem"][aria-level="2"]')).toHaveLength(51);
    expect(continuation.parentElement?.lastElementChild).toBe(continuation);
    const lastChild = treeItem(link("child-49"))!;
    lastChild.focus();
    await act(async () => { lastChild.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(continuation);
    expect(continuation.tabIndex).toBe(0);
    continuation.focus();
    await act(async () => { continuation.click(); });
    await act(async () => { await settle(f.t, f.db); });
    expect(link("child-50")).not.toBeNull();
    expect(document.activeElement).toBe(treeItem(link("child-50")));
    expect(tree.querySelector('button[id^="thread-tree-more-"][role="treeitem"]')).toBeNull();
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("keeps the child More continuation, its label and its action through a held hint re-read (#532)", async () => {
  const children = Object.fromEntries(Array.from({ length: 51 }, (_, index) => {
    const id = `child-${String(index).padStart(2, "0")}`;
    return [id, summary(id, { parent_thread_id: "parent" })];
  }));
  let hold = false;
  const childPage = (call: { command: string; args?: unknown }) => call.command === "thread.list" && (call.args as { parent?: string; count_only?: boolean }).parent === "parent" && !(call.args as { count_only?: boolean }).count_only;
  const f = await fixtureModel({ route: "conversation", threadId: "parent", ownerResponds: call => !(hold && childPage(call)), configure(db) {
    db.threads = { parent: summary("parent"), ...children };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const link = (id: string) => host.querySelector<HTMLAnchorElement>(`.side-list a[href="#/conversation/${id}"]`);
  const more = () => host.querySelector<HTMLButtonElement>('button[id^="thread-tree-more-"][role="treeitem"]');
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: change => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    await act(async () => { link("parent")!.closest("[data-thread-row]")!.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label]:not([aria-haspopup])')!.click(); });
    await act(async () => { await settle(f.t, f.db); });
    const continuation = more()!;
    const label = f.model.t.value("threads.more");
    expect(continuation.textContent).toBe(label);
    hold = true;
    const reread = f.t.request("thread.list", call => childPage(call));
    await act(async () => { f.t.push({ t: "resync" }); await reread; });
    expect(more()).toBe(continuation);
    expect(continuation.textContent).toBe(label);
    expect(continuation.getAttribute("aria-disabled")).toBeNull();
    expect(continuation.closest('[role="group"]')?.getAttribute("aria-busy")).toBeNull();
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("keeps status updates in place, persists child folds, and moves a pinned row only after the owner event", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["thread.tags", "thread.cwds"], configure(db) {
    db.threads = { lead: summary("lead", { cwd: "/alpha" }), child: summary("child", { cwd: "/beta", parent_thread_id: "lead", awaiting_named_count: 1 }), other: summary("other", { cwd: "/alpha", tags: ["project"] }) };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const designs = DESIGNS;
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, designs));
  const link = (id: string) => host.querySelector<HTMLAnchorElement>(`.side-list a[href="#/conversation/${id}"]`);
  const sides = () => [...host.querySelectorAll(".side-list [data-thread-row] a")].map(el => el.id);
  const hint = async () => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["other"], list: true }); await settle(f.t, f.db); };
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    const leadLink = link("lead")!;
    const parent = treeItem(leadLink)!;
    const tree = parent.closest('[role="tree"]')!;
    expect(parent.getAttribute("aria-level")).toBe("1");
    expect(parent.getAttribute("aria-setsize")).toBe("2");
    expect(parent.getAttribute("aria-expanded")).toBe("false");
    expect(tree.querySelectorAll('[role="treeitem"][tabindex="0"]')).toHaveLength(1);
    expect(link("child")).toBeNull();
    expect(leadLink.closest("[data-thread-row]")?.querySelector('button[aria-expanded][aria-label]:not([aria-haspopup])')?.getAttribute("aria-expanded")).toBe("false");
    expect(leadLink.closest("[data-thread-row]")?.querySelector('button[aria-expanded][aria-label]:not([aria-haspopup])')?.getAttribute("aria-label")).toContain(translator("en")("sidebar.childrenAwaiting", { n: "1+" }));
    const open = (key: string) => press(treeItem(link("lead"))!, key);
    await act(async () => { open("ArrowRight"); await flush(); });
    await act(async () => { await flush(); await settle(f.t, f.db); await flush(); await settle(f.t, f.db); });
    const child = treeItem(link("child"))!;
    expect(child.getAttribute("aria-level")).toBe("2");
    expect(child.getAttribute("aria-posinset")).toBe("1");
    expect(child.getAttribute("aria-setsize")).toBe("1");
    expect(treeItem(link("lead"))!.getAttribute("aria-expanded")).toBe("true");
    parent.focus();
    await act(async () => { open("ArrowDown"); });
    expect(document.activeElement).toBe(child);
    expect(child.tabIndex).toBe(0);
    await act(async () => { child.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(document.activeElement).toBe(treeItem(link("lead")));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(prefs.peek().sidebarOpenParents).toEqual([JSON.stringify(["all", "lead"])]);
    const order = sides(), other = link("other")!;
    f.db.threads.other = { ...f.db.threads.other!, activity: "running" };
    await act(hint);
    expect(sides()).toEqual(order);
    expect(link("other")).toBe(other);
    expect(other.querySelector('[data-status="running"] svg')).not.toBeNull();
    await act(async () => { open("ArrowLeft"); });
    expect(link("child")).toBeNull();
    expect(treeItem(link("lead"))).toBe(parent);
    expect(document.activeElement).toBe(parent);
    await act(async () => { host.querySelector<HTMLButtonElement>('.side-list section[aria-label="All"] .tgroup-toggle[aria-expanded="true"]')!.click(); });
    expect(link("lead")).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>('.side-list section[aria-label="All"] .tgroup-toggle[aria-expanded="false"]')!.click(); await flush(); });
    await act(async () => { await flush(); await settle(f.t, f.db); });
    await act(async () => { open("ArrowRight"); await flush(); });
    await act(async () => { await flush(); await settle(f.t, f.db); });
    expect(link("child")).not.toBeNull();
    await act(async () => { link("other")!.parentElement!.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!.click(); });
    const pin = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(el => el.textContent === "Pin")!;
    await act(async () => { pin.click(); await settle(f.t, f.db); });
    expect(f.t.calls("thread.tag").at(-1)?.args).toEqual({ thread_ids: ["other"], add: ["pin"] });
    expect(sides()).toEqual(order);
    expect(f.model.bandFeedback.peek().feedback.peek()).toBeUndefined();
    await act(hint);
    expect(host.querySelectorAll('.side-list a[href="#/conversation/other"]')).toHaveLength(1);
    expect(sides().slice(1)).toEqual(order.filter(id => id !== other.id));
    expect(host.querySelector('.side-list section')?.getAttribute("aria-label")).toBe("Pinned");
  } finally { render(null, host); host.remove(); document.head.querySelector("#test-styles")?.remove(); f.model.dispose(); f.data.stop(); }
});

it("keeps the owner's created order on status hints and inserts a new Thread at the head on reread", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
    const cwd = "/alpha";
    db.threads = {
      child: summary("child", { cwd, parent_thread_id: "lead" }),
      other: summary("other", { cwd }),
      lead: summary("lead", { cwd }),
    };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id, { cwd });
    const answer = db.answer.bind(db);
    db.answer = call => call.command === "thread.create"
      ? { ok: true, result: details("new", { cwd }) }
      : answer(call);
  } });
  const host = document.createElement("div");
  document.body.append(host);
  const prefs = signal<ReturnType<typeof loadPrefs>>({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarOpenParents: [JSON.stringify(["all", "lead"]) ] });
  const order = () => [...host.querySelectorAll<HTMLAnchorElement>(".side-list [data-thread-row] a")].map(el => el.href.split("/").at(-1));
  const hint = async (id: string) => {
    f.t.push({ t: "changed", config_changed: false, thread_ids: [id], list: true });
    await settle(f.t, f.db);
  };
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); await flush(); await settle(f.t, f.db); await settle(f.t, f.db); });
    expect(order()).toEqual(["other", "lead"]);
    f.db.threads.other = { ...f.db.threads.other!, activity: "tools", updated_at: "2099-01-01T00:00:00Z" };
    await act(() => hint("other"));
    expect(order()).toEqual(["other", "lead", "child"]);
    await act(async () => {
      const creating = f.model.createThread();
      await settle(f.t, f.db);
      await creating;
    });
    expect(f.t.calls("thread.create")).toHaveLength(1);
    expect(order()).toEqual(["other", "lead", "child"]);
    f.db.threads = { new: summary("new", { cwd: "/alpha" }), ...f.db.threads };
    f.db.details.new = details("new", { cwd: "/alpha" });
    const priorReads = f.t.calls("thread.list").length;
    await act(() => hint("new"));
    expect(order()).toEqual(["new", "other", "lead", "child"]);
    // All was complete, so the reread asks for pages until the cursor ends (Studio issue 587).
    expect(f.t.calls("thread.list").slice(priorReads).map(call => call.args))
      .toContainEqual({ roots: true, order: "created", limit: PAGE_LIMIT });
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("combines visible sidebar filters and continues the owner's filtered All page", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["thread.tags", "thread.cwds"], configure(db) {
    const match = { cwd: "/project", tags: ["project"], awaiting_named_count: 1 };
    db.threads = {
      lead: summary("lead", { ...match, title: "needle lead", tags: ["project", "pin"] }),
      later: summary("later", { ...match, title: "needle later" }),
      archived: summary("archived", { ...match, title: "needle archived", archived_at: "2026-01-01T00:00:00Z" }),
      quiet: summary("quiet", { ...match, title: "needle quiet", awaiting_named_count: 0 }),
      other: summary("other", { ...match, title: "other" }),
      directory: summary("directory", { ...match, title: "needle elsewhere", cwd: "/elsewhere" }),
      tag: summary("tag", { ...match, title: "needle untagged", tags: [] }),
    };
    db.details.lead = details("lead");
    const answer = db.answer.bind(db);
    db.answer = call => {
      const args = call.args as ThreadListArgs;
      // The sidebar's own awaiting read carries no filter.
      if (call.command !== "thread.list" || args.thread_ids || args.state || !args.awaiting || args.query === undefined) return answer(call);
      expect(args).toMatchObject({ query: "needle", cwd: "/project", awaiting: "human", order: "created" });
      const rows: ThreadSummary[] = Object.values(db.threads);
      const matching = rows.filter(row => row.title.startsWith(args.query!) && row.cwd === args.cwd
        && (args.tags ?? []).every(tag => row.tags?.includes(tag)) && !!row.awaiting_named_count
        && (args.archived === "include" || (args.archived === "only") === !!row.archived_at));
      if (!args.archived && !args.cursor) return { ok: true, result: { items: matching.slice(0, 1), next_cursor: "owner-next" } };
      if (!args.archived) expect(args.cursor).toBe("owner-next");
      return { ok: true, result: { items: args.cursor ? matching.slice(1) : matching } };
    };
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarClosedBands: [] });
  const context = { model: f.model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const band = (name: string) => host.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
  const links = (name: string) => [...band(name).querySelectorAll<HTMLAnchorElement>('a[href^="#/conversation/"]')].map(link => link.hash.split("/").at(-1));
  const choose = async (name: string) => {
    await act(async () => { host.querySelector<HTMLButtonElement>('button[title="Filters"]')!.click(); });
    await act(async () => { await settle(f.t, f.db); });
    const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === name);
    expect(option, name).toBeDefined();
    await act(async () => { option!.click(); });
  };
  const clock = manualScheduler();
  try {
    await act(async () => { render(<App context={context} />, host, clock.scheduler); await settle(f.t, f.db); });
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search threads"]')!;
    await act(async () => { search.value = "needle"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    await choose("Tag: project");
    await choose("Directory: /project");
    await choose("Awaiting you");
    await act(async () => { clock.advance(200); await settle(f.t, f.db); });
    expect(links("All")).toEqual([]);
    expect(links("Pinned")).toEqual(["lead"]);
    expect(links("Archived")).toEqual(["archived"]);
    const more = () => [...band("All").querySelectorAll("button")].find(button => buttonAccessibleName(button) === "Show more threads");
    const opener = more()!;
    const receipt = f.t.request("thread.list", call => (call.args as { cursor?: string }).cursor === "owner-next");
    await act(async () => { opener.focus(); opener.click(); });
    const call = await receipt;
    expect(more()).toBe(opener);
    expect(document.activeElement).toBe(opener);
    expect(opener.getAttribute("aria-disabled")).toBe("true");
    const accepted = signalArrival(() => f.data.listThreadIds.value.includes("later") ? true : undefined);
    try {
      await act(async () => { f.t.ok(call.id, { items: [f.db.threads.later] }); await accepted.promise; });
    } finally { accepted.dispose(); }
    expect(links("All")).toEqual(["later"]);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each([
  { from: {}, to: { tags: ["new"] }, next: "matching", old: ["lead", "archived"] },
  { from: { query: "search" }, to: {}, next: "matching", old: ["lead", "archived"] },
])("retires old sidebar cuts before accepting the replacement filter $to", async ({ from, to, next, old }) => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["thread.tags"], configure(db) {
    db.threads = {
      lead: summary("lead", { title: "search lead", tags: ["pin"] }),
      archived: summary("archived", { title: "search archived", archived_at: "2024-01-01T00:00:00Z" }),
      matching: summary("matching", { tags: ["new"] }),
    };
    db.details.lead = details("lead");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  prefs.value = { ...prefs.peek(), sidebarClosedBands: [] };
  const context = { model: f.model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const row = (id: string) => host.querySelector(`.side-list a[href="#/conversation/${id}"]`);
  const isReplacement = (args: ThreadListArgs) => !args.thread_ids && !args.state && args.query === undefined
    && (to.tags?.every(tag => args.tags?.includes(tag)) ?? true);
  const clock = manualScheduler();
  try {
    await act(async () => { render(<App context={context} />, host, clock.scheduler); await settle(f.t, f.db); });
    await act(async () => { f.data.setListFilter(from); await settle(f.t, f.db); });
    f.data.reads.clear(); // Require a wire reply for the replacement, even when clearing back to the initial query.
    for (const id of old) expect(row(id)).not.toBeNull();
    const mainRead = f.t.request("thread.list", call => isReplacement(call.args as ThreadListArgs) && !(call.args as ThreadListArgs).archived);
    const archiveRead = f.t.request("thread.list", call => isReplacement(call.args as ThreadListArgs) && (call.args as ThreadListArgs).archived === "only");
    const pinnedRead = f.t.request("thread.list", call => isReplacement(call.args as ThreadListArgs) && (call.args as ThreadListArgs).archived === "exclude" && (call.args as ThreadListArgs).tags?.includes("pin") === true);
    await act(async () => f.data.setListFilter(to));
    const main = await mainRead;
    for (const id of old) expect(row(id)).toBeNull();
    expect(row(next)).toBeNull();
    const accepted = signalArrival(() => f.data.listThreadIds.value.includes(next) ? true : undefined);
    try {
      await act(async () => { f.t.ok(main.id, { items: [f.db.threads[next]] }); await accepted.promise; });
    } finally { accepted.dispose(); }
    const bands = await Promise.all([archiveRead, pinnedRead]);
    expect(row(next)).not.toBeNull();
    for (const id of old) expect(row(id)).toBeNull();
    await act(async () => { for (const band of bands) f.t.ownerError(band.id, "invalid_args", "Fixture refused this band"); });
    expect(row(next)).not.toBeNull();
    for (const id of old) expect(row(id)).toBeNull();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("renders distinct shapes for the five approved status marks", () => {
  const host = document.createElement("div");
  render(<>{(["running", "awaiting", "error", "waiting", "idle"] as const).map(status => <StatusMark key={status} status={status} label={status} />)}</>, host);
  const arc = host.querySelector('[data-status="running"] circle');
  expect(arc?.getAttribute("pathLength")).toBe("100");
  expect(arc?.getAttribute("stroke-dasharray")).toBe("78 22");
  const svg = [...host.querySelectorAll("svg")];
  expect(svg).toHaveLength(5);
  expect(new Set(svg.map(icon => icon.innerHTML)).size).toBe(5);
  render(null, host);
});

it("reads owner catalogs only while the filter menu is open, independently of filtered rows", async () => {
  const f=await fixtureModel({route:"conversation",threadId:"lead",capabilities:["thread.tags","thread.cwds"],configure(db){
    db.threads={lead:summary("lead",{cwd:"/alpha",tags:["first"]}),other:summary("other",{cwd:"/beta",tags:["second"]})};
  }});
  const host=document.createElement("div"); document.body.append(host);
  const prefs=signal(loadPrefs({read:()=>null,write(){}},DESIGNS));
  const trigger=()=>host.querySelector<HTMLButtonElement>('.side-search [aria-haspopup="menu"]')!;
  const menu=()=>document.querySelector('[role="menu"]');
  const hints=async()=>{f.t.push({t:"changed",config_changed:false,thread_ids:[],list:false,index_changed:true});await settle(f.t,f.db);};
  try {
    await act(async()=>{render(<App context={{model:f.model,prefs,designs:DESIGNS,updatePrefs(){},submitToken:async()=>false}}/>,host);await settle(f.t,f.db);});
    expect(f.t.calls("thread.cwds")).toHaveLength(0);
    for (const key of ["ArrowDown", "Enter", " "]) {
      trigger().focus();
      await act(async()=>{trigger().dispatchEvent(new KeyboardEvent("keydown",{key,bubbles:true,cancelable:true}));});
      await act(async()=>{await settle(f.t,f.db);});
      expect(document.activeElement).toBe(menu()?.querySelector('[role="menuitem"]'));
      await act(async()=>trigger().click());
      expect(menu()).toBeNull();
    }
    await act(async()=>trigger().click());
    await act(async()=>{await settle(f.t,f.db);});
    expect(menu()?.textContent).toContain("Directory: /beta");
    await act(async()=>{f.data.setListFilter({cwd:"/missing"}); await settle(f.t,f.db);});
    expect(f.data.threadList.peek().items).toHaveLength(0);
    expect(menu()?.textContent).toContain("Directory: /beta");
    f.db.threads.extra=summary("extra",{cwd:"/gamma"});
    await act(hints);
    expect(menu()?.textContent).toContain("Directory: /gamma");
    const beta = [...menu()!.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "Directory: /beta")!;
    beta.focus();
    delete f.db.threads.other;
    await act(hints);
    expect(document.activeElement?.textContent).toBe("Directory: /gamma");
    const count=f.t.calls("thread.cwds").length;
    await act(async()=>trigger().click());
    await act(hints);
    expect(f.t.calls("thread.cwds")).toHaveLength(count);
    await act(async()=>trigger().click());
    await act(async()=>{await settle(f.t,f.db);});
    expect(menu()).not.toBeNull();
    await act(async()=>{f.model.openThread("extra"); await settle(f.t,f.db);});
    expect(menu()).toBeNull();
    const afterNavigation = f.t.calls("thread.cwds").length;
    await act(hints);
    expect(f.t.calls("thread.cwds")).toHaveLength(afterNavigation);
  } finally {render(null,host);host.remove();f.model.dispose();f.data.stop();}
});

it("renders overlapping pins as separate roots without reopening the pinned ancestor", () => {
  const parent = summary("parent", { cwd: "/alpha", has_children: true });
  const child = summary("child", { cwd: "/beta", parent_thread_id: "parent", has_children: true });
  const sibling = summary("sibling", { cwd: "/beta", parent_thread_id: "parent" });
  const grandchild = summary("grandchild", { cwd: "/beta", parent_thread_id: "child" });
  const page = (...rows: ThreadSummary[]): ChildPageState => ({ parent: fixtureThread(rows[0]?.parent_thread_id ?? "parent"), rows, items: rows.map(row => row.thread_id),
    loaded: true, loading: false, stale: false, loadingMore: false, error: undefined, nextCursor: undefined, partial: false });
  const pages = new Map([[childPageKey("parent", "exclude"), page(child, sibling)],
    [childPageKey("child", "exclude"), page(grandchild)]]);
  const facts = { pages, awaiting: [], ancestry: [], pinSet: true, pins: [parent, child], pinIds: ["parent", "child"], listed: [parent],
    archived: [], flat: false, visible: true, closed: [], selected: "child", allMore: false, archiveMore: false };
  const collapsed = sidebarTree({ ...facts, open: [] });
  expect(collapsed.revealBands).toEqual(["pins"]);
  expect(collapsed.revealParents).toEqual([]);
  expect(collapsed.demand.size).toBe(0);

  const open = [JSON.stringify(["pins", "parent"]), JSON.stringify(["pins", "child"])];
  const expanded = sidebarTree({ ...facts, open });
  expect([...expanded.demand.keys()]).toEqual([childPageKey("parent", "exclude"), childPageKey("child", "exclude")]);
  const t = translator("en");
  const host = document.createElement("div");
  const rows = new Map([parent, child, sibling, grandchild].map(row => [row.thread_id, row]));
  const row = (node: SidebarOccurrence) => <AppSidebarOccurrence key={node.occurrence} node={node} firstLoading={false} presentation={projectThread(rows.get(node.member.thread_id)!)}
    selected={facts.selected} t={t} lang="en" onFold={() => {}}
    group={node.children.length ? <div role="group">{node.children.map(row)}</div> : undefined} />;
  const links = (band: string, id: string) => host.querySelectorAll(`section[data-band="${band}"] a[href="#/conversation/${id}"]`);
  try {
    act(() => render(<>{expanded.groups.map(band => <section key={band.key} data-band={band.key}>{band.roots.map(row)}</section>)}</>, host));
    expect(links("pins", "child")).toHaveLength(1);
    expect(links("pins", "child")[0]?.getAttribute("aria-current")).toBe("true");
    expect(links("all", "child")).toHaveLength(0);
    expect(links("pins", "sibling")).toHaveLength(1);
    expect(links("pins", "grandchild")).toHaveLength(1);
    expect(links("all", "sibling")).toHaveLength(0);
  } finally { act(() => render(null, host)); }
});

it('settles the mounted tag session while hidden and ignores late results after retargeting', async () => {
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities: ['thread.tags'], configure(db) {
    db.threads = { lead: summary('lead', { tags: ['old'] }), other: summary('other') };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement('div'); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const panel = () => host.querySelector<HTMLElement>('dialog[open]:has(input[aria-label="Tag to add"])');
  const button = (label: string) => [...panel()!.querySelectorAll<HTMLButtonElement>('button')].find(el => buttonAccessibleName(el) === label)!;
  const field = () => panel()!.querySelector<HTMLInputElement>('input[aria-label="Tag to add"]')!;
  const input = (value: string) => { field().value = value; field().dispatchEvent(new Event('input', { bubbles: true })); };
  const stage = async (value: string) => { await act(async () => input(value)); await act(async () => button('Add to list').click()); };
  const open = async (id: string) => { await act(async () => {
    host.querySelector(`.side-list a[href="#/conversation/${id}"]`)!.parentElement!.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click();
  }); await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(el => el.textContent === 'Edit tags…')!.click();
  }); };
  const apply = () => button('Apply');
  const close = async () => { await act(async () => button('Close').click()); };
  const finish = async (tag: string) => {
    const call = f.t.calls('thread.tag').at(-1)!;
    await act(async () => { f.db.answered.add(call.id); f.t.ok(call.id, { changed: ['lead'], unchanged: [], not_found: [], add: [tag], remove: [] }); await flush(); });
  };
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    await open('lead'); await stage('new-tag');
    await act(async () => { apply().click(); await flush(); });
    await close(); await open('lead');
    expect(apply().getAttribute("aria-disabled")).toBe("true"); expect(field().disabled).toBe(true);
    expect(f.t.calls('thread.tag')).toHaveLength(1);
    await close();
    const reads = f.t.calls('thread.list').length;
    await finish('new-tag');
    expect(f.t.calls('thread.list')).toHaveLength(reads);
    await open('lead');
    expect(apply().getAttribute("aria-disabled")).toBe("true");
    expect(field().disabled).toBe(false);
    expect(panel()?.textContent).not.toContain('new-tag');
    f.db.threads.lead = summary('lead', { ...f.db.threads.lead!, tags: ['old', 'new-tag'] });
    await act(async () => { f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: true }); await settle(f.t, f.db); });
    expect(f.model.data.threadRows.value.get('lead')?.tags).toEqual(['old', 'new-tag']);
    expect(panel()?.textContent).toContain('new-tag');
    await stage('old-request'); await act(async () => input('raw-a'));
    await act(async () => { apply().click(); await flush(); });
    await open('other');
    expect(field().value).toBe('');
    expect(panel()?.textContent).not.toContain('old-request');
    expect(apply().getAttribute("aria-disabled")).toBe("true");
    await stage('draft-b'); await finish('old-request');
    expect(panel()?.textContent).toContain('draft-b');
    expect(panel()?.textContent).not.toContain('old-request');
    expect(apply().disabled).toBe(false);
    expect(f.t.calls('thread.tag')).toHaveLength(2);
  } finally { render(null, host); host.remove(); document.head.querySelector("#test-styles")?.remove(); f.model.dispose(); f.data.stop(); }
});

it("bolds a background completion only after the list hint and clears on open or local mark", async () => {
  const first = { node_id: "a", at: "2026-01-01T00:00:00Z" };
  const second = { node_id: "b", at: "2026-01-02T00:00:00Z" };
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  let visible = true;
  const writes: unknown[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["thread.tags"], unreadPreferences: {
    marks: () => prefs.value.sidebarUnread ?? [],
    update: change => { const old = prefs.peek().sidebarUnread ?? []; const records = change(old); if (records === old) return; writes.push(records); prefs.value = { ...prefs.peek(), sidebarUnread: records }; },
    visible: () => visible,
  }, configure(db) {
    db.threads = { lead: summary("lead", { cwd: "/one" }), other: summary("other", { cwd: "/one", last_end_message: first }) };
    db.details.other = details("other", { last_end_message: second });
  } });
  const host = document.createElement("div"); document.body.append(host);
  const link = () => host.querySelector<HTMLAnchorElement>('.side-list a[href="#/conversation/other"]')!;
  const unread = () => !!link().querySelector("strong[data-unread]");
  const hint = async (detail = false) => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["other"], list: true }); await settle(f.t, f.db); };
  const end = (marker: typeof first) => { f.db.threads.other = summary("other", { ...f.db.threads.other, last_end_message: marker }); };
  const mark = async (label: string) => {
    await act(async () => { link().parentElement!.querySelector<HTMLButtonElement>("[aria-haspopup=menu]")!.click(); });
    const item = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((button) => button.textContent === label)!;
    await act(async () => { item.click(); await settle(f.t, f.db); });
  };
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    expect(unread()).toBe(false);
    expect(prefs.peek().sidebarUnread?.filter(r => r.thread === "other")).toEqual([
      { thread: "other", node: "a", manual: false },
    ]);
    f.db.threads.other = { ...f.db.threads.other!, title: "Renamed" };
    await act(() => hint());
    expect(unread()).toBe(false);
    f.db.threads.other = summary("other", { ...f.db.threads.other, last_end_message: second });
    expect(unread()).toBe(false);
    // List pages only: rows read by ID (the open Thread's own row, #103) and the pinned band's read are not pages.
    const pages = () => f.t.calls("thread.list").filter(call => { const args = call.args as { thread_ids?: string[]; tags?: string[] }; return !args.thread_ids && !args.tags; }).length;
    const reads = pages();
    await act(() => hint());
    expect(f.t.calls("thread.list").filter(call => (call.args as { thread_ids?: string[] }).thread_ids?.includes("other")).length).toBeGreaterThan(0);
    expect(pages()).toBeGreaterThan(reads);
    const settledPages = pages();
    expect(unread()).toBe(true);
    await mark("Mark as read");
    expect(unread()).toBe(false);
    await mark("Mark as unread");
    expect(unread()).toBe(true);
    expect(pages()).toBe(settledPages);
    await act(async () => { f.model.openThread("other"); await settle(f.t, f.db); });
    expect(unread()).toBe(false);
    expect(prefs.peek().sidebarUnread?.find(r => r.thread === "other")?.node).toBe("b");
    end(first);
    const writesAfterOpen = writes.length;
    const detailReadsAfterOpen = f.t.calls("thread.get").length;
    await act(() => hint());
    expect(unread()).toBe(true);
    expect(writes).toHaveLength(writesAfterOpen);
    expect(f.t.calls("thread.get")).toHaveLength(detailReadsAfterOpen + 1);
    f.db.details.other = details("other", { last_end_message: first });
    await act(() => hint(true));
    expect(unread()).toBe(false);
    visible = false;
    end(second);
    f.db.details.other = details("other", { last_end_message: second });
    const writesBeforeHidden = writes.length;
    await act(() => hint(true));
    expect(unread()).toBe(true);
    expect(writes).toHaveLength(writesBeforeHidden);
    visible = true;
    await act(() => hint(true)); // same detail ID is not a new visible completion
    expect(unread()).toBe(true);
    await act(async () => { f.model.showView("inbox"); f.model.openThread("other"); await settle(f.t, f.db); });
    expect(unread()).toBe(false);
  } finally { render(null, host); host.remove(); document.head.querySelector("#test-styles")?.remove(); f.model.dispose(); f.data.stop(); }
});

it("keeps the bulk checkbox separate while the rest of its heading toggles", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const selected: boolean[] = [], toggled: boolean[] = [];
  const fold = { open: false, show: "Open", hide: "Close", onToggle: () => toggled.push(!fold.open) };
  try {
    await act(async () => render(<ThreadGroup label="folder" count={countFact(3)} selectLabel="Select folder" onSelect={value => selected.push(value)} fold={fold} />, host));
    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const toggle = host.querySelector<HTMLButtonElement>(".tgroup-toggle")!;
    expect(toggle.className).toBe("btn tgroup-toggle");
    expect(host.querySelector<HTMLElement>(".tgroup")?.dataset.groupHeading).toBe("section");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("aria-label")).toBe("folder, 3");
    expect(accessibleDescription(toggle)).toBe("Open");
    expect(toggle.querySelector(".tgroup-chevron .i")).not.toBeNull();
    expect(toggle.contains(checkbox)).toBe(false);
    expect(host.querySelectorAll("button")).toHaveLength(1);
    await act(async () => checkbox.click());
    expect(selected).toEqual([true]);
    expect(toggled).toEqual([]);
    await act(async () => toggle.click());
    expect(toggled).toEqual([true]);
  } finally { render(null, host); host.remove(); }
});

it("shows every pinned Thread older than the loaded page and marks lower-bound awaiting counts with +", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "new0", capabilities: ["thread.tags"], configure(db) {
    db.threads = {};
    // The owner lists newest first: 50 unpinned Threads, then 60 older pinned ones.
    for (let n = 0; n < 50; n++) db.threads[`new${n}`] = summary(`new${n}`, n === 0 ? { awaiting_named_count: 17, awaiting_named_count_exact: false } : n === 1 ? { awaiting_named_count: 2 } : {});
    for (let n = 0; n < 60; n++) db.threads[`old${n}`] = summary(`old${n}`, { tags: ["pin"] });
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
    const answer = db.answer.bind(db);
    db.answer = call => {
      const args = (call.args ?? {}) as { thread_ids?: string[]; tags?: string[]; limit?: number; cursor?: string };
      const archivedRead = (call.args as { archived?: string } | undefined)?.archived !== undefined;
      if (call.command !== "thread.list" || args.thread_ids || args.tags || archivedRead) return answer(call);
      const all = Object.values(db.threads), start = Number(args.cursor ?? 0), end = start + (args.limit ?? 50);
      return { ok: true, result: { items: all.slice(start, end), ...(end < all.length ? { next_cursor: String(end) } : {}) } };
    };
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const band = (name: string) => host.querySelector<HTMLElement>(`.side-list section[aria-label="${name}"]`)!;
  const row = (id: string) => band("All").querySelector(`a[href="#/conversation/${id}"]`)!;
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    expect(f.data.threadList.peek().items).toHaveLength(50);
    expect(band("Pinned").querySelectorAll("a.tree-link")).toHaveLength(60);
    expect(band("Pinned").querySelector('a[href="#/conversation/old59"]')).not.toBeNull();
    expect(row("new0").querySelector(".count")?.textContent).toBe("9+");
    expect(accessibleDescription(row("new0").closest('[role="treeitem"]')!)).toContain("17+");
    expect(row("new1").querySelector(".count")?.textContent).toBe("2");
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("keeps archived Threads out of All and shows them with their children in a closed Archive band (#126)", async () => {
  const archivedAt = { archived_at: "2026-01-02T00:00:00Z" };
  const f = await fixtureModel({ route: "conversation", threadId: "live", capabilities: ["thread.tags"], configure(db) {
    db.threads = {
      live: summary("live"),
      arch: summary("arch", archivedAt),
      archKid: summary("archKid", { ...archivedAt, parent_thread_id: "arch" }),
      // An archived child whose parent is listed: a root in Archive, absent from All.
      stray: summary("stray", { ...archivedAt, parent_thread_id: "live" }),
    };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const band = (name: string) => host.querySelector<HTMLElement>(`.side-list section[aria-label="${name}"]`);
  const links = (name: string) => [...band(name)?.querySelectorAll<HTMLAnchorElement>("a.tree-link") ?? []].map(link => link.getAttribute("href")!.replace("#/conversation/", ""));
  const toggle = (name: string) => band(name)!.querySelector<HTMLButtonElement>(".tgroup-toggle")!;
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    // All is Core's default (archived excluded): no archived Thread and no child chip for the archived child.
    expect(links("All")).toEqual(["live"]);
    expect(band("All")!.querySelector('button[aria-expanded][aria-label^="Children"]')).toBeNull();
    // Archive is the last band, closed by default.
    expect([...host.querySelectorAll(".side-list section")].map(section => section.getAttribute("aria-label")).at(-1)).toBe("Archived");
    expect(toggle("Archived").getAttribute("aria-expanded")).toBe("false");
    expect(links("Archived")).toEqual([]);
    await act(async () => { toggle("Archived").click(); });
    expect(toggle("Archived").getAttribute("aria-expanded")).toBe("true");
    // Children start collapsed under their archived parent; the stray child is a root.
    expect(links("Archived")).toEqual(["arch", "stray"]);
    const chip = band("Archived")!.querySelector<HTMLButtonElement>('a[href="#/conversation/arch"]')!.parentElement!.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(chip.getAttribute("aria-label")).toBe("Children available");
    await act(async () => { chip.click(); await flush(); });
    await act(async () => { await flush(); await settle(f.t, f.db); });
    expect(links("Archived")).toEqual(["arch", "archKid", "stray"]);
    const archiveTree = band("Archived")!.querySelector('[role="tree"]')!;
    expect(treeItem(archiveTree.querySelector('a[href="#/conversation/archKid"]'))?.getAttribute("aria-level")).toBe("2");
    expect(treeItem(archiveTree.querySelector('a[href="#/conversation/stray"]'))?.getAttribute("aria-posinset")).toBe("2");
    expect(prefs.peek().sidebarOpenParents).toContain(JSON.stringify(["archive", "arch"]));
    expect(band("Archived")!.querySelector('a[href="#/conversation/archKid"]')!.closest(".thread-item-child")).not.toBeNull();
    expect(band("Archived")!.querySelector('a[href="#/conversation/stray"]')!.closest(".thread-item-child")).toBeNull();
    await act(async () => { toggle("Archived").click(); });
    expect(links("Archived")).toEqual([]);
    // Archiving moves a Thread on the owner's hint: out of All, into Archive.
    f.db.threads.live = { ...f.db.threads.live!, archived_at: "2026-01-03T00:00:00Z" } as ReturnType<typeof summary>;
    await act(async () => { f.t.push({ t: "changed", config_changed: false, thread_ids: ["live"], list: true }); await settle(f.t, f.db); });
    expect(links("All")).toEqual([]);
    if (toggle("Archived").getAttribute("aria-expanded") === "false") {
      await act(async () => { toggle("Archived").click(); });
    }
    expect(links("Archived")).toContain("live");
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("shows an archived pin only in Archive (#126)", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "live", capabilities: ["thread.tags"], configure(db) {
    db.threads = {
      live: summary("live"),
      kept: summary("kept", { archived_at: "2026-01-02T00:00:00Z", tags: ["pin"] }),
      keptKid: summary("keptKid", { archived_at: "2026-01-02T00:00:00Z", parent_thread_id: "kept" }),
    };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const band = (name: string) => host.querySelector<HTMLElement>(`.side-list section[aria-label="${name}"]`);
  const links = (name: string) => [...band(name)?.querySelectorAll<HTMLAnchorElement>("a.tree-link") ?? []].map(link => link.getAttribute("href")!.replace("#/conversation/", ""));
  try {
    await act(async () => { render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: (change: Parameters<DesignContext["updatePrefs"]>[0]) => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host); await settle(f.t, f.db); });
    expect(band("Pinned")).toBeNull();
    expect(links("All")).toEqual(["live"]);
    await act(async () => { band("Archived")!.querySelector<HTMLButtonElement>(".tgroup-toggle")!.click(); });
    expect(links("Archived")).toEqual(["kept"]);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(["same owner", "different owner", "different owner initially unreachable"])("qualifies sidebar rows and child totals for %s at the same path", async change => {
  const same = change === "same owner";
  const offline = change.endsWith("unreachable");
  const firstMark = "a".repeat(64);
  const capabilities = ["thread.tags"];
  const parent = summary("parent", { title: "Original parent", tags: ["pin"] });
  const child = summary("child", { title: "Expanded child", parent_thread_id: "parent", state: "running", activity: "running" });
  const f = await fixtureModel({ route: "inbox", capabilities, dataDir: "/data", ownerMark: firstMark, ownerResponds: () => true, configure(db) {
    db.threads = { parent, child };
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarOpenParents: [JSON.stringify(["pins", "parent"])] });
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const parentLink = () => host.querySelector('section[aria-label="Pinned"] a[href="#/conversation/parent"]');
  const parentRow = () => treeItem(parentLink());
  const childLink = () => parentRow()?.querySelector('[role="group"] a[href="#/conversation/child"]');
  const fold = () => parentRow()?.querySelector<HTMLButtonElement>('button[aria-expanded]:not([aria-haspopup])');
  const t = f.model.t.value;
  const shown = (title: string, running: boolean) => {
    const button = fold();
    if (!button) return false;
    const label = buttonAccessibleName(button);
    return parentLink()?.textContent?.includes(title) === true
      && childLink()?.textContent?.includes("Expanded child") === true
      && button.getAttribute("aria-expanded") === "true"
      && label.includes(t("sidebar.children", { n: "1" }))
      && label.includes(t("sidebar.childrenRunning", { n: "1" })) === running;
  };
  const show = async (ready: () => boolean, action: () => void) => {
    const publication = domPublication(host, ready);
    try { act(action); await publication.promise; } finally { publication.dispose(); }
  };
  const countRead = (state?: "running") => f.t.request("thread.list", call => {
    const args = call.args as ThreadListArgs & { count_only?: boolean };
    return args.parent === "parent" && args.archived === "exclude" && args.count_only === true && args.state === state;
  });
  const holdCounts = () => ({ total: countRead(), running: countRead("running") });
  const answer = (call: Awaited<ReturnType<typeof countRead>>) => {
    const result = f.db.answer(call);
    if (!result.ok) throw new Error(result.code);
    f.t.ok(call.id, result.result);
  };
  try {
    const initial = holdCounts();
    act(() => { render(<App context={context} />, host); });
    answer(await initial.total);
    const initialRunning = await initial.running;
    await show(() => shown("Original parent", true), () => answer(initialRunning));

    await act(async () => { f.t.drop(); });
    expect(shown("Original parent", true)).toBe(true);

    f.db.threads = { parent: { ...parent, title: "Replacement parent" }, child: { ...child, state: "completed", activity: "completed" } };
    const pins = f.t.request("thread.list", call => (call.args as ThreadListArgs).tags?.includes("pin") === true);
    const replacement = holdCounts();
    const second = { state: "connected" as const, info: { protocol_version: 5, instance_id: "i2", capabilities } };
    act(() => {
      f.t.open();
      f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/data",
        owner_mark: same ? firstMark : "b".repeat(64), owner: offline ? { state: "unreachable" } : second });
    });
    if (same) expect(shown("Original parent", true)).toBe(true);
    else {
      const gone = domPublication(host, () => !host.textContent?.includes("Original parent") && !host.textContent?.includes("Expanded child"));
      try { await gone.promise; } finally { gone.dispose(); }
      expect(f.data.childTotals.value.get(childPageKey("parent", "exclude"))).toBeUndefined();
    }
    if (offline) act(() => f.t.push({ t: "owner", event: "connected", owner: second }));

    const pinCall = await pins;
    await show(() => parentLink()?.textContent?.includes("Replacement parent") === true, () => answer(pinCall));
    if (same) expect(shown("Replacement parent", true)).toBe(true);
    else expect(buttonAccessibleName(fold()!)).not.toContain(t("sidebar.childrenRunning", { n: "1" }));

    answer(await replacement.total);
    const replacementRunning = await replacement.running;
    expect(shown("Replacement parent", true)).toBe(same);
    await show(() => shown("Replacement parent", false), () => answer(replacementRunning));
  } finally {
    await act(async () => { render(null, host); });
    host.remove(); f.model.dispose(); f.data.stop();
  }
});

it("keeps the pinned parent's fold tied to accepted scoped availability and totals", async () => {
  const f = await fixtureModel({ route: "inbox", capabilities: ["thread.tags"], ownerResponds: () => true, configure(db) { db.threads = { seed: summary("seed") }; } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context = { model: f.model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => false };
  const parent = () => treeItem(host.querySelector('section[aria-label="Pinned"] a[href="#/conversation/parent"]'));
  const fold = () => parent()?.querySelector<HTMLButtonElement>('button[aria-expanded]:not([aria-haspopup])') ?? null;
  const pinnedRow = () => f.data.pinnedThreads.value.find(row => row.thread_id === "parent");
  const accepted = () => f.data.childTotals.value.get(childPageKey("parent", "exclude"));
  const pinRead = () => f.t.request("thread.list", call => {
    const args = call.args as ThreadListArgs;
    return args.tags?.includes("pin") === true && args.parent === undefined && args.cursor === undefined;
  });
  const countRead = (state?: "running") => f.t.request("thread.list", call => {
    const args = call.args as ThreadListArgs & { count_only?: boolean };
    return args.parent === "parent" && args.archived === "exclude" && args.count_only === true && args.state === state;
  });
  const hint = () => f.t.push({ t: "changed", config_changed: false, thread_ids: ["child"], list: true });
  const replyList = async (read: ReturnType<typeof pinRead>) => {
    const call = await read;
    expect((call.args as ThreadListArgs).archived).toBe("exclude");
    const out = f.db.answer(call);
    if (!out.ok) throw new Error(out.code);
    f.t.ok(call.id, out.result);
  };
  const publish = async (ready: () => boolean, action: () => Promise<void>) => {
    const publication = signalArrival(() => ready() ? true : undefined);
    try { await act(async () => { await action(); await publication.promise; }); }
    finally { publication.dispose(); }
  };
  const pinned = summary("parent", { tags: ["pin"] });
  const live = summary("child", { parent_thread_id: "parent" });
  const archived = { ...live, archived_at: "2026-01-03T00:00:00Z" };
  const t = f.model.t.value;
  try {
    await publish(() => f.data.threadList.value.loaded, async () => { render(<App context={context} />, host); });
    f.db.threads = { parent: pinned, child: archived };
    const archivedOnly = pinRead();
    await publish(() => pinnedRow()?.has_children === false, async () => { hint(); await replyList(archivedOnly); });
    expect(parent()).not.toBeNull();
    expect(fold()).toBeNull();

    f.db.threads.child = live;
    const withLiveChild = pinRead();
    const firstCount = countRead(), firstRunning = countRead("running");
    await publish(() => pinnedRow()?.has_children === true, async () => { hint(); await replyList(withLiveChild); });
    expect(buttonAccessibleName(fold()!)).toBe(t("sidebar.childrenAvailable"));
    const one = t("sidebar.children", { n: "1" });
    await publish(() => accepted()?.count === 1, async () => {
      f.t.ok((await firstCount).id, { items: [], total: 1 });
      f.t.ok((await firstRunning).id, { items: [], total: 0 });
    });
    expect(buttonAccessibleName(fold()!)).toContain(one);

    // Hold the replacement Pins list so only the newly accepted zero can remove the fold.
    f.db.threads.child = archived;
    const refreshedPins = pinRead(), zero = countRead(), running = countRead("running");
    await act(async () => { hint(); await refreshedPins; await zero; });
    expect(buttonAccessibleName(fold()!)).toContain(one);
    await publish(() => accepted()?.count === 0, async () => {
      f.t.ok((await zero).id, { items: [], total: 0 });
      f.t.ok((await running).id, { items: [], total: 0 });
    });
    expect(parent()).not.toBeNull();
    expect(fold()).toBeNull();
    await publish(() => pinnedRow()?.has_children === false, () => replyList(refreshedPins));
    expect(parent()).not.toBeNull();
    expect(fold()).toBeNull();
  } finally {
    await act(async () => { render(null, host); });
    host.remove(); f.model.dispose(); f.data.stop();
  }
});

it("hides an archived child under a pinned parent and restores it on un-archive (#174)", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "parent", capabilities: ["thread.tags"], ownerResponds: () => true, configure(db) {
    db.threads = { parent: summary("parent", { tags: ["pin"] }), child: summary("child", { parent_thread_id: "parent" }) };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const band = (name: string) => host.querySelector<HTMLElement>(`.side-list section[aria-label="${name}"]`);
  const links = (name: string) => [...band(name)?.querySelectorAll<HTMLAnchorElement>("a.tree-link") ?? []].map(link => link.getAttribute("href")!.replace("#/conversation/", ""));
  const parent = () => treeItem(band("Pinned")?.querySelector('a[href="#/conversation/parent"]'));
  const fold = () => parent()?.querySelector<HTMLButtonElement>('button[aria-expanded]');
  const childUnderParent = () => parent()?.querySelector(':scope > [role="group"] a[href="#/conversation/child"]');
  const show = async (ready: () => boolean, action: () => void) => {
    const publication = domPublication(host, ready);
    try { act(action); await publication.promise; } finally { publication.dispose(); }
  };
  const hint = () => f.t.push({ t: "changed", config_changed: false, thread_ids: ["child"], list: true });
  try {
    await show(() => !!fold(), () => render(<App context={{ model: f.model, prefs, designs: DESIGNS, updatePrefs: change => { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; }, submitToken: async () => false }} />, host));
    if (fold()?.getAttribute("aria-expanded") === "false") {
      await show(() => links("Pinned").includes("child"), () => (fold() as HTMLButtonElement).click());
    } else {
      await show(() => links("Pinned").includes("child"), () => {});
    }
    f.db.threads.child = { ...f.db.threads.child!, archived_at: "2026-01-03T00:00:00Z" };
    await show(() => !!band("Archived") && !links("Pinned").includes("child"), hint);
    expect(links("All")).toEqual([]);
    await act(async () => { band("Archived")!.querySelector<HTMLButtonElement>(".tgroup-toggle")!.click(); });
    expect(links("Archived")).toEqual(["child"]);
    const { archived_at: _gone, ...restored } = f.db.threads.child! as ReturnType<typeof summary> & { archived_at?: string };
    f.db.threads.child = restored as ReturnType<typeof summary>;
    await show(() => !band("Archived") && !!childUnderParent(), hint);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("keeps an ancestor continuation after its last child folds in a Pinned branch", () => {
  const parent = summary("parent", { has_children: true });
  const first = summary("first", { parent_thread_id: "parent" });
  const tail = summary("tail", { parent_thread_id: "parent", has_children: true });
  const grandchild = summary("grandchild", { parent_thread_id: "tail" });
  const page = (rows: ThreadSummary[], nextCursor?: string): ChildPageState => ({ parent: fixtureThread(rows[0]?.parent_thread_id ?? "parent"), rows,
    items: rows.map(row => row.thread_id), loaded: true, loading: false, stale: false,
    loadingMore: false, error: undefined, nextCursor, partial: !!nextCursor, action: nextCursor ? "more" : undefined });
  const pages = new Map([[childPageKey("parent", "exclude"), page([first, tail], "parent-next")],
    [childPageKey("tail", "exclude"), page([grandchild])]]);
  const parentFold = JSON.stringify(["pins", "parent"]);
  const tailFold = JSON.stringify(["pins", "parent", "tail"]);
  const project = (open: string[]) => sidebarTree({ pages, open, awaiting: [], ancestry: [], pinSet: true, pins: [parent], pinIds: ["parent"],
    listed: [parent], archived: [], flat: false, visible: true, closed: [], allMore: false, archiveMore: false })
    .groups.find(band => band.key === "pins")!.roots[0]!;

  const expanded = project([parentFold, tailFold]);
  expect(expanded.children.at(-1)?.children.map(child => child.member.thread_id)).toEqual(["grandchild"]);
  expect(expanded.footer).toBe(true);

  const folded = project([parentFold]);
  const foldedTail = folded.children.at(-1);
  expect(foldedTail?.member.thread_id).toBe("tail");
  expect(foldedTail).toMatchObject({ expanded: false, children: [], footer: false });
  expect(folded.footer).toBe(true);
});

it("moves an expanded branch into Archive without showing children from the old scope", async () => {
  const archived_at = "2026-12-02T00:00:00Z";
  const f = await fixtureModel({ route: "conversation", threadId: "parent", configure(db) {
    db.threads = { parent: summary("parent"), liveChild: summary("liveChild", { parent_thread_id: "parent" }),
      archivedChild: summary("archivedChild", { parent_thread_id: "parent", archived_at }) };
    db.details.parent = details("parent");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarClosedBands: [] as string[] });
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const link = (band: string, id: string) => host.querySelector<HTMLAnchorElement>(`section[aria-label="${band}"] a[href="#/conversation/${id}"]`);
  const branch = (band: string) => treeItem(link(band, "parent"))?.querySelector(':scope > [role="group"]');
  const reads = () => pageCalls(f.t).filter(call => (call.args as { parent?: string }).parent === "parent");
  const expand = async (band: string) => {
    const item = treeItem(link(band, "parent"))!;
    item.focus();
    await act(async () => { press(item, "ArrowRight"); await flush(); });
  };
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    await expand("All");
    await act(async () => { await settle(f.t, f.db); });
    expect(branch("All")?.contains(link("All", "liveChild"))).toBe(true);
    f.db.threads.parent = summary("parent", { archived_at });
    await act(async () => { f.t.push({ t: "changed", list: true, config_changed: false, thread_ids: ["parent"] }); await settle(f.t, f.db); });
    expect(link("All", "parent")).toBeNull();
    const before = reads().length;
    await expand("Archived");
    expect(branch("Archived")?.getAttribute("aria-busy")).toBe("true");
    expect(branch("Archived")?.querySelector('a[href="#/conversation/liveChild"]')).toBeNull();
    expect(branch("Archived")?.querySelector('a[href="#/conversation/archivedChild"]')).toBeNull();
    await act(async () => { await settle(f.t, f.db); });
    expect(branch("Archived")?.contains(link("Archived", "archivedChild"))).toBe(true);
    expect(branch("Archived")?.querySelector('a[href="#/conversation/liveChild"]')).toBeNull();
    expect(reads().slice(before).map(call => call.args)).toEqual([{ parent: "parent", archived: "only", limit: 50 }]);
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("reveals a quiet grandchild through prefs, reading its missing ancestor by ID; a subsequent user fold wins", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "start", configure(db) {
    // "known" and "nested" are quiet: no list, active read or child page holds "nested" (Studio issue 587).
    db.threads = { start: summary("start"), root: summary("root"), nested: summary("nested", { parent_thread_id: "root" }),
      known: summary("known", { parent_thread_id: "nested" }), other: summary("other"), otherChild: summary("otherChild", { parent_thread_id: "other" }) };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
    db.details.unknown = details("unknown");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarClosedBands: ["all", "archive"] });
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const all = () => host.querySelector('section[aria-label="All"]')!;
  const link = (id: string) => all().querySelector(`a[href="#/conversation/${id}"]`);
  const toggle = () => all().querySelector<HTMLButtonElement>(".tgroup-toggle")!;
  const childReads = () => pageCalls(f.t).filter(c => (c.args as { parent?: string }).parent).map(c => c.args);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    await act(async () => { toggle().click(); f.model.openThread("unknown"); await settle(f.t, f.db); });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(childReads()).toEqual([]);
    const exactReads = () => f.t.calls("thread.list").flatMap(c => (c.args as { thread_ids?: string[] }).thread_ids ?? []);
    expect(exactReads()).not.toContain("nested");
    await act(async () => { f.model.openThread("known"); await settle(f.t, f.db); });
    await act(async () => { await settle(f.t, f.db); });
    // One level: the open Thread's parent is read by ID; the root is already held by All's read.
    expect(exactReads()).toContain("nested");
    expect(exactReads()).not.toContain("root");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(prefs.peek().sidebarOpenParents).toEqual(expect.arrayContaining(['["all","root"]', '["all","root","nested"]']));
    await act(async () => { await settle(f.t, f.db); });
    await act(async () => { await settle(f.t, f.db); });
    expect(link("known")?.getAttribute("aria-current")).toBe("true");
    expect(childReads()).toEqual([{ parent: "root", archived: "exclude", limit: 50 }, { parent: "nested", archived: "exclude", limit: 50 }]);
    const parent = treeItem(link("root"))!;
    parent.focus();
    await act(async () => { press(parent, "ArrowLeft"); await settle(f.t, f.db); });
    expect(link("known")).toBeNull();
    expect(parent.getAttribute("aria-expanded")).toBe("false");
    await act(async () => { toggle().click(); await settle(f.t, f.db); });
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(childReads()).toHaveLength(2);
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("holds band totals through folds and nested paging", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "parent", configure(db) {
    const archived_at = "2026-12-02T00:00:00Z";
    db.threads = { parent: summary("parent"), nested: summary("nested", { parent_thread_id: "parent" }),
      arch: summary("arch", { archived_at }), archChild: summary("archChild", { archived_at, parent_thread_id: "arch" }) };
    for (let i = 0; i < 51; i++) db.threads[`grand-${i}`] = summary(`grand-${i}`, { parent_thread_id: "nested" });
    // The count is the band's top-level rows (Studio issue 587): 53 roots page as 50+ then 53; children never count.
    for (let i = 0; i < 52; i++) db.threads[`root-${i}`] = summary(`root-${i}`);
    db.details.parent = details("parent");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const band = (name: string) => host.querySelector(`section[aria-label="${name}"]`)!;
  const count = (name: string) => band(name).querySelector(".tgroup-count")?.textContent;
  const link = (id: string) => band("All").querySelector(`a[href="#/conversation/${id}"]`);
  const expand = async (id: string) => { await act(async () => { press(treeItem(link(id))!, "ArrowRight"); }); await act(async () => { await settle(f.t, f.db); }); };
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    expect([count("All"), count("Archived")]).toEqual(["Threads: 50+", "Threads: 1"]);
    await act(async () => { void f.data.readThreadListAction("main", "more"); await settle(f.t, f.db); });
    expect(count("All")).toBe("Threads: 53");
    await expand("parent");
    await expand("nested");
    expect(count("All")).toBe("Threads: 53");
    await act(async () => {
      const group = treeItem(link("nested"))!.querySelector(':scope > [role="group"]')!;
      (group.lastElementChild as HTMLButtonElement).click();
      await settle(f.t, f.db);
    });
    await act(async () => { press(treeItem(link("parent"))!, "ArrowLeft"); await settle(f.t, f.db); });
    expect([count("All"), count("Archived")]).toEqual(["Threads: 53", "Threads: 1"]);
    await act(async () => { (band("All").querySelector(".tgroup-toggle") as HTMLButtonElement).click(); });
    expect([count("All"), count("Archived")]).toEqual(["Threads: 53", "Threads: 1"]);
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("P1-P3: shares the accepted row with its menu without changing membership", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "target", configure(db) {
    db.threads = { target: summary("target"), child: summary("child", { parent_thread_id: "target" }) };
    db.details.target = details("target");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const link = () => host.querySelector('section[aria-label="All"] a[href="#/conversation/target"]');
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    const acceptedLink = link();
    expect(acceptedLink).not.toBeNull();
    await act(async () => { press(treeItem(acceptedLink)!, "ArrowRight"); });
    await act(async () => { await settle(f.t, f.db); });
    const group = () => treeItem(link())?.querySelector(':scope > [role="group"]');
    expect(group()?.getAttribute("aria-label")).toBe("t-target");
    const readOffset = f.t.calls("thread.list").length;
    f.db.threads.target = { ...f.db.threads.target!, activity: "running", title: "Renamed target" };
    await act(async () => { f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["target"] }); await settle(f.t, f.db); });
    expect(f.t.calls("thread.list").slice(readOffset).map(call => call.args)).toContainEqual({ thread_ids: ["target"] });
    expect(link()).not.toBeNull();
    expect(link()?.textContent).toContain("Renamed target");
    expect(group()?.getAttribute("aria-label")).toBe("Renamed target");
    expect(group()?.querySelector('a[href="#/conversation/child"]')).not.toBeNull();
    expect(link()?.querySelector('[data-status="running"]')).not.toBeNull();
    const trigger = link()!.closest("[data-thread-row]")!.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    await act(async () => { trigger.click(); });
    const options = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    expect(options.some(item => item.textContent === f.model.t.value("action.archive"))).toBe(true);
    expect(options.some(item => item.textContent === f.model.t.value("org.unarchive"))).toBe(false);
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("P7-P8: keeps band roots independent of Pins and child demand", async () => {
  const archived_at = "2026-12-02T00:00:00Z";
  const f = await fixtureModel({ route: "conversation", threadId: "start", capabilities: ["thread.tags"], configure(db) {
    db.threads = { start: summary("start"), liveChild: summary("liveChild", { parent_thread_id: "archPin" }),
      sameChild: summary("sameChild", { parent_thread_id: "livePin" }),
      archChild: summary("archChild", { parent_thread_id: "livePin", archived_at }) };
    for (let i = 0; i < 50; i++) {
      db.threads[`live-${i}`] = summary(`live-${i}`);
      db.threads[`arch-${i}`] = summary(`arch-${i}`, { archived_at });
    }
    db.threads.livePin = summary("livePin", { tags: ["pin"] });
    db.threads.archPin = summary("archPin", { tags: ["pin"], archived_at });
    db.details.start = details("start");
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarClosedBands: [] as string[] });
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const link = (band: string, id: string) => host.querySelector(`section[aria-label="${band}"] a[href="#/conversation/${id}"]`);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    expect(link("All", "livePin")).toBeNull();
    expect(link("Archived", "archPin")).toBeNull();
    const pin = treeItem(link("Pinned", "livePin"))!;
    expect(pin).toBeTruthy();
    expect(link("Pinned", "archPin")).toBeNull();
    const liveRoot = treeItem(link("All", "liveChild"));
    const archRoot = treeItem(link("Archived", "archChild"));
    expect(liveRoot?.getAttribute("aria-level")).toBe("1");
    expect(archRoot?.getAttribute("aria-level")).toBe("1");
    expect(link("All", "sameChild")).toBeNull(); // A child of a pinned parent is never in All (Studio issue 587).
    await act(async () => { press(pin, "ArrowRight"); });
    await act(async () => { await settle(f.t, f.db); });
    expect(treeItem(link("Pinned", "sameChild"))?.getAttribute("aria-level")).toBe("2");
    expect(link("All", "sameChild")).toBeNull(); // A child of a pinned parent is never in All (Studio issue 587).
    expect(treeItem(link("All", "liveChild"))).toBe(liveRoot);
    expect(treeItem(link("Archived", "archChild"))).toBe(archRoot);
    expect(pageCalls(f.t).map(call => call.args)).not.toContainEqual(expect.objectContaining({ cursor: expect.any(String) }));
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(["owner restart", "event gap"] as const)("releases and reacquires the exact Archive lease after %s", async event => {
  const archived_at = "2026-12-02T00:00:00Z";
  const parentRow = summary("parent", { archived_at });
  const childRow = (id: string) => summary(id, { parent_thread_id: "parent", archived_at });
  const firstPage = { parent: "parent", archived: "only", limit: 50 };
  const scoped = ({ command, args }: { command: string; args?: unknown }) => {
    const page = args as ThreadListArgs;
    return command === "thread.list" && page.parent === firstPage.parent && page.archived === firstPage.archived;
  };
  const f = await fixtureModel({ route: "inbox", capabilities: ["thread.tags"], ownerResponds: call => !scoped(call), configure(db) {
    db.threads = { parent: parentRow, seed: childRow("seed"), oldArchive: summary("oldArchive", { archived_at }), oldPin: summary("oldPin", { tags: ["pin"] }) };
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal({ ...loadPrefs({ read: () => null, write() {} }, DESIGNS), sidebarClosedBands: [] as string[] });
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const key = childPageKey("parent", "only");
  const page = () => f.data.childLists.value.get(key);
  const link = (band: string, id: string) => host.querySelector(`section[aria-label="${band}"] a[href="#/conversation/${id}"]`);
  const parent = () => treeItem(link("Archived", "parent"));
  const group = () => parent()?.querySelector(':scope > [role="group"]');
  const reserve = () => f.t.request("thread.list", scoped);
  const archiveReady = (id: string) => signalArrival(() => {
    const rows = f.data.archivedList.value.acceptedRows;
    return rows?.some(row => row.thread_id === id) ? true : undefined;
  });
  const initialBands = signalArrival(() => f.data.archivedList.value.acceptedRows?.some(row => row.thread_id === "oldArchive") &&
    f.data.pinnedThreads.value.some(row => row.thread_id === "oldPin") ? true : undefined);
  try {
    await act(async () => { render(<App context={context} />, host); await initialBands.promise; });
    expect(link("Archived", "oldArchive")).not.toBeNull();
    expect(link("Pinned", "oldPin")).not.toBeNull();
    const held = reserve();
    await act(async () => { press(parent()!, "ArrowRight"); });
    const before = await held;
    expect(before.args).toEqual(firstPage);
    expect(page()).toMatchObject({ firstLoading: true, loadingMore: false });
    expect(group()?.getAttribute("aria-busy")).toBe("true");
    expect(group()?.querySelector('[role="status"]')).toBeNull();
    expect(group()?.textContent).not.toContain(f.model.t.value("common.loadingRows"));
    expect(group()?.querySelector("button")).toBeNull();

    if (event === "owner restart") {
      await act(async () => { f.t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }); });
      expect(link("Archived", "oldArchive")).not.toBeNull();
      expect(link("Pinned", "oldPin")).not.toBeNull();
    }
    f.db.threads = { parent: parentRow, seed: childRow("seed"), newArchive: summary("newArchive", { archived_at }) };
    const recovered = reserve();
    const bands = archiveReady("newArchive");
    try {
      await act(async () => {
        f.t.push(event === "owner restart"
          ? { t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "replacement", capabilities: ["thread.tags"] } } }
          : { t: "resync" });
        await bands.promise;
      });
    } finally { bands.dispose(); }
    const old = await recovered;
    expect(old.args).toEqual(firstPage);
    expect(f.t.cancels()).toContain(before.id);
    expect(group()).not.toBeNull();
    expect(link("Archived", "newArchive")).not.toBeNull();
    expect(link("Archived", "oldArchive")).toBeNull();
    if (event === "owner restart") expect(link("Pinned", "oldPin")).toBeNull();

    await act(async () => { press(parent()!, "ArrowLeft"); });
    expect(group()).toBeNull();
    expect(page()).toBeUndefined();
    expect(f.t.cancels()).toContain(old.id);
    const reopened = reserve();
    await act(async () => { press(parent()!, "ArrowRight"); });
    const fresh = await reopened;
    expect(fresh.args).toEqual(firstPage);
    expect(fresh.id).not.toBe(old.id);
    await act(async () => {
      f.t.ok(before.id, { items: [childRow("before-recovery")] });
      f.t.ok(old.id, { items: [childRow("retired")] });
    });
    expect(page()).toMatchObject({ items: [], firstLoading: true });
    const published = signalArrival(() => page()?.loaded ? page()?.items : undefined);
    try {
      await act(async () => {
        f.t.ok(fresh.id, { items: [childRow("accepted")] });
        expect(await published.promise).toEqual(["accepted"]);
      });
    } finally { published.dispose(); }
    expect(group()?.querySelector('a[href="#/conversation/accepted"]')).not.toBeNull();
    expect(group()?.querySelector('a[href="#/conversation/retired"]')).toBeNull();
    expect(group()?.querySelector('[role="status"]')).toBeNull();
  } finally { initialBands.dispose(); act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});

it("renders first-load offline and hands continuation focus back to the parent or to the accepted child", async () => {
  const host = document.createElement("div"); document.body.append(host);
  const archived_at = "2026-12-02T00:00:00Z";
  const parent = summary("parent", { has_children: true, archived_at });
  const child = summary("accepted", { parent_thread_id: "parent", archived_at });
  const scope = { listedRow: (_source: string, id: string) => [parent, child].find(row => row.thread_id === id) };
  const labels = { more: "More", loading: "Loading", loaded: "Child Threads loaded", failure: "Child read failed", moreFailure: "Could not load more", offline: "Core disconnected" };
  let accept!: (ids?: readonly string[]) => void;
  const requestPage = vi.fn((_query: SidebarOccurrence["query"]) => new Promise<readonly string[] | undefined>(resolve => { accept = resolve; }));
  const occurrence = JSON.stringify(["archive", "parent"]);
  const key = childPageKey("parent", "only");
  const empty: ChildPageState = { parent: fixtureThread("parent"), items: [], rows: [], loaded: false, stale: false, loading: false, loadingMore: false, partial: true, nextCursor: undefined, error: undefined };
  const button = () => host.querySelector<HTMLButtonElement>("button");
  const status = () => host.querySelector('[role="status"]');
  const treeRow = (id: string) => host.querySelector(`[data-id="${id}"]`);
  const show = (page: ChildPageState, count?: number) => {
    const tree = sidebarTree({ pages: new Map([[key, page]]), totals: count === undefined ? undefined : new Map([[key, {count, exact: true}]]), awaiting: [], ancestry: [], pinSet: true, listed: [], archived: [parent], pins: [], pinIds: [],
      flat: false, visible: true, closed: [], open: [occurrence], allMore: false, archiveMore: false });
    const node = tree.groups.find(band => band.key === "archive")!.roots[0]!;
    render(<SidebarOccurrenceNode present={row => projectThread(row)} scope={scope} requestPage={requestPage} node={node} labels={labels} t={translator("en")}
      renderRow={(item, _, group) => <div role="treeitem" data-id={item.member.thread_id} tabIndex={-1}>
        <span id={sidebarLinkId(item.occurrence)} />{group}
      </div>} />, host);
  };
  try {
    act(() => show({ ...empty, firstLoading: true, loading: true, action: "busy" }));
    expect(status()).toBeNull();
    expect(host.querySelector('[role="group"]')?.getAttribute("aria-busy")).toBe("true");
    act(() => show({ ...empty, firstLoading: true, loading: true, action: "busy" }, 3));
    const prefix: ChildPageState = { ...empty, loaded: true, items: ["accepted"], rows: [child] };
    await act(async () => { show({ ...prefix, partial: false }); });
    expect(treeRow("accepted")).toBeTruthy();
    expect(host.querySelector('[role="group"]')?.hasAttribute("aria-busy")).toBe(false);
    expect(treeRow("parent")?.querySelector(':scope > [aria-live="polite"]')?.textContent).toBe(labels.loaded);
    expect(button()).toBeNull();
    act(() => show({ ...empty, action: "offline" }));
    expect(status()?.textContent).toBe(labels.offline);
    expect(button()).toBeNull();
    act(() => show({ ...prefix, nextCursor: "more", action: "more" }));
    act(() => { button()!.focus(); });
    expect(document.activeElement).toBe(button());
    act(() => show({ ...prefix, loading: true, stale: true, action: "busy" }));
    expect(document.activeElement).toBe(treeRow("parent"));
    expect(button()).toBeNull();
    expect(requestPage).not.toHaveBeenCalled();

    act(() => show({ ...empty, loaded: true, nextCursor: "after", action: "more" }));
    const more = button()!;
    act(() => { more.focus(); more.click(); });
    expect(requestPage).toHaveBeenCalledExactlyOnceWith({ parent: "parent", archiveMode: "only" }, "more");
    const continuationError = { kind: "owner", code: "io_failed", diagnosticText: "fixture" } as const;
    const refused = { ...empty, loaded: true, continuationError, action: "retry" } as const;
    await act(async () => { show(refused); accept(); });
    expect(host.querySelector('.notice-text[role="alert"]')?.textContent).toBe(labels.moreFailure);
    expect(document.activeElement).toBe(more);
    expect(button()).toBe(more);
    act(() => { more.click(); show({ ...refused, loadingMore: true, action: "busy" }); });
    expect(requestPage).toHaveBeenLastCalledWith({ parent: "parent", archiveMode: "only" }, "retry");
    expect(more.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(more);
    await act(async () => { show({ ...prefix, partial: false }); accept(["accepted"]); });
    expect(status()).toBeNull();
    expect(button()).toBeNull();
    expect(document.activeElement).toBe(treeRow("accepted"));
  } finally { act(() => render(null, host)); host.remove(); }
});

it.each(["Stop", "Retry"] as const)("retires Set parent and blocks held %s and Archive receipts before replacement reads", async verb => {
  const capabilities = ["thread.reparent"];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities, configure(db) {
    db.threads = { lead: summary("lead", { activity: verb === "Stop" ? "tools" : "recovery" }), other: summary("other") };
    db.details.lead = details("lead", { run_id: "old-run" });
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const click = async (element: HTMLElement) => { expect(element).toBeTruthy(); await act(async () => element.click()); };
  const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === text)!;
  const checkbox = () => host.querySelector<HTMLInputElement>('input[aria-label="Select t-lead"]');
  const selectLead = async () => {
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="Thread list actions"]')!);
    await click(menuItem("Select Threads"));
    expect(checkbox()?.checked).toBe(false);
    await click(checkbox()!);
    expect(checkbox()?.checked).toBe(true);
  };
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    const shell = host.querySelector(".shell");
    const search = host.querySelector<HTMLInputElement>('.side-search input')!;
    const rowMenu = () => host.querySelector('.side-list a[href="#/conversation/lead"]')!.parentElement!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
    await click(rowMenu());
    await click(menuItem(verb));
    const lookup = f.t.calls("thread.get").at(-1)!;
    const late = f.db.answer(lookup);
    if (!late.ok) throw new Error("Expected a live old-owner Run");
    f.db.answered.add(lookup.id);
    await click(rowMenu());
    await click(menuItem("Set parent"));
    const picker = host.querySelector('dialog[data-picker-sheet][open]');
    expect(picker).not.toBeNull();
    await act(async () => { await settle(f.t, f.db); }); // The picker's own candidate read.
    await selectLead();
    await click(host.querySelector<HTMLButtonElement>('.selbar button[aria-label="Archive"]')!);
    const pending = f.t.calls("thread.archive").at(-1)!;
    expect(pending.args).toMatchObject({ thread_ids: ["lead"] });
    f.db.answered.add(pending.id); // Hold the old owner's receipt while serving replacement reads.
    await click([...picker!.querySelectorAll('button')].find(button => button.textContent === "t-other")!);
    await click([...picker!.querySelectorAll("button")].find(button => button.textContent === "Choose")!);
    const staleConfirm = [...host.querySelectorAll('button')].find(button => button.textContent === "Move")!;
    expect(staleConfirm.disabled).toBe(false);
    staleConfirm.focus();
    expect(document.activeElement).toBe(staleConfirm);
    const originatingActions = f.model.threadActions.peek();
    const confirmation = originatingActions.move.peek();
    await act(async () => {
      f.t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "replacement", capabilities } } });
      f.t.ok(lookup.id, late.result);
      await flush(); // Do not release any replacement reads yet.
    });
    expect(f.t.calls(verb === "Stop" ? "run.stop" : "run.retry")).toHaveLength(0);
    expect(host.querySelector(".shell")).toBe(shell);
    expect(host.querySelector('.side-search input')).toBe(search);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Thread row menu");
    expect(staleConfirm.isConnected).toBe(false);
    await act(async () => { void originatingActions.confirmMove(confirmation, () => { throw new Error("no closed failure"); }); await flush(); });
    expect(f.t.calls("thread.set")).toHaveLength(0);
    expect(picker?.isConnected).toBe(false);
    expect(host.querySelector('dialog[data-picker-sheet][open]')).toBeNull();
    expect(host.querySelector('.selbar')).toBeNull();
    await act(async () => { await settle(f.t, f.db); });
    await selectLead(); // Even the same ID is an independent selection in the new mount.
    const bar = host.querySelector('.selbar');
    await act(async () => { f.t.ok(pending.id, { archived: ["lead"], already: [], not_found: [] }); await settle(f.t, f.db); });
    expect(host.querySelector('.selbar')).toBe(bar);
    expect(bar?.querySelector<HTMLButtonElement>('button[aria-label="Archive"]')?.disabled).toBe(false);
    expect(checkbox()?.checked).toBe(true);
    expect(host.querySelector('dialog[data-picker-sheet][open]')).toBeNull();
  } finally { await act(async () => { render(null, host); }); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(["settings", "drawer"] as const)("preserves header controls on owner replacement with %s focused", async target => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead" });
  const host = document.createElement("div"); document.body.append(host);
  const style = document.createElement("style");
  style.textContent = ".shell{--thread-sidebar-mode:drawer}";
  document.head.append(style);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  const t = f.model.t.value;
  const settings = () => host.querySelector<HTMLButtonElement>("[data-settings-toggle]");
  const drawer = () => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("threads.open")}"]`);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    const originalSettings = settings()!;
    const originalDrawer = drawer()!;
    const invokingControl = target === "settings" ? originalSettings : originalDrawer;
    invokingControl.focus();
    expect(document.activeElement).toBe(invokingControl);
    await act(async () => {
      f.t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "header-successor", capabilities: [] } } });
      await settle(f.t, f.db);
    });
    expect(settings()).toBe(originalSettings);
    expect(drawer()).toBe(originalDrawer);
    expect(document.activeElement).toBe(invokingControl);
  } finally {
    await act(async () => { render(null, host); });
    host.remove(); style.remove(); f.model.dispose(); f.data.stop();
  }
});

it.each(["closed", "reopened"] as const)("closes the rename sheet while its save runs; a failure after close shows in the band, the sheet %s (Studio 635)", async after => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["thread.settings"], ownerResponds: call => call.command !== "thread.set", configure(db) {
    db.threads = { lead: summary("lead") };
    db.details.lead = details("lead", { detail_revision: 1 });
  } });
  const host = document.createElement("div"); document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const t = f.model.t.value;
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    act(() => f.model.setPanelTab("thread"));
    await act(async () => { host.querySelector<HTMLButtonElement>('[data-setting-id="thread.title"] button')!.click(); await flush(); });
    const field = host.querySelector<HTMLInputElement>(`dialog[open] input[aria-label="${t("sheet.rename.field")}"]`)!;
    await act(async () => { field.value = "Renamed lead"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { field.form!.requestSubmit(); await flush(); });
    const write = f.t.calls("thread.set").at(-1)!;
    expect(write.args).toMatchObject({ thread_id: "lead", title: "Renamed lead" });
    const close = [...host.querySelectorAll<HTMLButtonElement>("dialog[open] button")].find(b => b.getAttribute("aria-label") === t("common.close"))!;
    await act(async () => { close.click(); await flush(); });
    expect(host.querySelector(`dialog[open] input[aria-label="${t("sheet.rename.field")}"]`)).toBeNull();
    if (after === "reopened") await act(async () => { host.querySelector<HTMLButtonElement>('[data-setting-id="thread.title"] button')!.click(); await flush(); });
    await act(async () => { f.t.ownerError(write.id, "conflict", "Title changed elsewhere"); await flush(); });
    expect(host.querySelector("footer.status [data-band-notice]")?.textContent).toContain(t("refusal.action.thread.rename"));
    const reopened = host.querySelector<HTMLInputElement>(`dialog[open] input[aria-label="${t("sheet.rename.field")}"]`);
    expect(reopened === null).toBe(after === "closed");
    if (reopened) {
      expect(reopened.disabled).toBe(false);
      expect(reopened.closest("dialog")!.textContent).not.toContain(t("refusal.action.thread.rename"));
    }
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(["rename", "move", "rail", "target", "moved focus"] as const)("keeps the %s draft and focus with its own surface", async intent => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["thread.reparent", "thread.settings"], configure(db) {
    db.threads = { lead: summary("lead"), other: summary("other") };
    db.details.lead = details("lead", { detail_revision: 1 }); db.details.other = details("other", { detail_revision: 1 });
  } });
  const host = document.createElement("div"); document.body.append(host);
  const style = document.createElement("style");
  if (intent === "move") { style.textContent = ".shell{--thread-sidebar-mode:drawer}"; document.head.append(style); }
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false,
    updatePrefs(change) { prefs.value = { ...prefs.peek(), ...change(prefs.peek()) }; } };
  const t = f.model.t.value;
  const click = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el!.click(); await flush(); }); };
  try {
    await act(async () => { render(<App context={context} />, host); await settle(f.t, f.db); });
    if (intent === "rename") {
      const rename = () => host.querySelector<HTMLButtonElement>('[data-setting-id="thread.title"] button');
      act(() => f.model.setPanelTab("thread"));
      const field = () => host.querySelector<HTMLInputElement>(`dialog[open] input[aria-label="${t("sheet.rename.field")}"]`);
      await click(rename());
      const oldField = field()!;
      await act(async () => { oldField.value = "unsaved lead"; oldField.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { f.model.openThread("other"); await settle(f.t, f.db); });
      expect(oldField.isConnected).toBe(false);
      expect(field()).toBeNull();
      act(() => f.model.setPanelTab("thread"));
      await click(rename());
      expect(field()?.value).toBe("t-other");
    } else if (intent === "rail" || intent === "target" || intent === "moved focus") {
      const openMove = async (id: string) => {
        const row = host.querySelector(`.side-list a[href="#/conversation/${id}"]`)!.parentElement!;
        await click(row.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]'));
        await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Set parent"));
      };
      await openMove("lead");
      const field = () => host.querySelector<HTMLInputElement>(`input[aria-label="${t("org.moveFilter")}"]`);
      const first = field()!;
      await act(async () => { first.focus(); first.value = "old target"; first.dispatchEvent(new Event("input", { bubbles: true })); });
      if (intent === "target") {
        await act(async () => {
          f.t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });
          f.t.push({ t: "owner", event: "connected", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["thread.reparent"] } } });
          f.model.openThread("other");
          await settle(f.t, f.db);
        });
        expect(field()).toBe(first);
        expect(first.value).toBe("old target");
        await openMove("other");
        expect(field()?.value).toBe("");
        expect(first.isConnected).toBe(false);
      } else {
        const search = host.querySelector<HTMLInputElement>('.side-search input')!;
        if (intent === "rail") await act(async () => { prefs.value = { ...prefs.peek(), navCollapsed: true }; });
        else search.focus();
        await act(async () => { f.t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "successor", capabilities: ["thread.reparent"] } } }); });
        expect(field()).toBeNull();
        expect(document.activeElement).toBe(intent === "rail" ? host.querySelector(".shell-toggle-sidebar") : search);
      }
    } else {
      const opener = host.querySelector<HTMLButtonElement>(`button[aria-label="${t("threads.open")}"]`)!;
      await click(opener);
      const drawer = host.querySelector<HTMLDialogElement>(`dialog[aria-label="${t("threads.title")}"]`)!;
      const rowMenu = drawer.querySelector('a[href="#/conversation/lead"]')!.parentElement!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')!;
      await click(rowMenu);
      await click([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === "Set parent"));
      expect(drawer.open).toBe(false);
      const picker = host.querySelector(`dialog[data-picker-sheet][open]`)!;
      const dismiss = [...picker.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === t("thread.deleteCancel"));
      dismiss?.focus();
      await click(dismiss);
      expect(picker.isConnected).toBe(false);
      expect(document.activeElement).toBe(opener);
    }
  } finally { await act(async () => { render(null, host); }); style.remove(); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(["en", "ja"] as const)("renders independent child totals through fold and settlement (%s)", lang => {
  const t = translator(lang);
  const countLabel = t("sidebar.children", { n: formatNumber(2, lang) });
  const available = t("sidebar.childrenAvailable");
  const active = t("sidebar.childrenRunning", { n: formatNumber(1, lang) });
  const stopped = t("sidebar.childrenRunning", { n: formatNumber(0, lang) });
  const zero = t("sidebar.children", { n: formatNumber(0, lang) });
  const parent = summary("parent", { has_children: true });
  const key = childPageKey("parent", "exclude");
  const host = document.createElement("div");
  let open = false;
  let totals: { count?: number; running?: number } | undefined = { count: 2, running: 1 };
  let shown: SidebarOccurrence | undefined;
  const node = () => shown!;
  const publish = () => {
    const { groups } = sidebarTree({ pages: new Map<string, ChildPageState>(), totals: totals ? new Map([[key, totals]]) : undefined,
      awaiting: [], ancestry: [], pinSet: true, pins: [], pinIds: [], listed: [parent], archived: [], flat: false, visible: true, closed: [],
      open: open ? [JSON.stringify(["all", "parent"])] : [], allMore: false, archiveMore: false });
    const node = groups.find(group => group.key === "all")!.roots[0]!;
    shown = node;
    render(<AppSidebarOccurrence node={node} firstLoading={false} presentation={projectThread(parent)} t={t} lang={lang}
      onFold={next => { open = next; publish(); }} />, host);
  };
  try {
    act(publish);
    const fold = () => host.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label]:not([aria-haspopup])')!;
    const label = () => buttonAccessibleName(fold());
    const urgency = () => fold().parentElement?.getAttribute("data-urgency");
    expect(fold().textContent).toBe("");
    expect(fold().getAttribute("aria-expanded")).toBe("false");
    expect(label()).toContain(countLabel);
    expect(label()).toContain(active);
    expect(urgency()).toBe("running");
    // A collapsed parent's awaiting total is a lower bound (Studio issue 558); a zero adds nothing, never "0+".
    expect(node().awaiting).toEqual({ count: 0, exact: false });
    expect(label()).not.toContain(t("sidebar.childrenAwaiting", { n: "0+" }));
    expect(host.textContent).not.toContain("0+");
    for (const expanded of [true, false]) {
      act(() => fold().click());
      expect(fold().getAttribute("aria-expanded")).toBe(String(expanded));
      expect(label()).toContain(countLabel);
    }
    totals = { count: 2, running: 0 };
    act(publish);
    expect(label()).toContain(countLabel);
    expect(label()).toContain(stopped);
    expect(urgency()).toBeNull();
    totals = { count: 2 };
    act(publish);
    expect(label()).toContain(countLabel);
    expect(label()).not.toContain(stopped);
    expect(label()).not.toContain(active);
    expect(urgency()).toBeNull();
    totals = { running: 1 };
    act(publish);
    expect(label()).toContain(available);
    expect(label()).toContain(active);
    expect(label()).not.toContain(zero);
    expect(urgency()).toBe("running");
    totals = undefined;
    act(publish);
    expect(label()).toContain(available);
    expect(label()).not.toContain(stopped);
    expect(label()).not.toContain(active);
  } finally { act(() => render(null, host)); }
});

it("re-renders only the row node whose own row changed (Studio issue 593)", () => {
  const host = document.createElement("div"); document.body.append(host);
  const first = summary("first"), second = summary("second");
  const rows = signal(new Map([[first.thread_id, first], [second.thread_id, second]]));
  const scope = { listedRow: (_source: string, id: string) => rows.value.get(id) };
  const { groups } = sidebarTree({ pages: new Map(), awaiting: [], ancestry: [], pins: [], pinIds: [], pinSet: true, listed: [first, second], archived: [],
    flat: false, visible: true, closed: [], open: [], allMore: false, archiveMore: false });
  const renders: string[] = [];
  const labels = { loading: "Loading", more: "More", failure: "Failed", moreFailure: "Could not load more", offline: "Offline" };
  try {
    act(() => render(<>{groups.find(group => group.key === "all")!.roots.map(node => <SidebarOccurrenceNode key={node.occurrence} present={projectThread} scope={scope}
      requestPage={() => Promise.resolve(undefined)} node={node} labels={labels} t={translator("en")}
      renderRow={(item, presentation) => { renders.push(item.member.thread_id); return <div data-id={item.member.thread_id}>{presentation.summary.title}</div>; }} />)}</>, host));
    expect(renders).toEqual(["first", "second"]);
    // A commit republishes every projected row; only the one whose content differs renders again.
    act(() => { rows.value = new Map([[first.thread_id, { ...first, title: "renamed" }], [second.thread_id, { ...second }]]); });
    expect(renders).toEqual(["first", "second", "first"]);
    expect(host.querySelector('[data-id="first"]')?.textContent).toBe("renamed");
  } finally { act(() => render(null, host)); host.remove(); }
});

// Captured from Core 2b222563: a parent with 256 descendants exceeds the Archive limit.
it("uses the Archive limit words at the list foot after the Core refusal (#666, #685)", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "archive-fixture", lang: "ja", configure(db) {
    db.threads["archive-fixture"] = summary("archive-fixture");
    db.details["archive-fixture"] = details("archive-fixture");
  } });
  const host = document.createElement("div");
  document.body.append(host);
  const prefs = signal(loadPrefs({ read: () => null, write() {} }, DESIGNS));
  const context: DesignContext = { model: f.model, prefs, designs: DESIGNS, submitToken: async () => false, updatePrefs() {} };
  try {
    act(() => { render(<App context={context} />, host); });
    const row = host.querySelector('.side-list a[href="#/conversation/archive-fixture"]')!.closest("[data-thread-row]")!;
    await act(async () => { row.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click(); });
    const action = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(button => button.textContent?.trim() === f.model.t.value("action.archive"))!;
    const request = f.t.request("thread.archive", call => (call.args as { thread_ids?: string[] }).thread_ids?.includes("archive-fixture") === true);
    await act(async () => { action.click(); });
    const call = await request;
    const response = {"protocol_version": 141, "ok": false, "error": {"code": "input_limit", "message": "selection exceeds 256 Threads; archive smaller subtrees separately", "hint": "Inspect the input bound in command help; do not treat truncated input as accepted"}};
    const t = f.model.t.value;
    const words = t("refusal.joinSentences", { left: t("refusal.action.thread.archive"), right: t("refusal.row.thread.archive.input_limit") });
    const list = host.querySelector(`aside[aria-label="${t("threads.title")}"]`)!;
    const refusal = () => [...list.querySelectorAll('[role="alert"]')].find(node => node.textContent?.includes(words));
    const painted = domPublication(list, () => refusal() !== undefined);
    try {
      await act(async () => { f.t.push({ t: "result", id: call.id, response: { ...response, operation_id: f.t.announcedIds.get(call.id) ?? "archive-fixture" } }); });
      await painted.promise;
      expect(refusal()).toBeDefined();
      expect([...host.querySelectorAll('footer [role="alert"]')].some(node => node.textContent?.includes(words))).toBe(false);
    } finally { painted.dispose(); }
    expect(host.textContent).not.toContain(response.error.message);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});
