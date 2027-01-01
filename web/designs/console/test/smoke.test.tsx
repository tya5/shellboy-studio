import { HistoryBodies, readHistoryBody } from "../../../ui-core/src/history-bodies";
import { altChord } from "../../../test/native-key-modifiers";
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import { idleScheduler } from "../../../test-support/manual-scheduler";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { signalArrival } from "../../../test-support/signal-arrival";
import { domPublication } from "../../../test-support/dom-publication";
import { backToConnections, connectionButton, connectionRowButton, openConnection } from "./connection-navigation";
import { animationClock } from "../../../test-support/animation-clock";
import { AppRescueConversation } from "../screens/app-rescue";
import { parseServerFrame } from "../../../data/src/protocol";
import { accessibleDescription, buttonAccessibleName, groupAccessibleName, visibleText } from "./fixtures/accessible-name";
import { ANALYTICS_NOW, analyticsPeriodFixture } from "../../../ui-core/test/analytics-period-fixture";
import { namedInput, selectProvider } from "./setup-controls";
import { flush, pendingReply } from "../../../data/test/harness";
// @vitest-environment happy-dom
// One smoke test per view on the shared fixture, through the real components.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { options } from "preact";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WindowOwner } from "../../../ui-core/test/window-owner";
import { fixtureCompaction, fixtureDb, fixtureModel, fixturePendingAdapter, usageItem, usagePage } from "../../../ui-core/test/fixture";
import { ShellboyData, type ServerFrame } from "../../../data/src";
import { activeCursor, connected, details, FakeTransport, respondAsOwner, settle, summary } from "../../../data/test/harness";
import { AppModel, noPending, parseRoute, periodOf, translator, type AnalyticsSection, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { App } from "../screens/App";
import { CONNECTION_STATUS_ID } from "../screens/AppConnection";
import { Conversation } from "../screens/Conversation";
import { AppSidebarOccurrence } from "../screens/AppFrame";
import { Analytics as AnalyticsScreen } from "../screens/Analytics";
import { characterAssets } from "../system/character-assets";

let host: HTMLElement | undefined;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function imeEscape(target: EventTarget) {
  const event = new KeyboardEvent("keydown", { key: "Escape", isComposing: false, bubbles: true, cancelable: true });
  Object.defineProperty(event, "keyCode", { value: 229 });
  act(() => { target.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(false);
}

function draw(model: AppModel, prefs: Partial<Prefs> = {}, teamSession?: DesignContext["teamSession"], scheduler?: DesignContext["scheduler"], owners?: DesignContext["owners"]) {
  const value = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 }, ...prefs });
  const context: DesignContext = {
    model,
    designs: DESIGNS,
    prefs: value,
    ...(teamSession ? { teamSession } : {}),
    ...(owners ? { owners } : {}),
    updatePrefs(change) {
      value.value = { ...value.value, ...change(value.value) };
      model.lang.value = value.value.lang;
    },
    submitToken: async () => true,
  };
  host = document.createElement("div");
  document.body.append(host);
  act(() => render(<App context={context} />, host!, scheduler));
  return host;
}

const flushPromises = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
const text = (el: Element) => el.textContent ?? "";

it("moves a Thread from the conversation menu on an owner event and shows a cycle refusal", async () => {
  const { model, t, db, data } = await fixtureModel({ route: "conversation", threadId: "lead",
    capabilities: ["history.window", "thread.reparent"], configure(db) {
      db.threads.parent = summary("parent", { title: "Destination parent" });
      db.details.parent = details("parent", { title: "Destination parent" });
      const answer = db.answer.bind(db);
      db.answer = call => {
        if (call.command !== "thread.set") return answer(call);
        const args = call.args as { thread_id: string; parent_thread_id: string };
        return args.parent_thread_id === "child"
          ? { ok: false, code: "invalid_state", message: "That move would create a cycle" }
          : { ok: true, result: { ...db.details[args.thread_id], parent_thread_id: args.parent_thread_id } };
      };
    },
  });
  try {
    const el = draw(model);
    const link = (id: string) => el.querySelector(`#thread-sidebar a[href="#/conversation/${id}"]`)?.closest('[role="treeitem"]') ?? null;
    const button = (label: string, scope: ParentNode = el) => {
      // A button by its words, or the sheet's close icon by its name (Studio 640).
      const item = [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label);
      expect(item, label).toBeDefined();
      act(() => item!.click());
    };
    const openPicker = () => {
      act(() => el.querySelector<HTMLButtonElement>('[data-conversation-header] button[aria-haspopup="menu"]')!.click());
      button("Set parent", document);
    };
    const alerts = () => el.querySelector("dialog[data-picker-sheet][open]")!;
    const pick = async (candidate: string) => {
      openPicker();
      await act(async () => settle(t, db));
      const dialog = alerts();
      button(candidate, dialog);
      button("Choose", dialog);
      expect(alerts()).toBe(dialog);
    };
    const moves = () => t.calls().filter(call => call.command === "thread.set").map(call => call.args);
    expect(link("lead")?.getAttribute("aria-level")).toBe("1");
    await pick("Destination parent");
    expect(moves()).toEqual([]);
    button("Move", el.querySelector("dialog[data-picker-sheet][open]")!);
    await act(async () => settle(t, db));
    expect(moves()).toEqual([{ thread_id: "lead", parent_thread_id: "parent" }]);
    expect(link("lead")?.getAttribute("aria-level")).toBe("1");

    db.threads.lead = summary("lead", { ...db.threads.lead!, parent_thread_id: "parent" });
    db.details.lead = { ...db.details.lead!, parent_thread_id: "parent" };
    db.threads.parent = summary("parent", { ...db.threads.parent!, has_children: true });
    await act(async () => {
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: true });
      await settle(t, db);
    });
    button("Close", alerts());
    const foldParent = (key: "ArrowLeft" | "ArrowRight") => act(() => {
      link("parent")!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    foldParent("ArrowRight");
    await act(async () => { await settle(t, db); });
    expect(link("lead")).not.toBeNull();
    foldParent("ArrowLeft");
    expect(link("lead")).toBeNull();
    foldParent("ArrowRight");
    await act(async () => { await settle(t, db); });
    expect(link("lead")).not.toBeNull();

    await pick("Review query path");
    button("Move", el.querySelector("dialog[data-picker-sheet][open]")!);
    await act(async () => settle(t, db));
    expect(moves().at(-1)).toEqual({ thread_id: "lead", parent_thread_id: "child" });
    expect(alerts()?.querySelector('[role="alert"]')?.textContent).toContain("A thread can't be moved under itself or its own threads.");
    expect(link("lead")?.getAttribute("aria-level")).toBe("2");
    // A refused move has no action left, so no footer: the heading icon closes it (Studio 640).
    button("Close", alerts());

    // Close before the owner replies, both with and without a newer picker.
    for (const reopen of [false, true]) {
      await pick("Review query path");
      button("Move", alerts());
      button("Close", alerts());
      if (reopen) openPicker();
      await act(async () => settle(t, db));
      expect(alerts()?.querySelector('[role="alert"]') ?? null).toBeNull();
      expect([...(alerts()?.querySelectorAll("button") ?? [])].some(b => b.textContent?.trim() === "Review query path")).toBe(reopen);
    }
  } finally { model.dispose(); data.stop(); }
});

describe("Desktop navigation", () => {
  it("opens the desktop Quit confirmation from Studio settings only", async () => {
    const { model, t, data } = await fixtureModel({ route: "inbox" });
    try {
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", desktop: true, data_dir: "/temp/owner-a",
        owner: { state: "connected", info: { protocol_version: 10, instance_id: "i1", capabilities: ["history.window"] } } });
      const el = draw(model);
      const footers = () => el.querySelectorAll("footer.status");
      const button = (scope: ParentNode, name: string) => [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
      const quitButton = (scope: ParentNode) => button(scope, model.t.value("launcher.exit"));
      const sent = () => t.sent.filter(frame => frame.t === "launcher");
      expect(footers()).toHaveLength(1);
      expect(quitButton(footers()[0]!)).toBeUndefined();
      act(() => model.applyRoute({ view: "settings", section: "general" }));
      expect(footers()).toHaveLength(1);
      expect(footers()[0]?.textContent).not.toContain("/temp/owner-a");
      expect(quitButton(footers()[0]!)).toBeUndefined();
      expect(quitButton(el)).toBeUndefined();
      act(() => model.applyRoute({ view: "settings", section: "core" }));
      expect(quitButton(el)).toBeUndefined();
      act(() => model.applyRoute({ view: "settings", section: "studio" }));
      const startup = el.querySelector(`[data-section][aria-label="${model.t.value("studio.startup.exitTitle")}"]`)!;
      expect(quitButton(startup)).toBe(quitButton(el));
      act(() => quitButton(startup)!.click());
      const dialog = () => el.querySelector('[role="alertdialog"]')!;
      expect(dialog().textContent).toContain(model.t.value("launcher.exitScope"));
      expect(sent()).toEqual([]);
      act(() => button(dialog(), model.t.value("core.cancel"))!.click());
      expect(dialog()).toBeNull();
      expect(sent()).toEqual([]);
      act(() => quitButton(el)!.click());
      await act(async () => { quitButton(dialog())!.click(); });
      expect(sent()).toEqual([]);
      const [exit] = t.calls("bridge.studio_exit");
      expect(exit?.args).toBeUndefined();
      expect(quitButton(el)!.disabled).toBe(true);
      await act(async () => { t.push({ t: "result", id: exit!.id, error: { code: "not_allowed", message: "Quitting Studio requires the desktop launcher" } }); });
      expect(el.textContent).toContain("Couldn't quit Studio.");
      expect(quitButton(el)!.disabled).toBe(false);
      expect(t.isOpen).toBe(true);
      act(() => quitButton(el)!.click());
      await act(async () => { quitButton(dialog())!.click(); });
      const [, second] = t.calls("bridge.studio_exit");
      await act(async () => { t.okRaw(second!.id, { accepted: true }); });
      // Settings and startup end in the same Studio-quit state; nothing reconnects or claims a Core connection.
      expect(t.isOpen).toBe(false);
      expect(data.connection.value).toBe("closed");
      expect(el.querySelector("main.startup-troubleshooting [role=status]")?.textContent).toBe(model.t.value("launcher.quitDone"));
      expect(footers()).toHaveLength(0);
      expect(el.textContent).not.toContain(model.t.value("core.connecting"));
      expect(el.textContent).not.toContain(model.t.value("conn.connecting"));
    } finally { model.dispose(); data.stop(); }
  });

  it("sends the startup Retry and the rescue Open through the bridge link (Studio 558 step 12)", async () => {
    const { model, t, data } = await fixtureModel({ route: "inbox", desktop: true, initialOwner: { state: "unreachable" } });
    try {
      const el = draw(model);
      await act(async () => {
        t.push({ t: "launcher_state", state: { phase: "failed", instance_id: null, ready_at_ms: null, automatic_restart_available: true, restarted_after: null,
          failure: { kind: "owner_failure", message: "Core exited" } } });
      });
      const retry = [...el.querySelectorAll<HTMLButtonElement>(".startup-troubleshooting button")].find(b => b.textContent?.trim() === model.t.value("desktop.failure.retry"))!;
      const before = t.sent.length;
      act(() => retry.click());
      expect(t.sent.slice(before)).toEqual([{ t: "launcher", action: "start" }]);
      await act(async () => {
        t.push({ t: "rescue_state", state: { starting: false, closing: false, session: null, thread: null, problem: null, seed_problem: null, totals: null } });
      });
      act(() => el.querySelector<HTMLElement>(".help-chat summary")!.click());
      expect(t.calls("rescue.action").map(call => call.args)).toEqual([{ action: "open" }]);
    } finally { model.dispose(); data.stop(); }
  });

  it.each([
    ["sidebar Thread link", '#thread-sidebar a[id^="thread-link-sidebar-"][href="#/conversation/lead"]', "#/conversation/lead"],
    ["bottom-nav Conversation link", '.tabbar a[href="#/conversation"]', "#/conversation"],
  ])("leaves top-level Settings by activating the %s", async (_label, selector, destination) => {
    const { model, data } = await fixtureModel({ route: "settings", section: "general", lang: "ja" });
    const previousUrl = location.href;
    history.replaceState(null, "", "#/settings/general");
    const applyHash = () => model.applyRoute(parseRoute(location.hash));
    const events = new AbortController();
    addEventListener("hashchange", applyHash, { signal: events.signal });
    try {
      const el = draw(model, { lang: "ja" });
      const t = model.t.value;
      const sidebar = el.querySelector("#thread-sidebar");
      expect(sidebar).not.toBeNull();
      const pane = el.querySelector(".view .subview")!;
      expect(el.querySelector(".main > .top .crumb")?.textContent).toBe(t("view.settings"));
      expect(pane.querySelector('.subview-nav a[href="#/settings/general"]')).not.toBeNull();
      expect(pane.querySelector(".secnav-label")?.textContent).toBe(t("set.title"));
      expect(pane.querySelector(".subview-main h2")?.textContent).toBe(t("set.section.general"));
      expect(pane.querySelector(":scope > header")).toBeNull();
      expect([...pane.querySelectorAll("a[aria-label]")].some(a => a.getAttribute("aria-label") === t("common.close"))).toBe(false);
      const link = el.querySelector<HTMLAnchorElement>(selector)!;
      expect(link).toBeTruthy();
      await act(async () => {
        const changed = new Promise<void>(resolve => addEventListener("hashchange", () => resolve(), { once: true, signal: events.signal }));
        link.click();
        await changed;
      });
      expect(location.hash).toBe(destination);
      expect(model.route.value).toEqual(parseRoute(destination));
      expect(pane.isConnected).toBe(false);
      expect(el.querySelector(".view .subview-nav")).toBeNull();
      expect(el.querySelector(".view .convo")).not.toBeNull();
      expect(el.querySelector("#thread-sidebar")).toBe(sidebar);
    } finally {
      events.abort();
      history.replaceState(null, "", previousUrl);
      model.dispose(); data.stop();
    }
  });

  it("toggles the rail and keeps named, titled destinations", async () => {
    const { model } = await fixtureModel();
    const el = draw(model);
    const toggle = () => el.querySelector<HTMLButtonElement>(".shell-footer-left .shell-toggle")!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(el.querySelector(".side-header .brand-logo")).not.toBeNull();
    expect(el.querySelector(".nav-toggle")).toBeNull();
    expect(el.querySelector(".menu")).not.toBeNull();
    const navGlyphs = [...el.querySelectorAll(".side nav .nav-item .i")].map(icon => icon.innerHTML);
    act(() => toggle().click());
    expect(el.querySelector(".shell")?.classList.contains("nav-collapsed")).toBe(true);
    expect(toggle().getAttribute("aria-label")).toBe("Expand navigation");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect([...el.querySelectorAll(".side nav .nav-item .i")].map(icon => icon.innerHTML)).toEqual(navGlyphs);
    for (const link of el.querySelectorAll(".side nav a")) {
      expect(link.getAttribute("aria-label")).toBeTruthy();
      expect(link.getAttribute("title")).toBe(link.getAttribute("aria-label"));
    }
    act(() => toggle().click());
    expect(el.querySelector(".shell")?.classList.contains("nav-collapsed")).toBe(false);
    model.dispose();
  });

  it("puts the right panel toggle in the shared bottom band and keeps counts on rail icons", async () => {
    const { model } = await fixtureModel({ route: "conversation" });
    const el = draw(model);
    Object.defineProperty(el.querySelector(".app"), "clientWidth", { configurable: true, value: 1300 });
    const panel = el.querySelector<HTMLElement>(".details")!;
    expect(panel.querySelector(".shell-footer, .shell-toggle")).toBeNull();
    const toggle = () => el.querySelector<HTMLButtonElement>(".status .shell-toggle-slot .shell-toggle-panel")!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(panel.querySelector(".panel-tabs-rail")).toBeNull();
    const openCounts = [...panel.querySelectorAll(".panel-tab-count")].map(node => text(node));
    act(() => toggle().click());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(panel.hasAttribute("data-panel-rail")).toBe(true);
    expect(panel.querySelectorAll(".panel-tabs-rail").length).toBe(1);
    expect([...panel.querySelectorAll(".panel-tab-count")].map(node => text(node))).toEqual(openCounts);
    act(() => toggle().click());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    model.dispose();
  });

  it("keeps the band's right toggle slot reserved and empty without a right panel", async () => {
    const { model } = await fixtureModel({ route: "inbox" });
    const el = draw(model);
    const slot = el.querySelector(".status:not(.status-phone) .shell-toggle-slot");
    expect(slot).not.toBeNull();
    expect(slot!.childElementCount).toBe(0);
    expect(el.querySelector(".details")).toBeNull();
    model.dispose();
  });
});

describe("Thread model picker", () => {
  // Every list-only mark names no Thread yet retires the open row's settings proof: index, retention, or both.
  it.each([
    ["index-only", { index_changed: true }],
    ["retention-only", { index_changed: false, retention_changed: true }],
    ["index and retention", { index_changed: true, retention_changed: true }],
  ] as const)("changes the model after an %s notification without reopening the Thread (#586)", async (_mark, marks) => {
    const next = "index-refresh-model";
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead",
      capabilities: ["history.window", "thread.settings", "config.edit", "events.thread_summary"], configure(db) {
        const answer = db.answer.bind(db);
        const connection = db.details.lead!.connection;
        const snapshot = { present: true, valid: true, content_hash: "fixture", values: { connections: { [connection]: { kind: "http", definition_id: "fixture" } } } };
        db.answer = call => call.command === "config.get" ? { ok: true, result: { loaded: snapshot, file: snapshot } }
          : call.command === "model.list" ? { ok: true, result: { connection, api: "http", models: ["example-model", next] } } : answer(call);
      } });
    const el = draw(model);
    const chip = (label: string) => [...el.querySelectorAll<HTMLButtonElement>(".composer-row button")].find(button => !button.closest('[role="dialog"]') && text(button).includes(label));
    const row = () => [...el.querySelectorAll<HTMLButtonElement>('[role="dialog"] [role="group"] button')].find(button => text(button).includes(next));
    const listed = domPublication(el, () => !!row());
    let holdExact = false;
    try {
      respondAsOwner(t, db, call => call.command !== "thread.set" && (!holdExact || call.command !== "thread.list"
        || !(call.args as { thread_ids?: string[] }).thread_ids?.includes("lead")));
      expect(chip("example-model")).toBeDefined();
      await act(() => chip("example-model")!.click());
      await listed.promise;
      holdExact = true;
      const exact = t.request("thread.list", ({ args }) => (args as { thread_ids?: string[] }).thread_ids?.includes("lead") === true);
      await act(() => t.push({ t: "changed", thread_ids: [], list: true, config_changed: false, ...marks }));
      // Use the exact owner reply, not a generic list refresh or picker reopen, as the settings basis.
      const read = await exact;
      const accepted = db.answer(read);
      if (!accepted.ok) throw new Error("Fixture refused the exact Thread read");
      const write = t.request("thread.set", ({ args }) => (args as { thread_id?: string }).thread_id === "lead");
      const refused = domPublication(el, () => el.textContent!.includes(model.t.value("model.submitSettingsUnavailable")));
      let call: Awaited<typeof write>;
      try {
        await act(() => row()!.click());
        expect(t.calls("thread.set")).toHaveLength(0);
        holdExact = false;
        await act(async () => { t.ok(read.id, accepted.result); });
        const result = await Promise.race([write, refused.promise.then(() => undefined)]);
        if (!result) throw new Error("The picker refused to dispatch after the exact owner reply");
        call = result;
      } finally { refused.dispose(); }
      expect(call.args).toMatchObject({ thread_id: "lead", model: next });
      expect(chip(next)).toBeUndefined();
      const changed = domPublication(el, () => !!chip(next));
      try {
        await act(() => t.ok(call.id, { ...db.details.lead!, detail_revision: 2, model: next }));
        await changed.promise;
      } finally { changed.dispose(); }
    } finally { listed.dispose(); model.dispose(); model.data.stop(); }
  });

  it("opens from the composer model and effort chip and offers a free effort value", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["history.window", "thread.settings", "config.edit"], configure(db) {
      const answer = db.answer.bind(db);
      const values = { connections: { [db.details.lead!.connection]: { definition_id: "loaded-fixture" } } };
      const snapshot = { present: true, valid: true, content_hash: "fixture", values };
      db.answer = call => call.command === "config.get" ? { ok: true, result: { loaded: snapshot, file: snapshot } } : answer(call);
    } });
    const el = draw(model);
    const button = [...el.querySelectorAll<HTMLButtonElement>(".composer-row button")].find((b) => text(b).includes("example-model"))!;
    button.focus();
    act(() => button.click());
    expect(document.activeElement).toBe(el.querySelector('input[aria-label="Search models"]'));
    await act(async () => { await settle(t, db); });
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Search models"]')).not.toBeNull();
    const other = [...el.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => text(item) === "Other")!;
    act(() => other.click());
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Effort: Other"]')).not.toBeNull();
    model.dispose();
  });
});

it("keeps the context disclosure before the first measurement and after summarizing", async () => {
  const { model, t, db } = await fixtureModel({ connectionKind: "http", configure(db) {
    delete db.details.lead!.context_usage;
    db.details.lead!.summarizing = true;
  } });
  const el = draw(model);
  const ring = () => el.querySelector('.context-ring');
  expect(ring()?.getAttribute('data-context-state')).toBe('summarizing');
  db.details.lead = { ...db.details.lead!, summarizing: false };
  await act(async () => { t.push({ t: 'changed', thread_ids: ['lead'], list: false, config_changed: false }); await settle(t, db); });
  expect(ring()?.getAttribute('data-context-state')).toBe('unknown');
  expect(ring()?.querySelectorAll('circle')).toHaveLength(1);
  const button = ring()!.closest('button')!;
  expect(button.getAttribute('aria-label')).toContain('unknown');
  act(() => button.click());
  expect(model.panelTab.value).toBe('thread');
});

describe("App request and guide", () => {
  it("requires review and includes the guide in the request without an Apps disclosure", async () => {
    const { model, t } = await fixtureModel({ route: "apps" });
    const el = draw(model);
    expect(el.textContent).not.toContain("Guide your agent");
    expect(el.querySelector('[data-setting-id="guide.manual"]')).toBeNull();
    act(() => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b) === "New app")!.click());
    const section = [...el.querySelectorAll("section")].find((node) => text(node).includes("Create an app"))!;
    const request = section.querySelector("textarea")!;
    const cwd = section.querySelector<HTMLInputElement>('input[aria-label="Working folder"]')!;
    act(() => {
      request.value = "Make a board";
      request.dispatchEvent(new Event("input", { bubbles: true }));
      cwd.value = "/work";
      cwd.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const review = [...section.querySelectorAll("button")].find((b) => text(b) === "Review request")!;
    expect(t.calls("thread.create")).toHaveLength(0);
    act(() => review.click());
    const preview = section.querySelector<HTMLTextAreaElement>("textarea[readonly]")!;
    expect(preview.value).toContain("shellboy docs get --id studio-guide/agent-guide.md");
    expect(preview.value).toContain("Make a board");
    expect(t.calls("thread.create")).toHaveLength(0);
    model.dispose();
  });

  it("keeps keyboard focus in reach as New app opens its form and Cancel closes it", async () => {
    const { model, data } = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"] });
    const tr = model.t.peek();
    act(() => model.applyRoute({ view: "apps", threadId: "lead" }));
    const el = draw(model);
    const button = (label: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find(node => text(node) === label)!;
    try {
      const opener = button(tr("apps.new"));
      act(() => { opener.focus(); opener.click(); });
      // The opener is unavailable while its form is open: focus moves into the form's request field (Studio issue 658).
      expect(document.activeElement?.tagName).toBe("TEXTAREA");
      expect(document.activeElement?.closest("label")?.textContent).toContain(tr("apps.request"));
      const cancel = button(tr("apps.cancelRequest"));
      act(() => { cancel.focus(); cancel.click(); });
      expect(document.activeElement).toBe(button(tr("apps.new")));
      expect(button(tr("apps.new")).disabled).toBe(false);
    } finally { model.dispose(); data.stop(); }
  });

  it("opens the shared owner folder picker from the selected Thread cwd and adopts its choice", async () => {
    const { model, data, t } = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true,
      pathBrowse: "available", capabilities: ["history.window", "thread.cwds"], ownerResponds: call => call.command !== "bridge.path_browse" });
    const tr = model.t.peek();
    const selected = signalArrival(() => model.selectedId.value === "lead" ? model.selectedRow.value?.summary.cwd : undefined);
    const initialCwd = await selected.promise;
    act(() => model.applyRoute({ view: "apps", threadId: "lead" }));
    const el = draw(model);
    const button = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(node => text(node) === label)!;
    const pendingAt = (path: string | undefined) => t.request("bridge.path_browse", call => {
      const args = call.args as { instance_id?: string; path?: string; hidden?: boolean };
      return args.instance_id === "i1" && args.path === path && args.hidden === false;
    });
    const dialog = () => el.querySelector<HTMLDialogElement>("dialog[open]")!;
    const cwd = () => el.querySelector<HTMLInputElement>(`input[aria-label="${tr("apps.cwd")}"]`)!;
    const listing = (directory: string) => ({ directory, home: "/home/me", ancestors: [], file: null, entries: [], listing_status: "complete" });
    const publish = async (id: number, path: string) => {
      const committed = domPublication(el, () => dialog()?.querySelector('[aria-current="location"]')?.getAttribute("title") === path);
      try { await act(async () => { t.ok(id, listing(path)); }); await committed.promise; }
      finally { committed.dispose(); }
    };
    try {
      act(() => button(el, tr("apps.new")).click());
      expect(cwd().value).toBe(initialCwd);
      const browse = button(el, tr("picker.browse"));
      const initial = pendingAt(initialCwd);
      await act(async () => browse.click());
      await publish((await initial).id, initialCwd);
      const typed = dialog().querySelector<HTMLInputElement>(`input[aria-label="${tr("picker.typePath")}"]`)!;
      const path = "/new-app-folder";
      const changed = pendingAt(path);
      act(() => {
        typed.value = path;
        typed.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => { typed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await publish((await changed).id, path);
      expect(cwd().value).toBe(initialCwd);
      await act(async () => button(dialog(), tr("picker.use")).click());
      expect(cwd().value).toBe(path);
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(browse);
      expect(t.calls("thread.cwds")).toHaveLength(0);
      expect(t.calls("thread.create")).toHaveLength(0);
    } finally { model.dispose(); data.stop(); }
  });

});

describe("Conversation right-panel activity", () => {
  it("shows nonempty activity sections in the right panel and removes them on a hint", async () => {
    const { model, t, db } = await fixtureModel();
    db.work.lead = [
      {kind:"turn",id:"turn-1",thread_id:"lead",run_id:"run-1",state:"running"},
      { kind: "shell", id: "exec-1", execution_id: "exec-1", command_excerpt: "test command", thread_id: "lead", run_id: "run-1", state: "running" },
      { kind: "message", id: "m", message_id: "m", thread_id: "lead", state: "held" },
    ];
    db.bodies.m = "Please review";
    db.shells.lead = [{ execution_id: "exec-1", state: "running", command_excerpt: "test command" }];
    const el = draw(model);
    act(() => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
    await act(async () => settle(t, db));
    const sidebar = el.querySelector(".details")!;
    const headings = [...sidebar.querySelectorAll("#panel-page-work :is(h2,h3)")].map(node => text(node).replace(/\d+\+?$/, ""));
    expect(headings).toEqual(["Running", "Direct children"]);
    expect(text(sidebar)).not.toContain("This also stops this Run’s shells.");
    expect(text(sidebar)).toContain("test command");
    expect(text(sidebar)).toContain("Please review");
    db.work.lead = [];
    act(() => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
    await act(async () => settle(t, db));
    expect(el.querySelector('#panel-page-work [data-panel-row-id="exec-1"]')).toBeNull();
    expect(el.querySelector('#panel-page-work [data-panel-row-id="m"]')).toBeNull();
    expect([...el.querySelectorAll("#panel-page-work :is(h2,h3)")].map(node => text(node).replace(/\d+\+?$/, ""))).toEqual(["Running", "Direct children"]);
    model.dispose();
  });
});

describe("Conversation live text", () => {
  const liveFrame = (text: string, offset = 0, extra: { gap?: boolean } = {}): ServerFrame =>
    ({ t: "live", thread_id: "lead", attempt_id: "a1", gap: false, deltas: [{ offset, reasoning: false, text }], ...extra });

  it("retains unsaved text while displaying independent ordinary saved prose", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["live.text", "history.window"] });
    const el = draw(model);
    const bodies = () => [...el.querySelectorAll(".msg")].map((m) => m.textContent ?? "");
    expect(bodies().some((b) => b.includes("Writing"))).toBe(false);
    act(() => {
      t.push(liveFrame("Streaming "));
      t.push(liveFrame("words", 10));
    });
    await act(async () => flushPromises());
    const live = bodies().find((b) => b.includes("Writing"));
    expect(live).toContain("Streaming words");
    expect(el.textContent).not.toContain("missed");
    act(() => t.push(liveFrame("later", 500, { gap: true })));
    await act(async () => flushPromises());
    expect(el.textContent).toContain("Part of this text was missed");
    expect(el.textContent).toContain("later");
    // A bare live_end has no exact terminal receipt: keep the live text and independent saved prose.
    db.history["lead"] = [...(db.history["lead"] ?? []), { node_id: "saved-1", kind: "assistant_response", excerpt: "Final saved answer", items: [{item_identity:"text",kind:"text",text:"Final saved answer",text_complete:true}], provenance: { created_at: "2099-01-01T00:00:00+09:00", sender: { kind: "shellboy" } } }];
    act(() => {
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      t.push({ t: "live_end", thread_id: "lead" });
    });
    await act(async () => {
      await settle(t, db);
    });
    const retainedPreview = el.querySelector('[data-live-overlay]')!;
    expect(retainedPreview).not.toBeNull();
    expect(retainedPreview.textContent).toContain("later");
    expect(retainedPreview.querySelector('small.mono')?.textContent).toBe(model.t.value("convo.live"));
    expect(el.querySelector('[data-node="saved-1"]')?.textContent).toContain("Final saved answer");
    expect(retainedPreview.contains(el.querySelector('[data-node="saved-1"]'))).toBe(false);
    expect(el.textContent).toContain("Final saved answer");
    await act(async()=>{const group=el.querySelector<HTMLDetailsElement>("[data-work-group]");if(group){group.open=true;group.dispatchEvent(new Event("toggle"));}await flushPromises();});
    expect(el.textContent).not.toContain("Checking response kind");
    expect(el.querySelector("[data-internal-records]")).not.toBeNull();
    expect(el.textContent).toContain("later");
  });

  it("keeps an unanchored live reply and a new saved human independently visible", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["live.text", "history.window"] });
    const el = draw(model);
    act(() => t.push(liveFrame("Live answer")));
    await act(async () => flushPromises());
    db.history.lead = [...(db.history.lead ?? []), { node_id: "user-new", kind: "user", excerpt: "New human message", provenance: { sender: { kind: "human" } } }];
    act(() => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
    await act(async () => settle(t, db));
    expect(text(el)).toContain("Live answer");
    expect(el.querySelector('[data-node="user-new"]')).not.toBeNull();
    model.dispose();
  });

  it("preserves canonical saved order without inventing an unanchored live insertion ordinal", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["live.text", "history.window"] });
    const el = draw(model);
    act(() => t.push(liveFrame("Answer before save")));
    await act(async () => flushPromises());
    db.history.lead = [...(db.history.lead ?? []), { node_id: "saved-order", kind: "assistant_response", excerpt: "Saved answer", items: [{item_identity:"text",kind:"text",text:"Saved answer",text_complete:true}], provenance: { sender: { kind: "shellboy" } } }];
    act(() => t.push({ t: "live_end", thread_id: "lead" }));
    await act(async () => settle(t, db));
    db.history.lead = [...db.history.lead, { node_id: "user-order", kind: "user", excerpt: "Later human", provenance: { sender: { kind: "human" } } }];
    act(() => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
    await act(async () => settle(t, db));
    expect(text(el)).toContain("Saved answer");
    expect(text(el)).toContain("Answer before save");
    expect(text(el)).toContain("Later human");
    expect(text(el).indexOf("Saved answer")).toBeLessThan(text(el).indexOf("Later human"));
    model.dispose();
  });

  it("updates the footer and sidebar together from fresh page-two activity and reply facts", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", configure(db) {
      // In Core's created order: the 50 newer Threads, then lead.
      const created = (i: number) => new Date(Date.UTC(2026, 0, 1) - i * 60_000).toISOString();
      const list = [...Array.from({ length: 50 }, (_, i) => summary(`first-${i}`, { created_at: created(i) })), { ...db.threads.lead!, activity: "completed", created_at: created(50) }];
      const base = db.answer.bind(db);
      db.answer = call => call.command === "thread.list"
        ? ((call.args as { thread_ids?: string[]; cursor?: string }).thread_ids
          ? { ok: true, result: { items: (call.args as { thread_ids: string[] }).thread_ids.flatMap(id => db.threads[id] ? [db.threads[id]] : []) } }
          : (call.args as { cursor?: string }).cursor
            ? { ok: true, result: { items: [{ ...db.threads.lead!, activity: db.threads.lead!.activity }] } }
            : { ok: true, result: { items: list.slice(0, 50), next_cursor: "page-two" } })
        : base(call);
      db.threads.lead = list[50]!;
    } });
    try {
      const el = draw(model);
      await act(async () => { const more = model.data.readThreadListAction("main", "more"); await settle(t, db); await more; });
      // Text other than the visible state word, which repeats the character's accessible name (#547).
      const footer = () => { const row = el.querySelector(".conversation-status")?.cloneNode(true) as Element | undefined; row?.querySelectorAll(".tooltip-bubble, [data-state-word]").forEach(node => node.remove()); return row?.textContent?.trim(); };
      const mark = () => [...el.querySelectorAll('[data-sidebar-row]')].find(row => row.querySelector('a[href*="lead"]'))?.querySelector('[data-status]')?.getAttribute('data-status');
      expect(footer()).toBe("");
      expect(el.querySelector('.conversation-status [role="img"]')?.getAttribute("aria-label")).toBe("No activity");
      expect(el.querySelector('.conversation-status [data-state-word]')?.textContent).toBe("No activity");
      expect(el.querySelector('[data-conversation-header] [data-status="idle"]')?.textContent).toBe("");
      expect(mark()).toBe("idle");
      for (const [activity, count, status] of [["awaiting_model", 0, "running"], ["tools", 0, "running"], ["completed", 1, "idle"], ["completed", 0, "idle"]] as const) {
        db.threads.lead = summary("lead", { ...db.threads.lead, activity, awaiting_named_count: count });
        await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }); await settle(t, db); });
        expect(mark()).toBe(status);
        const row = el.querySelector('a[href="#/conversation/lead"]')!.closest('[role="treeitem"]')!;
        const questionLabel = model.t.value("sidebar.ownQuestions", { n: String(count) });
        expect(accessibleDescription(row).includes(questionLabel)).toBe(count > 0);
        if (status === "running") expect(footer()).not.toContain(model.t.value("status.completed"));
        else expect(footer()).toBe("");
        expect(el.querySelector("[data-conversation-header] [data-status]")?.getAttribute("data-status")).toBe(status);
      }
      for (const [activity, label] of [["recovery", "Recovery wait"], ["failed", "Failed"]] as const) {
        db.threads.lead = summary("lead", { ...db.threads.lead, activity, awaiting_named_count: 0 });
        await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }); await settle(t, db); });
        const status = el.querySelector(".conversation-status")!;
        expect(status.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe(label);
        expect(status.querySelector(".character-status")?.getAttribute("data-character")).toBe("error");
        expect(status.querySelector(".character-status")?.getAttribute("data-tone")).toBe("bad");
      }
    } finally { model.dispose(); }
  });

  it("keeps the saved human row before the unmatched live suffix in the windowed reader", async () => {
    const owner = new WindowOwner(8);
    owner.decorate = (i, item) => i === 8 ? { ...item, kind: "user", excerpt: "Forbidden aggregate human", items:[{kind:"text",item_identity:"body",text:"Window human",text_complete:true}] } : item;
    const { model, t, db } = await fixtureModel({ capabilities: ["live.text", "history.window"], configure(db) {
      const base = db.answer.bind(db);
      db.answer = (c) => c.command === "history.window" ? owner.answer(c) : base(c);
    } });
    const el = draw(model);
    await act(async () => settle(t, db));
    act(() => t.push(liveFrame("Window live answer")));
    await act(async () => flushPromises());
    owner.append(1);
    act(() => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
    await act(async () => settle(t, db));
    expect(text(el)).toContain("Window live answer");
    expect(text(el)).toContain("Window human");
    expect(text(el).indexOf("Window human")).toBeLessThan(text(el).indexOf("Window live answer"));
    model.dispose();
  });

  it("shows at the end of the windowed reader too, and keeps following as it grows", async () => {
    const owner = new WindowOwner(0);
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(callback: ResizeObserverCallback) { callbacks.push(callback); } observe() {} unobserve() {} disconnect() {} });
    const clock = animationClock();
    const { model, t } = await fixtureModel({ capabilities: ["live.text", "history.window"], route: "conversation", threadId: "lead", configure: db => {
      // An empty but supported positional snapshot isolates scroll-follow from synthetic saved-row sizing.
      db.history.lead = [];
      const base = db.answer.bind(db);
      db.answer = call => call.command === "history.window" ? owner.answer(call) : base(call);
    } });
    const el = draw(model, {}, undefined, clock.scheduler);
    expect(model.binding.value?.longReader.value).toBeTruthy();
    const box = el.querySelector<HTMLElement>(".scroll")!;
    let height = 100;
    Object.defineProperty(box, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(box, "clientHeight", { configurable: true, value: 0 });
    box.scrollTop = height;
    for (let i = 0; i < 3; i++) {
      height += 50;
      await act(async () => {
        t.push(liveFrame("word ", i * 5));
        callbacks[0]!([], {} as ResizeObserver);
        clock.deliver();
        await flushPromises();
      });
      expect(box.scrollTop, "following").toBe(height);
    }
    expect(box.textContent).toContain("word word word");
    expect(box.textContent).toContain("Writing");
    expect(el.querySelector('.conversation-column-chrome > .conversation-status [role="img"]')?.getAttribute("aria-label")).toContain("Running");
    expect(box.querySelector(".conversation-status")).toBeNull();
    expect(el.querySelectorAll(".conversation-status")).toHaveLength(1);
  });

  it("keeps the conversation loading until the owner announces whether it supports history", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", initialOwner: { state: "unreachable" }, settle: false,
      ownerResponds: call => call.command !== "history.window",
      configure(db) { db.history.lead = [db.history.lead![0]!]; } });
    const el = draw(model);
    const unsupported = "Conversation history is unavailable";
    const saved = "Improve history search and verify the changes.";
    expect(el.querySelector('[role="status"][aria-label="Loading conversation"]')).not.toBeNull();
    expect(el.textContent).not.toContain(unsupported);

    act(() => t.push({ t: "owner", event: "connected", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: [] } } }));
    expect(el.textContent).toContain(unsupported);

    const historyRequest = t.request("history.window", call => (call.args as { thread_id?: string }).thread_id === "lead");
    act(() => t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window"] } } }));
    const call = await historyRequest;
    const answer = db.answer(call);
    if (!answer.ok) throw Error("The selected Thread History fixture must answer its window request");
    expect(el.textContent).not.toContain(saved);
    const published = domPublication(el, () => text(el).includes(saved));
    try {
      await act(async () => t.ok(call.id, answer.result));
      await published.promise;
      expect(el.textContent).not.toContain(unsupported);
    } finally { published.dispose(); }
  });

  it("a Thread with no held text shows no message, and an unsupported owner is explicitly unavailable and does not render partial history", async () => {
    const plain = await fixtureModel({ capabilities: ["live.text", "history.window"] });
    const el = draw(plain.model);
    act(() => plain.t.push({ t: "live_end", thread_id: "lead" }));
    expect(el.textContent).not.toContain("Writing");
    render(null, host!);
    host?.remove();
    const off = await fixtureModel({ capabilities: ["live.text"] });
    const el2 = draw(off.model);
    act(() => off.t.push(liveFrame("hidden words")));
    await act(async () => flushPromises());
    expect(el2.textContent).toContain("Conversation history is unavailable");
    expect(el2.textContent).not.toContain("hidden words");
    expect(el2.textContent).not.toContain("Writing");
  });

  it("text arriving does not re-render the Conversation, only the live message", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["live.text", "history.window"] });
    const el = draw(model);
    let conversation = 0;
    const previous = options.diffed;
    options.diffed = (vnode) => {
      if (vnode.type === Conversation) conversation++;
      previous?.(vnode);
    };
    try {
      for (let i = 0; i < 20; i++) {
        act(() => t.push(liveFrame("word ", i * 5)));
        await act(async () => flushPromises());
      }
    } finally {
      options.diffed = previous;
    }
    expect(el.textContent).toContain("word word word");
    expect(conversation).toBe(0);
  });
});

describe("publication by row (Studio issue 593)", () => {
  it("a content commit of the selected Thread renders its row and the conversation, not the page surface", async () => {
    // Reads by ID carry the change position, as Core's do, so the shown rows are held current: a content change of
    // a root then replaces its row where it is, without reading All again (Studio issue 587).
    const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window", "events.thread_summary"], configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => {
        const out = answer(call);
        return out.ok && call.command === "thread.list" && (call.args as { thread_ids?: string[] }).thread_ids
          ? { ...out, result: { ...(out.result as object), change_cursor: activeCursor(0) } } : out;
      };
    } });
    draw(f.model);
    await act(async () => { await settle(f.t, f.db); });
    const renders = { surface: 0, row: 0, conversation: 0 };
    const named = (type: unknown, name: string) => typeof type === "function" && type.name === name;
    const previous = options.diffed;
    options.diffed = vnode => {
      if (named(vnode.type, "AppSurface")) renders.surface++;
      if (vnode.type === AppSidebarOccurrence && (vnode.props as unknown as Parameters<typeof AppSidebarOccurrence>[0]).node.member.thread_id === "lead") renders.row++;
      if (named(vnode.type, "ConversationContent")) renders.conversation++;
      previous?.(vnode);
    };
    try {
      // The title stays; the row's content and the Thread's details change. The image carries Core's
      // `has_children`, as the read did (lead has children): no membership fact changes.
      f.db.threads.lead = { ...f.db.threads.lead!, excerpt: "A newer excerpt", updated_at: "2026-11-08T10:00:00.000Z" };
      f.db.details.lead = { ...f.db.details.lead!, detail_revision: 2, context_usage: { last_successful_attempt: { input_tokens: 52000, cached_tokens: 48000 } } };
      act(() => f.t.push({ t: "changed", list: false, config_changed: false, thread_ids: ["lead"],
        summaries: { from: activeCursor(0), to: activeCursor(1), changes: [{ thread_id: "lead", seq: 1, summary: { ...f.db.threads.lead!, has_children: true, active: true } }] } }));
      await act(async () => { await settle(f.t, f.db); });
    } finally { options.diffed = previous; }
    expect(renders.row).toBeGreaterThan(0);
    expect(renders.conversation).toBeGreaterThan(0);
    expect(renders.surface).toBe(0);
  });
});

describe("Conversation", () => {
  it("shows the Thread, its steps and measured context, and hides bookkeeping", async () => {
    const { model } = await fixtureModel({ connectionKind: "http",configure(db){
      // This control asserts the public history execution metadata, not a shell-map join.
      db.history.lead=(db.history.lead as import('../../../data/src/protocol').HistoryItem[]).map(node=>({...node,executions:node.executions?.map(execution=>execution.execution_id==='exec-1'?{...execution,exit_code:0}:execution)}));
    }});
    const el = draw(model);
    expect(text(el)).toContain("Improve history search");
    expect(text(el)).not.toContain("cargo test history::search");
    await act(async () => {
      const row=model.conversation.value.find(row=>row.type==='steps')!;
      if(row.type==='steps')model.binding.peek()!.toolStepChoices.value=new Map(row.steps.map(step=>[step.executionId,true]));
      const group=el.querySelector<HTMLDetailsElement>('[data-work-group]');if(group){group.open=true;group.dispatchEvent(new Event('toggle'));}
      await flushPromises();
    });
    expect(el.querySelector("[data-work-group] .work-element-row")).toBeTruthy();
    expect(text(el)).toContain("cargo test history::search");
    const exitedExecution=[...el.querySelectorAll('[data-execution-id]')].find(row=>row.textContent?.includes('cargo test history::search'));
    expect(exitedExecution?.querySelector('[data-execution-line]')?.textContent).toContain('Completed');
    expect(exitedExecution?.querySelector('.work-element-row')?.getAttribute('data-exit-code')).toBe('0');
    Object.defineProperty(el.querySelector('.app'), 'clientWidth', { configurable: true, value: 1280 });
    await act(async () => {
      const row = model.conversation.value.find(row => row.type === "steps");
      if (row?.type === "steps") model.openInPanel({ kind: "step", id: row.steps[0]!.executionId });
    });
    expect(el.querySelector("[data-panel-detail]")?.textContent).toContain("2.4s");
    expect(el.querySelector(".top [data-context-state]")).toBeNull();
    const ring = el.querySelector('.composer-row .context-ring')?.closest('button')!;
    expect(ring).not.toBeNull();
    act(() => ring.click());
    expect(el.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Thread");
    expect(el.querySelector('#panel-page-thread:not([hidden])')).not.toBeNull();
    expect(text(el)).not.toContain("Shellboy event v1");
    expect(el.querySelector('.st[data-status="running"]')).toBeTruthy();
  });
  it.each([
    { threshold: 1800000, state: "normal", compact: "41.2k / 1.8M", exact: "41,200 / 1,800,000" },
    { threshold: 0, state: "disabled", compact: "41.2k / off", exact: "41,200 / off" },
    { threshold: undefined, state: "unknown", compact: undefined, exact: undefined },
  ] as const)("shows compact context in the tooltip and exact context in the name: $state", async ({ threshold, state, compact, exact }) => {
    const { model } = await fixtureModel({ connectionKind: "http", configure(db) {
      for (const row of Object.values(db.details)) row.effective_auto_compact_at = threshold;
    } });
    const el = draw(model);
    const ring = el.querySelector('.composer-row .context-ring')?.closest('button')!;
    const name = ring.getAttribute("aria-label")!;
    expect(ring.getAttribute("title")).toBeNull();
    const tooltip = ring.parentElement?.querySelector('[popover]')?.textContent;
    expect(name).toContain(model.t.value(`context.state.${state}`));
    if (exact && compact) {
      expect(name).toContain(exact);
      expect(tooltip).toContain(compact);
    } else {
      expect(name).not.toMatch(/\d/);
      expect(tooltip).toBe(name);
    }
  });
  // An agent Thread's ring says only the agent's own amounts, with no state word; without a pair, its track and "Unknown" (#626).
  it.each([
    { agent_context: { used: 84_200, size: 200_000 }, state: "agent", compact: "84.2k / 200k", exact: "84,200 / 200,000" },
    { agent_context: undefined, state: "agentUnknown", compact: undefined, exact: undefined },
  ] as const)("shows an agent Thread's own occupancy in the ring: $state", async ({ agent_context, state, compact, exact }) => {
    const { model } = await fixtureModel({ connectionKind: "agent", configure(db) {
      for (const row of Object.values(db.details)) Object.assign(row, { agent_context, effective_auto_compact_at: 1000, summarizing: true });
    } });
    const el = draw(model);
    const svg = el.querySelector('.composer-row .context-ring')!;
    const ring = svg.closest('button')!;
    const name = ring.getAttribute("aria-label")!;
    const tooltip = ring.parentElement?.querySelector('[popover]')?.textContent;
    expect(svg.getAttribute("data-context-state")).toBe(state);
    expect(el.querySelector('.composer-row .context-ring-motion[data-running]')).toBeNull();
    if (exact && compact) {
      expect(name).toBe(`${model.t.value("context.title")}: ${exact}`);
      expect(tooltip).toBe(`${model.t.value("context.title")}: ${compact}`);
    } else {
      expect(name).toBe(`${model.t.value("context.title")}: ${model.t.value("context.state.agentUnknown")}`);
      expect(svg.querySelectorAll("circle")).toHaveLength(1);
    }
  });
  it("offers Stop only with an open Run, and the composer needs a connection", async () => {
    const { model, t } = await fixtureModel();
    const el = draw(model);
    expect(el.querySelector('button[aria-label="Running actions"]')).toBeTruthy();
    act(() => t.drop());
    const send = el.querySelector<HTMLButtonElement>(".composer-root .btn-primary")!;
    expect(send.getAttribute("aria-disabled")).toBe("true");
    // The status bar names the lost connection; Send keeps its place and points there (Studio #603).
    expect(send.getAttribute("aria-describedby")).toBe(CONNECTION_STATUS_ID);
    expect(document.getElementById(CONNECTION_STATUS_ID)?.textContent).toBe(model.t.value("conn.reconnecting"));
  });
  it("shows recovery with the owner's words and a Retry", async () => {
    const { model, t, db } = await fixtureModel();
    const el = draw(model);
    await act(async () => {
      model.openThread("broken");
      await (await import("../../../data/test/harness")).settle(t, db);
    });
    // The status row carries the short reason and the actions; nothing is added above the composer (#539).
    const status = el.querySelector('[data-conversation-row="status"]')!;
    expect(el.querySelector(".dock .notice")).toBeNull();
    expect(text(status.querySelector("[data-status-description]")!)).toBe("provider: connection interrupted");
    expect([...el.querySelectorAll("button")].filter(button => text(button).trim() === "Retry").map(button => status.contains(button))).toEqual([true]);
    // The full content is the first card of the Work tab, opened from the row.
    act(() => status.querySelector<HTMLButtonElement>(`button[aria-label="${model.t.value("status.recovery")}"]`)!.click());
    expect(model.panelTab.value).toBe("work");
    const diagnostic = el.querySelector("#panel-page-work [data-embedded-view=diagnostic] [data-owner-diagnostic]")!;
    expect(text(diagnostic)).toContain("provider: connection interrupted");
    expect(text(diagnostic)).toContain("Choose an action");
    expect(text(el.querySelector("#panel-page-work [data-embedded-view=diagnostic]")!)).toContain(model.t.value("recovery.body"));
  });
  it("starts Usage only when shown and retains its lease across tab switches", async () => {
    const observers = new Map<Element, ResizeObserverCallback>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly notify: ResizeObserverCallback) {}
      observe(target: Element) { observers.set(target, this.notify); }
      unobserve(target: Element) { observers.delete(target); }
      disconnect() { for (const [target, notify] of observers) if (notify === this.notify) observers.delete(target); }
    });
    const { model, t, db } = await fixtureModel({ connectionKind: "http" });
    const el = draw(model);
    const panel = el.querySelector<HTMLElement>("[data-panel-root]")!;
    const info = () => el.querySelector(`section[aria-label="${translator("en")("panel.usage")}"]`)?.textContent ?? "";
    const reveal = (shown: boolean) => act(() => {
      panel.style.display = shown ? "block" : "none";
      observers.get(panel)!([], {} as ResizeObserver);
    });
    expect(info()).toBe("");
    act(() => el.querySelector<HTMLButtonElement>('button[aria-label^="Context:"]')!.click());
    reveal(false);
    expect(info()).toBe("");
    reveal(true);
    expect(info()).toContain(model.t.value("common.loading"));
    expect(info()).not.toContain("Owner doesn't report this");
    await act(async () => { await settle(t, db); });
    expect(info()).toContain("75%");
    reveal(false);
    expect(info()).toContain("75%");
    const answer = db.answer.bind(db);
    db.answer = call => call.command !== "usage.get" ? answer(call) : { ok: true, result: {
      thread_id: "lead", coverage: { scope_complete: true }, model_attempts: { completed: {
        count: 4, input_tokens: { known_sum: 160000, overflow: false, unknown_count: 0 },
        output_tokens: { known_sum: 3200, overflow: false, unknown_count: 0 },
        cached_tokens: { known_sum: 80000, overflow: false, unknown_count: 0 },
      } },
    } };
    await act(async () => { t.push({ t: "resync" }); await settle(t, db); });
    expect(info()).toContain("50%");
    act(() => model.setPanelTab("work"));
    expect(el.querySelector("#panel-page-thread")?.hasAttribute("hidden")).toBe(true);
    reveal(true);
    act(() => model.setPanelTab("thread"));
    expect(info()).toContain("50%");
  });
  it("edits and resets only the selected Thread setting, then waits for hint readback before Undo", async () => {
    const { model, t, db } = await fixtureModel({ connectionKind: "http", capabilities: ["thread.settings"], configure(db) {
      Object.assign(db.details.lead!, { spill: false, effective_spill: false, auto_compact_at: null, effective_auto_compact_at: 200000 });
    } });
    const el = draw(model);
    act(() => model.setPanelTab("thread"));
    const row = (key: string) => el.querySelector<HTMLElement>(`[data-setting-id="thread.${key}"]`)!;
    const button = (key: string, label: string) => [...row(key).querySelectorAll("button")].find(x => label === "Change"
      ? x.getAttribute("aria-label") === model.t.value("threadSettings.changeNamed", { field: row(key).querySelector("dt")!.textContent! }) : x.textContent === label)!;
    expect(row("auto_compact_at").textContent).toContain("200000");
    expect(row("cwd").textContent).not.toContain("Default");
    expect(row("spill").textContent).toContain("Off");
    act(() => button("cwd", "Change").click());
    const input = row("cwd").querySelector("input")!;
    expect(document.activeElement).toBe(input);
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(button("cwd", "Change"));
    expect(t.calls("thread.set")).toHaveLength(0);
    act(() => button("spill", "Change").click());
    act(() => button("spill", "Reset to default").click());
    const call = t.calls("thread.set").at(-1)!;
    expect(call.args).toEqual({ thread_id: "lead", spill: "" });
    const reads = t.calls("thread.get").length;
    await act(async () => { t.ok(call.id, { ...db.details.lead, spill: null, effective_spill: true }); });
    expect(row("spill").textContent).toContain("Off");
    expect(button("spill", "Undo")).toBeUndefined();
    expect(t.calls("thread.get")).toHaveLength(reads);
    db.answered.add(call.id);
    db.details.lead = { ...db.details.lead!, detail_revision: 2, spill: null, effective_spill: true };
    db.threads.lead = { ...db.threads.lead!, detail_revision: 2 };
    await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
    expect(row("spill").textContent).toContain("On");
    act(() => button("spill", "Undo").click());
    expect(t.calls("thread.set").at(-1)?.args).toEqual({ thread_id: "lead", spill: "off" });
  });
  it("closes an untouched title editor without writing the display title", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["thread.settings"] });
    const el = draw(model);
    act(() => model.setPanelTab("thread"));
    const row = el.querySelector<HTMLElement>('[data-setting-id="thread.title"]')!;
    act(() => row.querySelector("button")!.click());
    const editor = el.querySelector('dialog[open]')!;
    expect(editor.querySelector("input")?.value).toBe(model.details.value?.title);
    await act(async () => { editor.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
    expect(el.querySelector('dialog[open] input')).toBeNull();
    expect(t.calls("thread.set")).toHaveLength(0);
  });

  it("closes untouched inherited threshold and spill editors without creating overrides", async () => {
    const { model, t } = await fixtureModel({ connectionKind: "http", capabilities: ["thread.settings"], configure(db) {
      db.details.lead = { ...db.details.lead!, auto_compact_at: null, effective_auto_compact_at: 200000,
        spill: null, effective_spill: true };
    } });
    const el = draw(model);
    act(() => model.setPanelTab("thread"));
    for (const [key, prefill] of [["auto_compact_at", "200000"], ["spill", "on"]] as const) {
      const row = el.querySelector<HTMLElement>(`[data-setting-id="thread.${key}"]`)!;
      const action = (name: string) => [...row.querySelectorAll("button")].find(button => button.textContent === name)!;
      act(() => row.querySelector<HTMLButtonElement>("button[aria-label]")!.click());
      expect(row.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")?.value).toBe(prefill);
      await act(async () => { action("Save").click(); });
      expect(row.querySelector("input, select")).toBeNull();
      expect(row.textContent).not.toContain("Default");
    }
    expect(t.calls("thread.set")).toHaveLength(0);
  });

  it("clears an unreadable output override without calling it unset or offering a guessed Undo", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.settings"], configure(db) {
      db.details.lead = { ...db.details.lead!, max_tokens: Number.MAX_SAFE_INTEGER + 1 };
    } });
    const el = draw(model);
    act(() => model.setPanelTab("thread"));
    const row = () => el.querySelector<HTMLElement>('[data-setting-id="thread.max_tokens"]')!;
    expect(row().textContent).toContain(model.t.value("common.notReadable"));
    expect(row().textContent).not.toContain("Not set");
    act(() => row().querySelector<HTMLButtonElement>("button[aria-label]")!.click());
    expect(row().textContent).toContain("Reset to default");
    act(() => [...row().querySelectorAll("button")].find(b => b.textContent === "Reset to default")!.click());
    const call = t.calls("thread.set").at(-1)!;
    expect(call.args).toEqual({ thread_id: "lead", max_tokens: "" });
    // While one setting saves, every other row's trigger is running too (Studio issue 629).
    const others = [...el.querySelectorAll<HTMLElement>('[data-setting-id^="thread."]')].filter(other => other !== row())
      .flatMap(other => [...other.querySelectorAll('button[aria-label^="Change "]')]);
    expect(others.length).toBeGreaterThan(1);
    expect(others.map(button => button.getAttribute("aria-busy"))).not.toContain(null);
    const readback = { ...db.details.lead!, detail_revision: 2, max_tokens: null, effective_max_tokens: 32768 };
    db.answered.add(call.id);
    await act(async () => { t.ok(call.id, readback); });
    // The row's standing line stays while the readback is pending; no wait line replaces it (Studio issue 629).
    expect(row().querySelector('[role="status"]')?.textContent).toBe(model.t.value("config.applyNow"));
    expect(row().textContent).not.toContain("32.8k");
    db.details.lead = readback;
    db.threads.lead = { ...db.threads.lead!, detail_revision: 2 };
    await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
    expect(row().textContent).not.toContain("Reset to default");
    expect(row().querySelector('[title="32,768"]')?.textContent).toBe("32.8k");
    expect(row().textContent).not.toContain("Undo");
  });
  it("keeps an unfilled context disclosure without reporting usage when the owner has no measurement", async () => {
    const { model, t, db } = await fixtureModel({ connectionKind: "http" });
    const lead = db.details.lead as unknown as Record<string, unknown>;
    delete lead.context_usage;
    const el = draw(model);
    await act(async () => {
      t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false });
      await (await import("../../../data/test/harness")).settle(t, db);
    });
    expect(el.querySelector("[data-context-state]")?.getAttribute("data-context-state")).toBe("unknown");
    const ring = el.querySelector('.composer-row .context-ring')?.closest('button');
    expect(ring?.getAttribute("aria-label")).toContain(model.t.value("context.state.unknown"));
    expect(ring?.getAttribute("aria-label")).not.toMatch(/\d/);
  });
});

describe("Frame", () => {
  it("offers all views as links in both the sidebar and the phone tab bar", async () => {
    const { model } = await fixtureModel();
    const el = draw(model);
    expect(el.querySelectorAll(".nav .nav-item").length).toBe(6);
    expect(el.querySelectorAll(".tabbar > .nav-item").length).toBe(2);
    expect(text(el.querySelector(".tabbar .more-tab")!)).toBe("More");
  });
  it("switches language without a reload", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox", pending: fixturePendingAdapter([]) });
    const el = draw(model);
    act(() => {
      model.lang.value = "ja";
    });
    await act(async () => { await settle(t, db); });
    expect(text(el)).toContain(model.t.value("inbox.emptyTitle"));
  });
  it("leaves Settings only on the second Escape when quick Settings is open", async () => {
    const { model, data } = await fixtureModel({ route: "settings", threadId: "lead" });
    const url = location.href;
    history.replaceState(null, "", "#/settings/general");
    const events = new AbortController();
    addEventListener("hashchange", () => model.applyRoute(parseRoute(location.hash)), { signal: events.signal });
    try {
      const page = draw(model);
      const toggle = page.querySelector<HTMLButtonElement>("[data-settings-toggle]")!;
      act(() => toggle.click());
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      const press = () => { toggle.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); };
      act(press);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(location.hash).toBe("#/settings/general");
      expect(page.querySelector(".view .subview-main h2")?.textContent).toBe(model.t.value("set.section.general"));
      await act(async () => {
        const changed = new Promise<void>(resolve => addEventListener("hashchange", () => resolve(), { once: true, signal: events.signal }));
        press();
        await changed;
      });
      expect(page.querySelector(".view .convo")).not.toBeNull();
      expect(page.querySelector(".conversation-header h1")?.textContent).toBe("Improve history search");
    } finally {
      events.abort();
      history.replaceState(null, "", url);
      model.dispose(); data.stop();
    }
  });

  it("moves composer focus to History only after Japanese composition and the open layer are finished", async () => {
    const { model, data } = await fixtureModel({ route: "conversation", threadId: "lead", lang: "ja", ownerResponds: () => true });
    const page = draw(model, { lang: "ja" });
    const editor = () => page.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${model.t.value("composer.label")}"]`);
    const history = () => page.querySelector<HTMLElement>("[data-conversation-history]");
    const ready = domPublication(page, () => !!editor() && !!history());
    try {
      await ready.promise;
      const input = editor()!;
      const press = (init: KeyboardEventInit = {}) => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init })); });
      act(() => { input.focus(); input.value = "下書き"; input.dispatchEvent(new Event("input", { bubbles: true })); });
      act(() => { input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
      press();
      expect(document.activeElement).toBe(input);
      act(() => { input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "下書き" })); });
      press({ isComposing: true });
      expect(document.activeElement).toBe(input);
      act(() => {
        const safari = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        Object.defineProperty(safari, "keyCode", { value: 229 });
        input.dispatchEvent(safari);
      });
      expect(document.activeElement).toBe(input);
      const settings = page.querySelector<HTMLButtonElement>("[data-settings-toggle]")!;
      act(() => { settings.click(); input.focus(); });
      press();
      expect(settings.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(settings);
      act(() => {
        input.focus();
        input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        settings.focus();
        input.focus();
      });
      press();
      expect(document.activeElement).toBe(history());
      expect(input.value).toBe("下書き");
      const altInbox = (target: HTMLElement) => act(() => {
        target.dispatchEvent(altChord({ key: "3", code: "Digit3", bubbles: true, cancelable: true }));
      });
      input.focus();
      altInbox(input);
      expect(document.activeElement).toBe(input);
      press();
      const inbox = domPublication(page, () => page.querySelector(".main > .top .crumb")?.textContent === model.t.value("view.inbox"));
      try { altInbox(history()!); await inbox.promise; } finally { inbox.dispose(); }
    } finally { ready.dispose(); model.dispose(); data.stop(); }
  });

  it("blocks page shortcuts until the filter menu closes", async () => {
    const { model, data } = await fixtureModel({ route: "settings", threadId: "lead" });
    const page = draw(model);
    try {
      const trigger = page.querySelector<HTMLButtonElement>(".filter-menu-trigger")!;
      act(() => trigger.click());
      const menu = page.querySelector<HTMLElement>('[role="menu"]')!;
      expect(menu).not.toBeNull();
      const goInbox = (target: HTMLElement) => act(() => { target.dispatchEvent(altChord({ key: "3", code: "Digit3", bubbles: true, cancelable: true })); });
      const crumb = () => page.querySelector(".main > .top .crumb")?.textContent;
      goInbox(menu);
      expect(crumb()).toBe(model.t.value("view.settings"));
      expect(page.querySelector('[role="menu"]')).not.toBeNull();
      act(() => { menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
      expect(page.querySelector('[role="menu"]')).toBeNull();
      goInbox(trigger);
      expect(crumb()).toBe(model.t.value("view.inbox"));
    } finally { model.dispose(); data.stop(); }
  });

  it("settings closes on Escape and on a press outside, and stays open for a press inside", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead" });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const toggle = () => el.querySelector<HTMLButtonElement>('.top .right .btn[data-settings-toggle]')!;
    act(() => toggle().click());
    act(() => { el.querySelector(".panel")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(el.querySelector(".panel")).not.toBeNull();
    const editor = el.querySelector<HTMLTextAreaElement>("textarea:not([readonly]):not([disabled])")!;
    editor.focus();
    expect(document.activeElement).toBe(editor);
    imeEscape(editor);
    expect(el.querySelector(".panel")).not.toBeNull();
    expect(document.activeElement).toBe(editor);
    act(() => { editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(el.querySelector(".panel")).toBeNull();
    expect(document.activeElement).toBe(toggle());
    act(() => toggle().click());
    act(() => { el.querySelector(".top h1, .top .crumb, main, .main")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
    expect(el.querySelector(".panel")).toBeNull();
    act(() => toggle().click());
    expect(el.querySelector(".panel")).not.toBeNull();
    act(() => { toggle().dispatchEvent(new Event("pointerdown", { bubbles: true })); toggle().click(); });
    expect(el.querySelector(".panel")).toBeNull();
  });
  it("names the owner being down in the band only (#552)", async () => {
    const { model, t } = await fixtureModel();
    const el = draw(model);
    act(() => t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }));
    expect(text(el.querySelector("footer.status")!)).toContain(model.t.value("conn.guidance.disconnected"));
    expect(text(el)).not.toContain("shellboy serve");
  });
  it("keeps a half-typed token through later attempts", async () => {
    const { model, t } = await fixtureModel();
    const el = draw(model);
    act(() => { t.drop(); t.refuse("token"); });
    expect(text(el.querySelector(".view")!)).toContain("Connect to Studio");
    const field = el.querySelector<HTMLInputElement>('.view .auth-view input[type="password"]')!;
    act(() => { field.value = "half"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { t.drop(); t.refuse("token"); });
    expect(el.querySelector('.view .auth-view input[type="password"]')).toBe(field);
    expect(field.value).toBe("half");
  });
});

describe("Recorded usage (#118)", () => {
  const group = (key: string, input = 100) => usageItem(key, { input, cached: 40, output: 3, count: 1 });
  const choose = (el: HTMLElement, label: string) => Array.from(el.querySelectorAll("button")).find(b => buttonAccessibleName(b) === label);
  async function byThread(items: ReturnType<typeof usageItem>[]) {
    const r = await fixtureModel({ route: "analytics", section: "threads", configure(db) {
      const orig = db.answer.bind(db);
      db.answer = c => c.command === "usage.get" && (c.args as { group_by?: string }).group_by === "thread"
        ? { ok: true, result: usagePage(items) } : orig(c);
    } });
    const el = draw(r.model);
    act(() => choose(el, "Table")!.click());
    return { ...r, el };
  }
  const dispose = (r: Awaited<ReturnType<typeof fixtureModel>>) => { r.model.dispose(); r.data.stop(); };
  async function publishUsage(el: HTMLElement, published: () => boolean, reply: () => void) {
    const visible = domPublication(el, published);
    try {
      await act(async () => { reply(); });
      await visible.promise;
    } finally { visible.dispose(); }
  }
  it("opens a selected Thread's historical model totals with the existing owner read", async () => {
    const r = await byThread([group("lead")]);
    try {
      const show = () => choose(r.el, "Show models: Improve history search")!;
      const breakdown = () => r.el.querySelector('section[aria-label="Models for Improve history search"]');
      const open = async (model: string) => {
        const read = r.t.request("usage.get", ({ args }) => {
          const query = args as { group_by?: string; thread_id?: string };
          return query.group_by === "model" && query.thread_id === "lead";
        });
        act(() => show().click());
        const { id } = await read;
        await publishUsage(r.el, () => [...(breakdown()?.querySelectorAll("td") ?? [])].some(cell => text(cell) === model),
          () => r.t.ok(id, { ...usagePage([group(model)]), group_by: "model", thread_id: "lead" }));
      };
      expect(show().hasAttribute("aria-pressed")).toBe(false);
      await open("historical-model");
      act(() => show().click());
      expect(breakdown()).not.toBeNull();
      act(() => choose(r.el, "Ranking")!.click());
      expect(breakdown()).toBeNull();
      act(() => choose(r.el, "Table")!.click());
      expect(breakdown()).toBeNull();
      await open("reopened-model");
      act(() => choose(r.el, "Close models")!.click());
      expect(breakdown()).toBeNull();
    } finally { dispose(r); }
  });
  it.each(["empty", "first refusal", "later refusal"] as const)("keeps the named view choice through a period change and %s", async outcome => {
    const r = await fixtureModel({ route: "analytics", section: "threads", nowMs: () => ANALYTICS_NOW, configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "usage.get" && (call.args as { group_by?: string }).group_by === "thread"
        ? { ok: true, result: usagePage([group("lead")]) } : answer(call);
    } });
    respondAsOwner(r.t, r.db);
    try {
      const el = draw(r.model);
      const view = el.querySelector<HTMLElement>('[role="group"][aria-label="By Thread view"]')!;
      const table = choose(view, "Table")!;
      expect(choose(view, "Ranking")?.getAttribute("aria-pressed")).toBe("true");
      table.focus();
      act(() => table.click());
      expect(el.ownerDocument.activeElement).toBe(table);
      const usage = () => el.querySelector<HTMLElement>('section[aria-label="Usage by Thread"]')!;
      const retry = () => choose(el, "Retry");
      const row = (name: string) => choose(usage(), `Show models: ${name}`);
      expect(row("Improve history search")).toBeDefined();
      const period = periodOf(14, ANALYTICS_NOW, 540);
      const threadRead = (cursor?: string) => r.t.request("usage.get", ({ args }) => {
        const query = args as { group_by?: string; since?: string; until?: string; cursor?: string };
        return query.group_by === "thread" && query.since === period.since && query.until === period.until && query.cursor === cursor;
      });
      const first = threadRead();
      act(() => choose(el, "14 days")!.click());
      const { id } = await first;
      const empty = () => text(usage()).includes(r.model.t.value("panel.emptyList"));
      if (outcome === "empty") {
        await publishUsage(el, empty, () => r.t.ok(id, usagePage([])));
        expect(retry()).toBeUndefined();
      } else if (outcome === "first refusal") {
        await publishUsage(el, () => !!retry(), () => r.t.ownerError(id, "io_failed", "refused"));
      } else {
        const next = threadRead("next");
        await publishUsage(el, () => !!row("Improve history search"), () => r.t.ok(id, usagePage([group("lead")], "next")));
        const page = await next;
        await publishUsage(el, () => !!retry(), () => r.t.ownerError(page.id, "io_failed", "refused"));
        expect(row("Improve history search")).toBeDefined();
        const attempt = threadRead("next");
        act(() => retry()!.click());
        const retried = await attempt;
        await publishUsage(el, () => !!row("Review query path"), () => r.t.ok(retried.id, usagePage([group("child")])));
        expect(row("Improve history search")).toBeDefined();
        expect(retry()).toBeUndefined();
      }
      expect(table.getAttribute("aria-pressed")).toBe("true");
      if (outcome !== "later refusal") expect(usage().querySelector("table")).toBeNull();
    } finally { dispose(r); }
  });
  async function info(missingUsage = false) {
    const r = await fixtureModel({ connectionKind: "http", configure(db) {
      const orig = db.answer.bind(db);
      db.answer = c => c.command === "usage.get" ? { ok: true, result: {
        ...group("lead"), thread_id: "lead", coverage: { scope_complete: true },
        ...(missingUsage ? { cache: { ...group("lead").cache, paired_count: 0, unknown_pair_count: 1 } } : {}),
        model_attempts: { ...group("lead").model_attempts, ...usageItem("lead", { input: 23, cached: 4, output: 7, state: "failed", count: 1 }).model_attempts },
        compaction: usageItem("lead", { input: 100, cached: 40, output: 3, compactions: 1, summary: [71, 16, 8] }).compaction,
      } } : orig(c);
    } });
    let notify!: ResizeObserverCallback;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { this.callback = callback; }
      private callback: ResizeObserverCallback;
      observe(target: Element) { if (target.hasAttribute("data-panel-root")) notify = this.callback; }
      unobserve() {}
      disconnect() {}
    });
    const el = draw(r.model);
    await act(async () => { el.querySelector<HTMLButtonElement>('button[aria-label^="Context:"]')!.click(); el.querySelector<HTMLElement>("[data-panel-root]")!.style.display = "block"; notify([], {} as ResizeObserver); });
    await act(async () => { await settle(r.t, r.db); });
    return { ...r, panel: el.querySelector(`section[aria-label="${translator("en")("panel.usage")}"]`)! };
  }
  it("includes failed attempts in the mounted Thread Info totals", async () => {
    const r = await info();
    try { expect(r.panel).not.toBeNull(); expect(text(r.panel)).toContain("123"); } finally { dispose(r); }
  });
  it("shows the cache rate of known pairs and the excluded request count", async () => {
    const g = group("lead", 200); g.cache.unknown_pair_count = 1; g.model_attempts.completed!.cached_tokens.unknown_count = 1;
    const r = await byThread([g]);
    try { const row = r.el.querySelector("tbody tr")!; expect(text(row)).toContain("20%"); expect(text(row)).toContain(r.model.t.value("usage.excludedOne")); expect(text(row)).not.toContain("No value"); } finally { dispose(r); }
  });
  it("keeps cache exclusions visible when there are no usable pairs", async () => {
    const g = usageItem("lead", { input: null, cached: null, output: 3, count: 1, unknown: 1 });
    const r = await byThread([g]);
    try {
      const t = r.model.t.value;
      const cell = [...r.el.querySelectorAll('tbody td')].find(td => td.getAttribute('data-label') === t("series.cacheRate"));
      expect(cell).toBeDefined();
      expect(text(cell!)).toContain(t("usage.excludedOne"));
      expect(text(cell!)).not.toMatch(/\d\s*%/);
    } finally { dispose(r); }
    const thread = await info(true);
    try {
      const t = thread.model.t.value;
      const term = [...thread.panel.querySelectorAll('[data-row-family=metric] > dt')].find(dt => text(dt) === t("series.cacheRate"));
      const value = term?.nextElementSibling;
      expect(value).toBeDefined();
      expect(text(value!)).not.toMatch(/\d\s*%/);
      // The excluded note is the row's own line under the value (#580).
      const note = value?.nextElementSibling;
      expect(note?.classList.contains("section-value-note")).toBe(true);
      expect(text(note!)).toContain(t("usage.excludedOne"));
    } finally { dispose(thread); }
  });
  it("replaces pending Overview values when the held usage page arrives", async () => {
    const r = await fixtureModel({ route: "analytics", section: "overview", settle: false });
    try {
      const orig = r.db.answer.bind(r.db);
      let held: ReturnType<typeof r.t.calls>[number] | undefined;
      const onCall = r.t.onCall;
      r.t.onCall = c => {
        onCall?.(c);
        if (c.command === "usage.get" && (c.args as { cursor?: string }).cursor) {
          held = c;
          r.db.answered.add(c.id);
        }
      };
      await settle(r.t, r.db);
      const el = draw(r.model);
      expect(choose(el, "Stop")).toBeDefined();
      const values = { "Effective tokens": "2.72M", "Cache rate": "52%", "Summary cost": "6.41k", "Compaction events": "3" };
      const card = (name: string) => {
        const group = [...el.querySelectorAll('[role="group"][aria-labelledby]')].find(group =>
          el.querySelector(`#${group.getAttribute("aria-labelledby")}`)?.textContent === name);
        if (!group) throw Error(`Missing ${name} card`);
        return group;
      };
      const showsValue = (name: string, value: string) => [...card(name).querySelectorAll("*")].some(node => text(node) === value);
      const unreported = r.model.t.value("analytics.noValue");
      for (const [name, value] of Object.entries(values)) {
        expect(card(name).getAttribute("aria-busy"), name).toBe("true");
        expect(showsValue(name, value), name).toBe(false);
        expect(showsValue(name, unreported), name).toBe(false);
      }
      const reply = orig(held!);
      if (!reply?.ok) throw Error("Expected the final usage page");
      await act(async () => { r.t.ok(held!.id, reply.result); await settle(r.t, r.db); });
      for (const [name, value] of Object.entries(values)) {
        expect(card(name).getAttribute("aria-busy"), name).not.toBe("true");
        expect(showsValue(name, value), name).toBe(true);
      }
      const details = [...el.querySelectorAll("summary")].find(control => text(control) === "Details")!;
      expect(details).toBeDefined();
      expect(details.parentElement?.matches("[open]")).toBe(false);
      act(() => details.click());
      expect(text(details.parentElement!)).toContain("Pages read:");
      expect(text(details.parentElement!)).toContain("usage.get group_by=day");
    } finally { dispose(r); }
  });
  it("shows weighted floors but withholds ratios after a period walk with gaps", async () => {
    for (const section of ["threads", "overview"] as const) {
      const r = await fixtureModel({ route: "analytics", section, configure(db) {
        const orig = db.answer.bind(db);
        db.answer = c => c.command === "usage.get" ? { ok: true, result: {
          ...usagePage([group("lead", 1200)]), excluded_time_count: 1,
        } } : orig(c);
      } });
      try {
        const el = draw(r.model);
        if (section === "threads") act(() => choose(el, "Table")!.click());
        const values = el.querySelector(section === "threads" ? "tbody tr" : ".stats")!;
        expect(text(values)).toContain("At least 1.17k");
        expect(text(values)).toContain("Period scan incomplete");
      } finally { dispose(r); }
    }
  });
  it("shows only reported exclusions for a period-seeking owner", async () => {
    const r = await fixtureModel({ route: "analytics", section: "tokens", configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => {
        if (call.command !== "usage.get") return answer(call);
        const page: Record<string, unknown> = usagePage([group("2026-10-31", 1200)]);
        delete page.excluded_time_count;
        delete page.outside_period_count;
        delete page.unknown_time_compaction_records;
        return { ok: true, result: { ...page, malformed_compaction_records: 2 } };
      };
    } });
    try {
      const el = draw(r.model);
      const tr = translator(r.model.lang.peek());
      const details = [...el.querySelectorAll("summary")].find(control => text(control) === tr("analytics.details"))!;
      act(() => details.click());
      const content = text(details.parentElement!);
      expect(content).toContain(tr("analytics.excludedMalformed", { n: 2 }));
      expect(content).not.toContain(tr("analytics.excludedStarts", { n: 0 }));
      expect(content).not.toContain(tr("analytics.excludedSummaryStarts", { n: 0 }));
    } finally { dispose(r); }
  });
  it("replaces token charts only after a complete empty period", async () => {
    const { model, t, db } = await fixtureModel({ route: "analytics", section: "tokens", settle: false, configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "usage.get" ? { ok: true, result: usagePage([]) } : answer(call);
    } });
    const el = draw(model);
    const charts = () => [...el.querySelectorAll('[role="figure"][aria-label]')].map(figure => figure.getAttribute("aria-label"));
    const titles = [model.t.value("chart.daily"), model.t.value("chart.cache")];
    for (const title of titles) expect(charts().includes(title)).toBe(true);
    expect(text(el)).not.toContain(model.t.value("analytics.empty"));
    await act(async () => { await settle(t, db); });
    expect(text(el)).toContain(model.t.value("analytics.empty"));
    for (const title of titles) expect(charts().includes(title)).toBe(false);
  });
  it("shows a summary-only weighted floor when some summary counters are unknown", async () => {
    const g = usageItem("lead", { input: 100, cached: 0, output: 0, compactions: 2, summary: [71, 16, 8] });
    g.compaction.output_tokens.unknown_count = 1;
    const r = await fixtureModel({ route: "analytics", section: "overview", configure(db) {
      const orig = db.answer.bind(db);
      db.answer = c => c.command === "usage.get" ? { ok: true, result: usagePage([g]) } : orig(c);
    } });
    try {
      const stats = draw(r.model).querySelector(".stats")!;
      expect(text(stats)).toMatch(/Summary cost\s*At least 96/);
      expect(text(stats)).toMatch(/Effective tokens\s*At least 196/);
    } finally { dispose(r); }
  });
  it("ranks a heavy Thread by the same safe lower bound it displays, with independent row actions", async () => {
    const heavy = usageItem("heavy", { input: 18000, cached: null, output: 100, unknown: 1 });
    const r = await byThread([...Array.from({ length: 26 }, (_, i) => group(`thread-${i}`)), heavy]);
    try {
      const row = r.el.querySelector<HTMLTableRowElement>("tbody tr")!;
      const table = row.closest("table")!;
      const headers = [...table.querySelectorAll("thead th")].map(cell => cell.textContent ?? "");
      const effectiveIndex = headers.findIndex(label => label.includes("Effective tokens"));
      expect(effectiveIndex).toBeGreaterThanOrEqual(0);
      expect(row.cells[effectiveIndex]?.textContent).toBe("At least 500");
    } finally { dispose(r); }
  });
  it("labels effective usage and cache rate while By Thread is still aggregating", async () => {
    const r = await fixtureModel({ route: "analytics", section: "threads", settle: false, configure(db) {
      const orig = db.answer.bind(db);
      db.answer = c => {
        if (c.command !== "usage.get") return orig(c);
        if ((c.args as { cursor?: string }).cursor) throw Error("hold next page");
        return { ok: true, result: usagePage([group("lead")], "second") };
      };
    } });
    try {
      await expect(settle(r.t, r.db)).rejects.toThrow("hold next page");
      const el = draw(r.model);
      act(() => choose(el, "Table")!.click());
      const row = el.querySelector<HTMLTableRowElement>("tbody tr")!;
      const table = row.closest("table")!;
      const headers = [...table.querySelectorAll("thead th")].map(cell => cell.textContent ?? "");
      const effectiveIndex = headers.findIndex(label => label.includes("Effective tokens"));
      const cacheRateIndex = headers.findIndex(label => label.includes("Cache rate"));
      expect(effectiveIndex).toBeGreaterThanOrEqual(0);
      expect(cacheRateIndex).toBeGreaterThanOrEqual(0);
      expect(row.cells[effectiveIndex]?.textContent).toBe("Aggregating");
      expect(row.cells[cacheRateIndex]?.textContent).toBe("Aggregating");
    } finally { dispose(r); }
  });
  it("can reveal the 26th Thread using the already-read groups", async () => {
    const lastThread = "Last row";
    const r = await byThread([...Array.from({ length: 25 }, (_, i) => group(`thread-${i}`, 10000 - i)), group(lastThread, 200)]);
    try {
      const ranking = r.el.querySelector('section[aria-label="Usage by Thread"]')!;
      const showsThread = () => [...ranking.querySelectorAll("tbody td")].some(cell => cell.textContent?.trim() === lastThread);
      expect(showsThread()).toBe(false);
      const more = () => [...ranking.querySelectorAll("button")].find(button => buttonAccessibleName(button) === "Show 1 more");
      expect(more()).toBeDefined();
      act(() => more()!.click());
      expect(showsThread()).toBe(true);
      expect(more()).toBeUndefined();
    } finally { dispose(r); }
  });
  it("offers one current Retry and keeps the selected rolling cut", async () => {
    let now = ANALYTICS_NOW;
    let failed = false;
    const reads: { since?: string; until?: string }[] = [];
    const r = await fixtureModel({ route: "analytics", section: "overview", nowMs: () => now, configure(db) {
      analyticsPeriodFixture(db);
      const answer = db.answer.bind(db);
      db.answer = call => {
        const args = call.args as { group_by?: string; since?: string; until?: string };
        if (call.command === "usage.get" && args.group_by === "hour" && Date.parse(args.until!) - Date.parse(args.since!) === 86_400_000) {
          reads.push({ since: args.since, until: args.until });
          if (!failed) { failed = true; return { ok: false, code: "cursor_expired" }; }
        }
        return answer(call);
      };
    } });
    try {
      const el = draw(r.model);
      const t = r.model.t.value;
      await act(async () => { choose(el, t("analytics.hours24"))!.click(); await settle(r.t, r.db); });
      const buttons = [...el.querySelectorAll("button")];
      const retry = buttons.filter(b => text(b) === t("analytics.retry") || text(b) === t("common.refresh"));
      expect(retry.map(b => text(b))).toEqual([t("analytics.retry")]);
      now += 3_600_000;
      await act(async () => { retry[0]!.click(); await settle(r.t, r.db); });
      expect(reads).toHaveLength(2);
      expect(reads[1]).toEqual(reads[0]);
      expect(choose(el, t("analytics.retry"))).toBeUndefined();
    } finally { dispose(r); }
  });
  it("shows hourly or daily known usage and keeps the same Overview totals across periods", async () => {
    const r = await fixtureModel({ route: "analytics", section: "overview", nowMs: () => ANALYTICS_NOW, configure: analyticsPeriodFixture });
    try {
      const el = draw(r.model);
      const t = r.model.t.value;
      const click = async (name: string) => { await act(async () => { choose(el, name)!.click(); await settle(r.t, r.db); }); };
      const go = async (section: AnalyticsSection) => { await act(async () => { r.model.applyRoute({ view: "analytics", section }); await settle(r.t, r.db); }); };
      const tables = () => [...el.querySelectorAll("table")];
      const table = (name: string) => tables().find(table => table.caption?.textContent === name);
      const rows = (name: string) => [...(table(name)?.querySelectorAll<HTMLTableRowElement>("tbody tr") ?? [])];
      const value = (tableName: string, row: HTMLTableRowElement, metric: string) => {
        const labels = [...(table(tableName)?.querySelectorAll('th[scope="col"]') ?? [])];
        const column = labels.findIndex(label => text(label) === metric);
        expect(column).toBeGreaterThanOrEqual(0);
        return text(row.cells[column]!);
      };
      const bucket = (tableName: string, label: string) => rows(tableName).find(row => value(tableName, row, t("analytics.hour")).includes(label));
      const stat = (name: string) => [...el.querySelectorAll('[role="group"][aria-labelledby]')].find(group => el.querySelector(`#${group.getAttribute("aria-labelledby")}`)?.textContent === name);
      const totalNames = ["stat.effective", "stat.cacheRate", "stat.summary", "stat.compactions"] as const;
      for (const period of [t("analytics.hours24"), t("analytics.days", { n: 7 }), t("analytics.today")]) {
        const multiDay = period === t("analytics.days", { n: 7 });
        const prefix = multiDay ? "chart" : "chart.hour";
        const bucketCount = multiDay ? 7 : period === t("analytics.today") ? 21 : 25;
        await go("overview");
        await click(period);
        for (const name of totalNames) {
          expect(stat(t(name))).toBeDefined();
          expect(text(stat(t(name))!)).not.toContain(t("analytics.noValue"));
        }
        expect(text(stat(t("stat.cacheRate"))!)).toMatch(/\d+%/);
        expect(text(stat(t("stat.cacheRate"))!)).toContain(t("usage.excludedOne"));
        expect(rows(t(`${prefix}.effective`))).toHaveLength(bucketCount);
        await go("tokens");
        const tokenTable = t(`${prefix}.daily`);
        const tokenRows = rows(tokenTable);
        expect(tokenRows).toHaveLength(bucketCount);
        if (period === t("analytics.today")) expect(bucket(tokenTable, "2026-11-07T00:00:00")).toBeDefined();
        if (period === t("analytics.hours24")) {
          for (const label of ["2026-11-06T20:00:00", "2026-11-07T20:00:00"]) {
            const edge = bucket(tokenTable, label)!;
            expect(edge).toBeDefined();
            expect(value(tokenTable, edge, t("analytics.hour"))).toContain(t("analytics.partialHour"));
            expect(value(tokenTable, edge, t("series.output"))).not.toBe(t("analytics.noValue"));
          }
          expect(tokenRows.filter(row => value(tokenTable, row, t("analytics.hour")).includes(t("analytics.partialHour")))).toHaveLength(2);
        }
        const partialRow = tokenRows.find(row => text(row).includes(t("usage.excludedOne")));
        expect(partialRow).toBeDefined();
        expect(value(tokenTable, partialRow!, t("series.uncached"))).not.toBe(t("analytics.noValue"));
        await go("compaction");
        expect(rows(t(`${prefix}.events`))).toHaveLength(bucketCount);
        const summaryTable = t(`${prefix}.summary`);
        expect(rows(summaryTable).some(row => Number(value(summaryTable, row, t("series.output"))) > 0)).toBe(true);
        await go("threads");
        const ranking = t("ranking.excluding");
        const openThread = t("ranking.open", { title: "Review query path" });
        const row = rows(ranking).find(row => [...row.querySelectorAll("button")].some(button => button.getAttribute("aria-label") === openThread));
        expect(row).toBeDefined();
        expect(value(ranking, row!, t("ranking.tokens"))).not.toBe(t("analytics.noValue"));
        expect(text(row!)).toContain(t("usage.excludedOne"));
        expect(text(el)).not.toContain(t("ranking.unavailable"));
      }
    } finally { dispose(r); }
  });
  it("shows the shared rolling window through the Analytics navigation without refreshing on a hint", async () => {
    const start = Date.parse("2026-11-07T10:20:00Z");
    const hinted = "2026-11-07T11:20:00.000Z";
    let now = start;
    const r = await fixtureModel({ route: "analytics", section: "overview", nowMs: () => now, configure(db) {
      const answer = db.answer;
      db.answer = call => {
        if (call.command !== "usage.get") return answer(call);
        const { since, until, group_by } = call.args as { since: string; until: string; group_by: string };
        const rolling = Date.parse(until) - Date.parse(since) === 86_400_000;
        const count = until === hinted ? 13 : 7;
        const parts = { input: count === 13 ? 3000 : 2000, cached: 1000, output: 20 };
        if (group_by === "hour") return { ok: true, result: usagePage(rolling ? [usageItem("2026-11-07T18:00:00+09:00", { ...parts, count, compactions: 1, summary: [4000, 3000, 1] })] : []) };
        if (group_by === "thread") return { ok: true, result: usagePage([usageItem("lead", { ...parts, input: rolling ? 2000 : 800000 })]) };
        if (group_by !== "day") return answer(call);
        const items = [usageItem("2026-11-07", { ...parts, summary: [4000, rolling ? 3000 : 1000, 1] })];
        if (!rolling) items.push(usageItem("2026-11-05", { input: 1000000, cached: 750000, output: 20000 }));
        return { ok: true, result: usagePage(items) };
      };
    } });
    const previousUrl = location.href;
    history.replaceState(null, "", "#/analytics/overview");
    const applyHash = () => r.model.applyRoute(parseRoute(location.hash));
    addEventListener("hashchange", applyHash);
    try {
      const el = draw(r.model);
      const t = r.model.t.value;
      const click = async (label: string) => {
        await act(async () => { choose(el, label)!.click(); await settle(r.t, r.db); });
      };
      const go = async (section: AnalyticsSection) => {
        const link = [...el.querySelectorAll<HTMLAnchorElement>("a[href]")]
          .find(a => a.getAttribute("href") === `#/analytics/${section}` && text(a).trim() === t(`ana.section.${section}`));
        expect(link, section).toBeDefined();
        await act(async () => {
          const changed = new Promise<void>(resolve => addEventListener("hashchange", () => resolve(), { once: true }));
          link!.click();
          await changed;
          await settle(r.t, r.db);
        });
      };
      const tableNamed = (title: string) => {
        const table = [...el.querySelectorAll<HTMLTableElement>("table")].find(table => table.caption?.textContent === title);
        expect(table, title).toBeDefined();
        const disclosure = table!.closest("details");
        if (disclosure && !disclosure.open) disclosure.querySelector("summary")!.click();
        return table!;
      };
      const cells = (title: string, row: (label: string) => boolean) => {
        const found = [...tableNamed(title).querySelectorAll("tbody tr")].find(tr => row(tr.firstElementChild?.textContent ?? ""));
        return found && [...found.children].slice(1).map(cell => text(cell.querySelector('[aria-hidden="true"][title]') ?? cell));
      };
      const daily = (date: string) => cells(t("chart.daily"), label => label === date);
      const hourly = () => cells(t("analytics.hourlyRequests"), label => label.startsWith("2026-11-07 18:00"));
      const hours = t("analytics.hours24");
      const days = t("analytics.days", { n: 7 });
      await click(hours);
      expect(hourly()).toEqual(["7"]);
      await go("tokens");
      expect(cells(t("chart.hour.daily"), label => label.startsWith("2026-11-07T18:00"))).toContain("1k");
      await click(days);
      expect(daily("2026-11-05")).toContain("750k");
      await click(hours);
      expect(cells(t("chart.hour.daily"), label => label.startsWith("2026-11-07T18:00"))).toContain("1k");
      now += 3_600_000;
      await act(async () => { r.t.push({ t: "resync" }); await settle(r.t, r.db); });
      expect(cells(t("chart.hour.daily"), label => label.startsWith("2026-11-07T18:00"))).toContain("1k");
      await go("overview");
      expect(hourly()).toEqual(["13"]);
      await go("compaction");
      const summary = () => cells(t("chart.summary"), label => label === "2026-11-07");
      expect(cells(t("chart.hour.summary"), label => label.startsWith("2026-11-07T18:00"))).toContain("3k");
      now += 60_000;
      const readCount = r.t.calls("usage.get").length;
      await act(async () => { r.t.push({ t: "changed", list: true, thread_ids: ["lead"], config_changed: false }); await settle(r.t, r.db); });
      expect(r.t.calls("usage.get")).toHaveLength(readCount);
      expect(cells(t("chart.hour.summary"), label => label.startsWith("2026-11-07T18:00"))).toContain("3k");
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await settle(r.t, r.db); });
      expect(r.t.calls("usage.get").at(-1)?.args).toMatchObject({ since: new Date(now - 86_400_000).toISOString(), until: new Date(now).toISOString() });
      expect(text(el)).toContain("As of");
      expect(cells(t("chart.hour.summary"), label => label.startsWith("2026-11-07T18:00"))).toContain("3k");
      await click(days);
      expect(summary()).toContain("1k");
      await go("threads");
      await click(hours);
      expect(choose(el, hours)?.getAttribute("aria-pressed")).toBe("true");
      const threadTokens = () => {
        const table = tableNamed(t("ranking.excluding"));
        const column = [...table.querySelectorAll('th[scope="col"]')].findIndex(th => text(th) === t("ranking.tokens"));
        expect(column).toBeGreaterThanOrEqual(0);
        const row = [...table.querySelectorAll("tbody tr")].find(tr =>
          [...tr.querySelectorAll("button")].some(b => b.getAttribute("aria-label") === t("ranking.open", { title: "Improve history search" })));
        return row?.children[column]?.querySelector("[title]");
      };
      expect(threadTokens()?.textContent).toBe("1.02k");
      expect(threadTokens()?.getAttribute("title")).toBe("1,020");
      await click(days);
      expect(threadTokens()?.textContent).toBe("799k");
      expect(threadTokens()?.getAttribute("title")).toBe("799,020");
      for (const section of ["storage", "memory", "index"] as const) {
        await go(section);
        expect(choose(el, hours), section).toBeUndefined();
        expect(choose(el, days), section).toBeUndefined();
      }
    } finally {
      removeEventListener("hashchange", applyHash);
      history.replaceState(null, "", previousUrl);
      dispose(r);
    }
  });

});

describe("Analytics", () => {
  const open = async (section: AnalyticsSection) => {
    const made = await fixtureModel({ route: "analytics", section });
    const el = draw(made.model);
    return { ...made, el };
  };
  it("keeps Overview weights behind the native Adjust weights disclosure", async () => {
    const { model } = await fixtureModel({ route: "analytics", section: "overview" });
    const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
    const context: DesignContext = {
      model, designs: DESIGNS, prefs,
      updatePrefs(change) { prefs.value = { ...prefs.value, ...change(prefs.value) }; },
      submitToken: async () => true,
    };
    host = document.createElement("div"); document.body.append(host);
    act(() => render(<SectionLayoutContext.Provider value={{ ...context, t: context.model.t.value, narrow: false }}><AnalyticsScreen context={context} /></SectionLayoutContext.Provider>, host!));
    try {
      const disclosure = [...host.querySelectorAll<HTMLDetailsElement>(".subview-main details")]
        .find(node => node.querySelector("summary")?.textContent === model.t.value("weights.adjust"));
      expect(disclosure).toBeDefined();
      expect(disclosure?.open).toBe(false);
      expect(host.querySelector("figure.chart-figure")).not.toBeNull();
      act(() => disclosure!.querySelector("summary")!.click());
      expect(disclosure?.open).toBe(true);
      expectSectionAnatomy(disclosure!, 1);
      const cached = [...disclosure!.querySelectorAll<HTMLInputElement>("input")]
        .find(input => input.getAttribute("aria-label") === model.t.value("weights.n"));
      expect(cached).toBeDefined();
      act(() => { cached!.value = "0.75"; cached!.dispatchEvent(new Event("input", { bubbles: true })); });
      expect(prefs.value.weights.cached).toBe(0.75);
    } finally { model.dispose(); }
  });
  const tStats = translator("en");
  const count = (n: string) => tStats("stat.summaryRequests", { n });
  const minimum = (value: string) => tStats("usage.minimum", { value });
  const share = tStats("stat.summaryShare", { share: "50" });
  const summaryCost = (el: Element) => {
    const card = [...el.querySelectorAll('[role="group"][aria-labelledby]')]
      .find(group => text(document.getElementById(group.getAttribute("aria-labelledby")!)!) === tStats("stat.summary"));
    expect(card).toBeDefined();
    return text(card!);
  };
  it.each(["partial tokens", "incomplete scope", "empty"])("shows summary request counts independently of the share (%s)", async kind => {
    const group = usageItem("2026-11-07", { input: 100, cached: 0, output: 0, compactions: 3, summary: [100, 0, 0] });
    if (kind === "partial tokens") group.compaction.output_tokens.unknown_count = 1;
    const result = { ...usagePage(kind === "empty" ? [] : [group]), scope_complete: kind !== "incomplete scope" };
    const r = await fixtureModel({ route: "analytics", section: "overview", configure(db) {
      const answer = db.answer;
      db.answer = call => call.command === "usage.get" ? { ok: true, result } : answer(call);
    } });
    try {
      const shown = summaryCost(draw(r.model));
      expect(shown).toContain(count(kind === "empty" ? "0" : kind === "incomplete scope" ? minimum("3") : "3"));
      expect(shown).not.toMatch(/\d\s*%/);
    } finally { r.model.dispose(); r.data.stop(); }
  });
  it("shows a lower-bound request count only after a usage page arrives, even with another page held", async () => {
    const r = await fixtureModel({ route: "inbox" });
    try {
      const el = draw(r.model);
      await act(async () => { r.model.applyRoute({ view: "analytics", section: "overview" }); await flushPromises(); });
      expect(summaryCost(el)).not.toContain(count("0"));
      expect(summaryCost(el)).not.toContain(count(minimum("0")));

      const first = r.t.calls("usage.get")[0]!;
      const group = usageItem("2026-11-07", { input: 100, cached: 0, output: 0, compactions: 3, summary: [100, 0, 0] });
      await act(async () => { r.db.answered.add(first.id); r.t.ok(first.id, usagePage([group], "more")); await flushPromises(); });
      expect(summaryCost(el)).toContain(count(minimum("3")));
      expect(summaryCost(el)).not.toMatch(/\d\s*%/);
      const next = r.t.calls("usage.get").find(call => (call.args as { cursor?: string } | undefined)?.cursor === "more")!;
      await act(async () => { r.db.answered.add(next.id); r.t.ok(next.id, usagePage([])); await flushPromises(); });
      expect(summaryCost(el)).toContain(count("3"));
      expect(summaryCost(el)).toContain(share);
    } finally { r.model.dispose(); r.data.stop(); }
  });
  it("lists its sections with the shared navigation and shows one pane at a time", async () => {
    const { el } = await open("overview");
    expect([...el.querySelectorAll(".secnav-item")].map(text)).toEqual(["Overview", "Tokens", "Compaction", "By Thread", "Storage", "Memory", "Index"]);
    expect(el.querySelector('.secnav-item[aria-current="page"]')!.getAttribute("href")).toBe("#/analytics/overview");
    expect(el.querySelector(".secnav select")).toBeNull();
    expect(el.querySelectorAll("figure.chart-figure svg").length).toBe(1);
    expect(text(el)).not.toContain("Owner memory");
    expect(text(el)).toContain("aren't prices");
  });
  it("Tokens draws to its data, with sources, and shows no money", async () => {
    const { el } = await open("tokens");
    const body = text(el);
    expect(body).toContain("usage.get group_by=day");
    expect(body).not.toContain("By model isn't shown");
    expect(body).not.toMatch(/\$\s?\d|USD|¥/);
    // 2026-11-05 to 11-07, three parts each. Small parts stay visible.
    expect(el.querySelectorAll("figure.chart-figure")[0]!.querySelectorAll("path.chart-fill").length).toBe(9);
    expect(el.querySelector(".chart-svg")!.getAttribute("role")).toBe("img");
    expect(el.querySelector(".chart-svg")!.getAttribute("aria-label")).toContain("7 days");
  });
  it("announces the loading state in both typed Storage sections before their first reads return", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    try {
      model.applyRoute({ view: "analytics", section: "storage" });
      const el = draw(model);
      const sections = (["res.cat", "res.receipts"] as const).map(key => el.querySelector(`section[aria-label="${model.t.value(key)}"]`)!);
      for (const section of sections) expect(section.querySelector('[data-section-slot="status"][role="status"]')).toBeTruthy();
      const refresh = el.querySelector<HTMLButtonElement>("button[aria-label]");
      expect(refresh?.getAttribute("aria-label")).toBeTruthy();
      await act(async () => { await settle(t, db); });
      for (const section of sections) expect(section.getAttribute("data-section-state")).not.toBe("loading");
      expectSectionAnatomy(el.querySelector(".subview-main")!, 2);
    } finally { model.dispose(); }
  });
  it("renders Index read error details in a LogBlock", async () => {
    const message = JSON.stringify({ error: "synthetic index read failure" });
    const { model } = await fixtureModel({ route: "analytics", section: "index", configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "index.status" ? { ok: false, code: "invalid_argument", message } : answer(call);
    } });
    try {
      const el = draw(model);
      expect(text(el.querySelector(".subview-main pre.log")!)).toContain(message);
    } finally { model.dispose(); }
  });
  it("binds offline commands to the selected profile and links restricted scratch cleanup to the CLI reference", async () => {
    const { model } = await fixtureModel({ route: "analytics", section: "storage", configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "storage.status" ? { ok: true, result: {
        db_bytes: 4096, database_reusable_bytes: 2048, rotated_log_bytes: 64,
        scratch: Object.fromEntries(["rollbacks", "staging", "installer", "vacuum"].map(group => [group, { bytes: 32 }])),
      } } : answer(call);
    } });
    const el = draw(model);
    const t = model.t.value;
    let panel: HTMLDialogElement | undefined;
    const review = (label: Parameters<typeof t>[0]) => {
      if (panel) act(() => panel!.querySelector<HTMLButtonElement>("[data-sheet-head] button")!.click());
      const button = [...el.querySelectorAll("[data-storage-row] > button")].find(button => text(button.querySelector(".panel-list-title")!) === t(label)) as HTMLButtonElement;
      act(() => button.click());
      return panel = el.querySelector<HTMLDialogElement>("dialog[open]")!;
    };
    const fields = (panel: HTMLElement) => [...panel.querySelectorAll("code")].map(node => text(node));
    expect(fields(review("storage.sheet.rotated"))).toContain("shellboy --data-dir '/temp/owner-a' storage clear --logs");
    expect(fields(review("storage.cleanupGroup.rollbacks"))).toContain("shellboy --data-dir '/temp/owner-a' storage clear rollbacks");
    for (const section of ["storage.cleanupGroup.staging", "storage.cleanupGroup.installer", "storage.cleanupGroup.vacuum"] as const) {
      const panel = review(section);
      expect(panel.querySelector("a")?.getAttribute("href")).toContain("/docs/guides/cli-reference.md#storage-");
      expect(fields(panel).some(line => line.includes("storage clear"))).toBe(false);
    }
    const shrink = review("res.reusable");
    expect(fields(shrink)).toEqual(expect.arrayContaining([
      "shellboy --data-dir '/temp/owner-a' storage vacuum --dry-run", "shellboy --data-dir '/temp/owner-a' storage vacuum",
    ]));
    expect(text(shrink)).toContain("quick_check");
    expect(text(shrink)).toContain("db_file_bytes_after");
  });
  it("Index says recreating costs money", async () => {
    const { el, t, db } = await open("index");
    await act(async () => {
      await settle(t, db);
    });
    expect(text(el)).toContain("Recreating an index costs money");
    expect(text(el)).toContain("mock-embed");
  });
  it("Memory shows bridge process facts", async () => {
    const { el, t, db } = await open("memory");
    await act(async () => {
      await settle(t, db);
    });
    const main = el.querySelector(".subview-main")!;
    expectSectionAnatomy(main, 2);
    const bridge = [...main.querySelectorAll("[data-row-family=property]")].find(row => row.querySelector("dt")?.textContent === "Studio resident memory");
    expect(bridge?.querySelector("dd")?.textContent).toBe("40 MiB");
  });
  it.each(["ranking", "usage table"] as const)("Show compaction from the %s opens the selected Thread", async view => {
    const { el, t, db, model } = await open("threads");
    await act(async () => { await settle(t, db); });
    expect(text(el)).toContain("Improve history search");
    const entry = [...el.querySelectorAll("button")].find(button => view === "ranking"
      ? button.getAttribute("aria-label") === "Open breakdown for Improve history search"
      : text(button) === "Table")!;
    act(() => entry.click());
    const show = [...el.querySelectorAll<HTMLAnchorElement>("a[href]")].find(link => text(link) === "Show compaction")!;
    expect(show.getAttribute("href")).toBe("#/analytics/compaction/lead");
    await act(async () => { model.applyRoute(parseRoute(show.getAttribute("href")!)); await settle(t, db); });
    expect(model.route.value).toEqual({ view: "analytics", section: "compaction", threadId: "lead" });
    expect(model.insights.compaction.value.threadId).toBe("lead");
    expect(text(el)).toContain("Compaction effect");
  });
  it("drops the previous backend's Compaction row before a same-path, same-instance reply", async () => {
    const f = await fixtureModel({ dataDir: "/data", ownerMark: "a".repeat(64), ownerResponds: call => call.command !== "compact.list" });
    const page = draw(f.model);
    const read = () => f.t.request("compact.list", call => (call.args as { thread_id?: string }).thread_id === "lead");
    const present = (input: number) => !!page.querySelector(`.subview-main [role="img"][aria-label="${f.model.t.peek()("compact.aria", { from: 60000, to: input })}"]`);
    const show = async (input: number, call: { id: number }) => {
      const appeared = domPublication(page, () => present(input));
      try {
        act(() => f.t.ok(call.id, { ...fixtureCompaction, items: [{ ...fixtureCompaction.items[0], post_compaction_input_tokens: input }] }));
        await appeared.promise;
      } finally { appeared.dispose(); }
    };
    try {
      const first = read();
      act(() => f.model.applyRoute({ view: "analytics", section: "compaction", threadId: "lead" }));
      await show(3300, await first);
      const second = read();
      act(() => {
        f.t.drop(); f.t.open();
        f.t.push({ t: "hello", bridge_version: "test", enrolled_owner: null, data_dir: "/data", owner_mark: "b".repeat(64),
          owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", capabilities: ["history.window", "events.named_request_fence"] } } });
      });
      expect(present(3300)).toBe(false);
      await show(7300, await second);
      expect(present(3300)).toBe(false);
    } finally { f.model.dispose(); }
  });
  it("reports no compaction events only after the selected Thread's read settles", async () => {
    const r = await fixtureModel({ route: "analytics", section: "compaction", configure(db) {
      const answer = db.answer;
      db.answer = call => call.command === "compact.list" ? { ok: true, result: { ...fixtureCompaction, items: [] } } : answer(call);
    } });
    try {
      const el = draw(r.model);
      const empty = r.model.t.value("panel.emptyList");
      const hasEmpty = () => [...el.querySelectorAll(".subview-main [data-section-slot=empty]")].some(node => node.textContent === empty);
      act(() => r.model.applyRoute({ view: "analytics", section: "compaction", threadId: "lead" }));
      expect(hasEmpty()).toBe(false);
      await act(async () => { await settle(r.t, r.db); });
      expect(hasEmpty()).toBe(true);
      act(() => r.t.drop());
      expect(hasEmpty()).toBe(false);
    } finally { r.model.dispose(); r.data.stop(); }
  });
  it("loading keeps partial values with a Stop; a failure keeps them too", async () => {
    const { model, t, db } = await fixtureModel();
    const plain = db.answer;
    let n = 0;
    db.answer = (c) => (c.command === "usage.get" && n++ === 1 ? { ok: false, code: "cursor_expired" } : plain(c));
    const el = draw(model);
    await act(async () => {
      model.applyRoute({ view: "analytics", section: "tokens" });
      await Promise.resolve();
    });
    expect(text(el)).toContain("Reading saved usage");
    await act(async () => {
      await settle(t, db);
    });
    expect(text(el)).toContain("What was read can no longer be used. Read it again.");
    expect(el.querySelectorAll("figure.chart-figure path.chart-fill").length).toBeGreaterThan(0);
  });
  it("says Not read until something has been read", async () => {
    const { model, t } = await fixtureModel({ route: "inbox" });
    t.drop();
    const el = draw(model);
    await act(async () => {
      model.applyRoute({ view: "analytics" });
    });
    expect(text(el.querySelector(".stat-root .stat-value")!)).toBe("Not read");
  });
  it("speaks Japanese", async () => {
    const { model } = await fixtureModel({ route: "analytics" });
    const el = draw(model, { lang: "ja" });
    act(() => { model.lang.value = "ja"; });
    expect(text(el)).toContain("実効トークン");
    expect(text(el)).toContain("価格ではありません");
  });
});

describe("Branches", () => {
  const visibleOnly = (seen: (el: Element) => boolean) => vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ isIntersecting: seen(target), target } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    unobserve() {}
    disconnect() {}
  });
  const open = async (capabilities?: string[]) => {
    const made = await fixtureModel({ route: "branches", capabilities });
    const el = draw(made.model);
    await act(async () => {
      await settle(made.t, made.db);
    });
    return { ...made, el };
  };
  it("reads excerpts only for rows on screen, with bounded single-node windows", async () => {
    visibleOnly((el) => (el as HTMLElement).dataset.key?.startsWith("fork-a|") ?? false);
    const made = await open();
    await act(async () => { await settle(made.t, made.db); });
    // Lane rows read 160-character excerpts; the comparison's own reads (256) are separate and bounded by it.
    const reads = made.t.calls("history.window").map((call) => call.args as Record<string, unknown>).filter((a) => a.excerpt_chars === 160);
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads.map((a) => a.thread_id))).toEqual(new Set(["fork-a"]));
    for (const a of reads) expect(Number(a.before) + Number(a.after) + 1).toBeLessThanOrEqual(2);
  });
  it("does not issue history-window reads or invent excerpts without the capability", async () => {
    visibleOnly(() => true);
    const { el, t } = await open([]);
    expect(t.calls("history.window")).toHaveLength(0);
    expect(el.querySelector(".lanes-pending")).toBeNull();
    expect(text(el.querySelector('[data-key="lead|split|n100"]')!)).toContain("Request step 21");
  });
  it("draws one lane per Thread with real counts, splits where the read reports them, and a detached lane apart", async () => {
    const { el } = await open();
    const keys = [...el.querySelectorAll<HTMLElement>(".branch-lanes > li")].map((li) => li.dataset.key);
    expect(keys).toEqual(["lead|start", "lead|run|1", "lead|split|n100", "lead|run|101", "lead|split|n150", "lead|run|151", "lead|tip", "fork-a|start", "fork-a|run|102", "fork-a|tip", "rewound|start", "rewound|run|152", "rewound|tip", "plain-child|start", "plain-child|run|1", "plain-child|tip"]);
    expect(text(el.querySelector('[data-key="lead|run|1"]')!)).toContain("99 more messages (#2–#100)");
    expect(text(el.querySelector('[data-key="lead|split|n100"]')!)).toContain("splits off here");
    expect(el.querySelectorAll(".branch-line")).toHaveLength(4);
    expect(text(el)).toContain("Started apart from Improve history search");
    expect(el.querySelector('[data-key="plain-child|start"] .lanes-above')).toBeNull();
    expect(el.querySelector('[data-key="fork-a|start"] .lanes-above')).not.toBeNull();
    expect(text(el)).not.toContain("thread.branches");
    expect(text(el)).not.toContain("Source:");
  });
  it("does not show developer-only missing data notes", async () => {
    const { el } = await open();
    expect(text(el)).not.toContain("Comparing two tips");
    expect([...el.querySelectorAll("button")].some((b) => /side by side/i.test(text(b)))).toBe(false);
  });
  const seedBranchPoint = (db: Awaited<ReturnType<typeof open>>["db"]) => {
    const answer = db.answer.bind(db);
    // The surviving split is still on the selected path after either action.
    db.answer = call => {
      const args = call.args as { node_id?: string; expect_node_id?: string };
      const node = args.node_id === "n100" ? { node_id: "n100", kind: "user", excerpt: "step 21", selection: { ordinal: 100 } }
        : args.expect_node_id === "n225" ? { node_id: "n225", kind: "user", selection: { ordinal: 225 } } : undefined;
      return call.command === "history.window" && node
        ? { ok: true, result: { thread_id: "lead", revision: 1, total: 226, items: [node] } }
        : answer(call);
    };
  };
  it("a rewind shows its preview first, what isn't undone and the undo path, then asks", async () => {
    const { el, model, t, db } = await open();
    seedBranchPoint(db);
    await act(async () => {
      model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    });
    const button = (name: string) => [...el.querySelectorAll<HTMLButtonElement>(".lanes-actions button")].find((b) => text(b).startsWith(name));
    expect(el.querySelector(".branch-lanes > li[data-selected]")?.getAttribute("data-key")).toBe("lead|split|n100");
    expect(button("Rewind Improve history search to here")).toBeDefined();
    await act(async () => {
      button("Rewind Improve history search to here")!.click();
      await settle(t, db);
    });
    const panel = text(el.querySelector(".lanes-actions")!);
    expect(panel).toContain("125 messages (25 turns) leave Improve history search");
    expect(panel).toContain("cargo test");
    expect(panel).toContain("shell effects aren't undone");
    expect(panel).toContain("A new branch keeps them");
    expect(t.calls("thread.rewind")).toHaveLength(1);
    await act(async () => {
      button("Rewind Improve history search")!.click();
      await settle(t, db);
    });
    expect(t.calls("thread.rewind")).toHaveLength(2);
    expect(el.querySelector(".lanes-actions a.nav-link")!.getAttribute("href")).toBe("#/conversation/kept");
  });
  it("New branch from here reports the new Thread with a link", async () => {
    const { el, model, t, db } = await open();
    seedBranchPoint(db);
    await act(async () => {
      model.applyRoute({ view: "branches", threadId: "lead", nodeId: "n100" });
    });
    await act(async () => {
      [...el.querySelectorAll<HTMLButtonElement>(".lanes-actions button")].find((b) => text(b) === "New branch from here")!.click();
      await settle(t, db);
    });
    expect(text(el.querySelector(".lanes-actions")!)).toContain("Made the new branch Forked.");
  });
  it("paints collapsed Work and rowless-tail divergences on their preceding messages", async () => {
    const callbacks: ResizeObserverCallback[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(callback: ResizeObserverCallback) { callbacks.push(callback); } observe() {} unobserve() {} disconnect() {} });
    const clock = animationClock();
    const { model, t, data, db } = await fixtureModel({ route: "conversation", threadId: "lead", configure: db => {
      const saved = db.history.lead!.slice(4, 6) as import("../../../data/src/protocol").HistoryItem[];
      const message = (node_id: string, body: string): import("../../../data/src/protocol").HistoryItem => ({
        node_id, kind: "assistant_response", excerpt: body, execution_count: 0,
        items: [{ item_identity: node_id, kind: "text", text: body, text_complete: true }],
        provenance: { created_at: "2026-11-07T10:19:00.000000+00:00", sender: { kind: "assistant" } },
      });
      db.history.lead = [message("n100", "Before the tools"), ...saved.map((row, index) => ({ ...row, node_id: `n${101 + index}`,
        executions: row.executions?.map(execution => ({ ...execution, exit_code: 0 })),
      })), message("n103", "After the tools"), { node_id: "n104", kind: "model_context", items: [] }];
    } });
    try {
      respondAsOwner(t, db, call => call.command !== "thread.branches");
      const nextPage = () => t.request("thread.branches", call => {
        const args = call.args as { thread_id?: string; revision?: number; range?: unknown };
        if (!args.range) throw new Error("Conversation may only request page marks");
        return args.thread_id === "lead" && args.revision === 1;
      });
      const page = nextPage();
      const el = draw(model, {}, undefined, clock.scheduler);
      const scrollport = el.querySelector<HTMLElement>(".scroll")!;
      Object.defineProperty(scrollport, "clientHeight", { value: 600 });
      const work = el.querySelector<HTMLDetailsElement>("[data-work-group]")!;
      expect(work.open).toBe(false);
      const slots = [...scrollport.querySelectorAll<HTMLElement>("[data-viewport-key]")];
      const message = (id: string) => scrollport.querySelector(`[data-node="${id}"]`);
      expect(message("n100")?.textContent).toContain("Before the tools");
      expect(message("n103")?.textContent).toContain("After the tools");
      const mark = (row: string, anchor: string) => message(row)?.querySelector(`a[href="#/branches/lead/${anchor}"]`);
      const published = domPublication(el, () => !!mark("n100", "n102") && !!mark("n103", "n104"));
      const range = { first_ordinal: 0, last_ordinal: 4 };
      const reply = (id: number, before: boolean) => t.okRaw(id, { thread_id: "lead", revision: 1, status: "current", marks: [
        ...(before ? [{ ordinal: 0, node_id: "n100", role: "child", alternatives_count: 1 },
          { ordinal: 2, node_id: "n102", role: "fork", alternatives_count: 2 }] : []),
        { ordinal: 3, node_id: "n103", role: "child", alternatives_count: 1 },
        { ordinal: 4, node_id: "n104", role: "child", alternatives_count: 1 },
      ] });
      try {
        await act(async () => {
          for (const [index, target] of slots.entries()) vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * 36, 600, 36));
          for (const callback of callbacks) callback(slots.map(target => ({ target, contentRect: target.getBoundingClientRect(), borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] })), {} as ResizeObserver);
          clock.deliver();
          const request = await page;
          expect(request.args).toEqual({ thread_id: "lead", revision: 1, range });
          reply(request.id, true);
        });
        await published.promise;
      } finally { published.dispose(); }
      expect(mark("n100", "n102")?.textContent?.trim()).toBe(model.t.value("branches.mark", { n: 3 }));
      expect(mark("n103", "n104")?.textContent?.trim()).toBe(model.t.value("branches.mark", { n: 2 }));
      expect(work.querySelector('a[href^="#/branches/"]')).toBeNull();
      // #690 names the surviving child even when its selection revision is unchanged.
      let answerRefresh!: () => void;
      const refreshed = new Promise<void>(resolve => { answerRefresh = resolve; });
      const answerOwner = t.onOwnerCall;
      t.onOwnerCall = call => {
        if (call.command !== "thread.branches") { answerOwner?.(call); return; }
        expect(call.args).toEqual({ thread_id: "lead", revision: 1, range });
        queueMicrotask(() => {
          if (t.cancels().includes(call.id)) return;
          reply(call.id, false);
          answerRefresh();
        });
      };
      const removed = domPublication(el, () => mark("n100", "n102") == null && !!mark("n103", "n104"));
      try {
        await act(async () => { t.push({ t: "changed", thread_ids: ["deleted-parent", "lead"], config_changed: false, list: true }); });
        await act(async () => clock.deliver());
        await refreshed;
        await removed.promise;
        expect(mark("n100", "n102")).toBeNull();
        expect(mark("n103", "n104")?.textContent?.trim()).toBe(model.t.value("branches.mark", { n: 2 }));
        expect(message("n100")?.textContent).toContain("Before the tools");
      } finally { removed.dispose(); }
    } finally { model.dispose(); data.stop(); }
  });
  it("speaks Japanese", async () => {
    const { el, model } = await open();
    act(() => { model.lang.value = "ja"; });
    expect(text(el)).toContain("どこで分かれた？");
  });
});

describe("Settings controls previously colocated with Threads", () => {
  it("keeps the owner data folder in Application information, not the footer", async () => {
    const { model, data } = await fixtureModel({ route: "settings", section: "studio" });
    try {
      const el = draw(model);
      expect(el.querySelector(".status")?.textContent).not.toContain("/temp/owner-a");
      expect(el.querySelector('[data-setting-id="studio.info"]')?.textContent).toContain("Core data folder");
      expect(el.querySelector('[data-setting-id="studio.info"]')?.textContent).toContain("/temp/owner-a");
    } finally { model.dispose(); data.stop(); }
  });

  it("uses the current Welcome for Core version facts and Hello for bundled Services in Settings", async () => {
    const { model, data, t } = await fixtureModel({ route: "settings", section: "studio" });
    try {
      const el = draw(model);
      const servicesVersion = "services-build-fixture";
      const fact = (id: string) => el.querySelector(`[data-setting-id="studio.fact.${id}"] dd`)?.textContent;
      await act(async () => t.push({ t: "hello", enrolled_owner: null, desktop: true, bridge_version: "0.9.1", bundled_services_version: servicesVersion,
        owner: { state: "connected", info: { instance_id: "i1", capabilities: [], protocol_version: 85, owner_version: "0.23.0 test-build" } } }));
      expect(fact("ownerVersion")).toBe("0.23.0 test-build");
      expect(fact("coreProtocol")).toBe("85");
      expect(fact("servicesVersion")).toBe(servicesVersion);
      await act(async () => t.push({ t: "owner", event: "restarted", owner: { state: "connected",
        info: { capabilities: [], instance_id: "replacement", protocol_version: 85 } } }));
      expect(fact("ownerVersion")).not.toContain("0.23.0");
      expect(fact("coreProtocol")).toBe("85");
      expect(fact("servicesVersion")).toBe(servicesVersion);
    } finally { model.dispose(); data.stop(); }
  });

  it("renders a typed Core handshake refusal in place without inferring a bundled owner", async () => {
    const { model, t, data } = await fixtureModel({ route: "inbox" });
    try {
      const el = draw(model);
      const footer = () => el.querySelector("footer.status")!.textContent ?? "";
      const refused = (message: string) => t.push({ t: "owner", event: "unreachable", owner: {
        state: "protocol_refused", refusal: { message, client_protocol_version: 85, owner_protocol_version: 88, owner_version: null, hint: "Core guidance" },
      } });
      await act(async () => refused("Use the Core release matching your client."));
      const clientLabel = model.t.value("conn.clientProtocol");
      const coreLabel = model.t.value("conn.ownerProtocol");
      expect(footer()).toContain(`${clientLabel}: 85`);
      expect(footer()).toContain(`${coreLabel}: 88`);
      expect(footer()).toContain(model.t.value("desktop.failure.protocol_mismatch"));
      expect(footer()).not.toContain("Use the Core release matching your client.");
      expect(footer()).not.toContain("Core guidance");
      await act(async () => t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }));
      expect(footer()).not.toContain("Core guidance");
    } finally { model.dispose(); data.stop(); }
  });


  it("routes the footer to release notes only while the launcher publishes a typed protocol failure", async () => {
    const { model, t, data } = await fixtureModel({ route: "inbox", settle: false });
    try {
      const el = draw(model);
      const destination = () => el.querySelector("footer.status a")?.getAttribute("href");
      const footer = () => el.querySelector("footer.status")?.textContent;
      const setup = "#/setup";
      const releaseNotes = "https://github.com/tya5/shellboy-studio/releases";
      const launcher = { phase: "failed", instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null } as const;
      act(() => t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", owner: { state: "unreachable" } }));
      expect(destination()).toBe(setup);

      act(() => t.push({ t: "launcher_diagnostic", message: "Fixture launcher diagnostic" }));
      expect(destination()).toBe(setup);
      expect(footer()).not.toContain(model.t.value("conn.mismatch"));

      act(() => t.push({ t: "launcher_state", state: { ...launcher, failure: { kind: "protocol_mismatch", message: {
        message: "Exact launcher refusal", client_protocol_version: 85, owner_protocol_version: 88, owner_version: null, hint: null,
      } } } }));
      expect(destination()).toBe(releaseNotes);
      expect(footer()).toContain(model.t.value("desktop.failure.protocol_mismatch"));
      expect(footer()).not.toContain("Exact launcher refusal");

      act(() => t.push({ t: "launcher_state", state: { ...launcher, failure: { kind: "owner_failure", message: "Core exited before ready" } } }));
      expect(destination()).toBe(setup);
      expect(footer()).not.toContain(model.t.value("conn.mismatch"));
      expect(footer()).not.toContain("Exact launcher refusal");
    } finally { model.dispose(); data.stop(); }
  });

  it("keeps the existing Start eligibility after a Core version refusal", async () => {
    const { model, t, data } = await fixtureModel({ route: "settings", section: "core" });
    try {
      const el = draw(model);
      await act(async () => {
        t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", core_management: true,
          owner: { state: "protocol_refused", refusal: { message: "Core refused the protocol.", client_protocol_version: 85, owner_protocol_version: 88, owner_version: null, hint: null } } });
        t.push({ t: "launcher_state", state: { phase: "external", instance_id: null, ready_at_ms: null,
          automatic_restart_available: true, restarted_after: null, failure: null } });
      });
      const start = [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === model.t.value("core.start"));
      expect(start).toBeDefined();
      const beforeClick = t.sent.length;
      act(() => start!.click());
      expect(t.sent.slice(beforeClick)).toContainEqual(expect.objectContaining({ t: "launcher", action: "start" }));
    } finally { model.dispose(); data.stop(); }
  });



  it("Settings saves a preset effort immediately as one config field", async () => {
    const made = await fixtureModel({ route: "settings", section: "general", capabilities: ["config.edit"] });
    const before = made.db.answer;
    const values = { default_model: "model-a", default_connection: "proxy", connections: { proxy: { default_effort: "" } } };
    const side = { present: true, content_hash: "effort-hash", valid: true, error: null, values, redacted_fields: [] };
    let file = side;
    made.db.answer = (call) => {
      if (call.command === "config.get") return { ok: true, result: { loaded: side, file, differs: file !== side, restart: { all_fields_require_restart: false } } };
      if (call.command === "config.set") {
        file = { ...side, content_hash: "effort-saved", values: { ...values, connections: { proxy: { default_effort: "high" } } } };
        return { ok: true, result: { written: true, content_hash: file.content_hash, restart_required: true, changes: [{ field: "connections.proxy.default_effort", previous: "", value: "high", restart_required: true, applied_to_running_owner: false }] } };
      }
      return before(call);
    };
    const el = draw(made.model);
    act(() => made.t.push({ t: "changed", thread_ids: [], list: false, config_changed: true }));
    await act(async () => { await settle(made.t, made.db); });
    const effort = el.querySelector('[data-setting-id="default-effort"]')!;
    const other = [...effort.querySelectorAll("button")].find((button) => text(button) === "Other")!;
    expect(effort.querySelector("input")).toBeNull();
    act(() => other.click());
    expect(effort.querySelector('input[aria-label="Other"]')).toBeTruthy();
    expect(made.t.calls("config.set")).toHaveLength(0);
    const high = [...effort.querySelectorAll("button")].find((button) => text(button) === "high")!;
    act(() => high.click());
    await act(async () => { await settle(made.t, made.db); });
    expect(high.getAttribute("aria-pressed")).toBe("false");
    // Until the write is confirmed the chips are running and the row draws no wait line (Studio issue 629).
    expect([...effort.querySelectorAll("button")].map((button) => button.getAttribute("aria-busy"))).not.toContain(null);
    expect(effort.querySelector('[role="status"]')).toBeNull();
    await act(async () => { void made.model.config.configChanged(); await settle(made.t, made.db); });
    expect(made.t.calls("config.set")).toHaveLength(1);
    expect(made.t.calls("config.set")[0]!.args).toEqual({ expected_hash: "effort-hash", changes: [{ field: "connections.proxy.default_effort", value: "high" }] });
    expect(high.getAttribute("aria-pressed")).toBe("true");
    expect(effort.querySelector("input")).toBeNull();
    expect(made.model.config.read.value.value?.file.contentHash).toBe("effort-saved");
    expect(text(el)).toContain("Applies after Core restarts");
  });

  it("retires the guide installation controls and exposes Docs separately", async () => {
    const { model, t } = await fixtureModel({ route: "settings", section: "instructions" });
    const el = draw(model);
    expect(el.querySelector('a[href="#/settings/docs"]')).not.toBeNull();
    expect(el.querySelector('[data-setting-id="guide.manual"]')).toBeNull();
    expect(el.querySelector('[data-setting-id="guide.registration"]')).toBeNull();
    expect(el.querySelector('button[aria-label="Copy Core serve command"]')).toBeNull();
    expect(t.calls("config.set")).toHaveLength(0);
  });

  it("mounts Content to index as a named multi-choice fieldset", async () => {
    const values = { indexing: { auto_kinds: ["user", "summary"] } };
    const file = { valid: true, content_hash: "index-kinds", present: true, values };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "index", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      db.answer = call => call.command === "config.get" ? { ok: true, result: { loaded: file, file } } : answer(call);
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    expect(visibleText(el).match(/Content to index/g)).toHaveLength(1);
    expect([...el.querySelectorAll('fieldset, [role="group"]')].some(group => groupAccessibleName(group) === "Content to index")).toBe(true);
  });

  it("Settings groups sections and filters navigation by names and descriptions", async () => {
    const made = await fixtureModel({ route: "settings", section: "general" });
    const el = draw(made.model);
    await act(async () => { await settle(made.t, made.db); });
    expect(text(el)).toContain("Getting started");
    expect(el.querySelector('.secnav-group[aria-label="Agent"] h2 svg')).toBeNull();
    expect(text(el.querySelector('a[href="#/settings/instructions"]')!)).toBe("Instructions");
    const search = el.querySelector<HTMLInputElement>('.secnav-search input')!;
    expect(search.placeholder).toBe("Search settings");
    act(() => { search.value = "Instructions"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(el.querySelector('.secnav-item[href="#/settings/instructions"]')).not.toBeNull();
    expect(el.querySelector('.secnav-item[href="#/settings/general"]')).toBeNull();
  });

  it("opens and focuses an Advanced connection field from keyboard search", async () => {
    const values = { connections: { "beta.prod": { request_timeout_ms: 20 }, alpha: { request_timeout_ms: 10 } } };
    const file = { values, content_hash: "timeouts", valid: true, present: true };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", operationEpoch: "settings-epoch", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      db.answer = call => call.command === "config.get" ? { ok: true, result: { loaded: file, file } } : answer(call);
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    openConnection(el, "alpha");
    const tr = model.t.value;
    const search = el.querySelector<HTMLInputElement>(`input[aria-label="${tr("set.search")}"]`)!;
    act(() => { search.focus(); search.value = tr("config.conn.request_timeout_ms"); search.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => { search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    const field = el.querySelector<HTMLInputElement>(`input[aria-label="${tr("config.conn.request_timeout_ms")}"]`);
    expect(field?.value).toBe("20");
    expect(field?.closest("details")?.open).toBe(true);
    expect(document.activeElement).toBe(field);
  });

  // A refused write keeps the typed text: a draft ends only when the person ends it (decision 8084754240 point 4, #676).
  it("Settings keeps refused text and restores custom effort even when Core returns the same values", async () => {
    const values = { default_connection: "proxy", connections: { proxy: { base_url: "https://example.invalid", default_effort: "custom-original" } } };
    const file = { values, content_hash: "unchanged", valid: true, present: true };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", operationEpoch: "settings-epoch", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      db.answer = (call) => call.command === "config.get" ? { ok: true, result: { loaded: file, file } } : call.command === "config.set" ? { ok: false, code: "invalid_argument", message: "Refused by Core" } : answer(call);
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    openConnection(el, "proxy");
    const commit = async (input: HTMLInputElement, value: string) => {
      act(() => { input.focus(); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await act(async () => { await settle(t, db); });
    };
    const url = () => el.querySelector<HTMLInputElement>('[data-setting-id="connections.proxy.base_url"] input')!;
    await commit(url(), "https://refused.invalid");
    expect(url().value).toBe("https://refused.invalid");
    expect(text(el)).toContain("Change the setting didn't go through.");
    act(() => model.applyRoute({ view: "settings", section: "general" }));
    await act(async () => { await settle(t, db); });
    const effort = () => el.querySelector<HTMLInputElement>('[data-setting-id="default-effort"] input')!;
    await commit(effort(), "custom-refused");
    expect(effort().value).toBe("custom-original");
    expect(text(el)).toContain("Change the setting didn't go through.");
    expect(t.calls("config.set")).toHaveLength(2);
  });

  // No answer Studio has proves an age, so the words name what is unavailable, not a version (decision 8084754240 point 5).
  it("Settings says reading config isn't available without its operation, and draws no control", async () => {
    const made = await fixtureModel({ route: "settings", section: "storage" });
    const el = draw(made.model);
    await act(async () => {
      await settle(made.t, made.db);
    });
    expect(text(el)).toContain("Reading and changing config.toml through Core isn't available.");
    expect(text(el)).not.toContain("v0.10.0");
    expect(el.querySelector(".subview-main section[data-section-state=unavailable] [data-section-slot=status]")?.textContent).toBe(made.model.t.value("common.notReadable"));
    expect(text(el)).not.toContain("Logical warning");
    expect(el.querySelector(".subview-main input")).toBeNull();
  });

  it("saves a typed Core storage limit with the current file hash", async () => {
    const { model, t, db } = await fixtureModel({ route: "settings", section: "storage", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer.bind(db);
      let file = { present: true, valid: true, content_hash: "before", values: { limits: { data_warning_bytes: 1024 } } };
      db.answer = call => {
        if (call.command === "config.get") return { ok: true, result: { file, loaded: file } };
        if (call.command === "config.set") {
          file = { ...file, content_hash: "saved", values: { limits: { data_warning_bytes: 2048 } } };
          return { ok: true, result: { written: true, content_hash: file.content_hash, restart_required: false, changes: [] } };
        }
        return answer(call);
      };
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const section = [...el.querySelectorAll<HTMLElement>("[data-section]")].find(node => node.getAttribute("aria-label") === model.t.value("set.store.file"))!;
    expectSectionAnatomy(section.parentElement!, 1);
    const input = [...section.querySelectorAll<HTMLInputElement>("input")].find(node => node.getAttribute("aria-label") === model.t.value("set.store.warnBytes"))!;
    expect([input.value, input.inputMode, input.getAttribute("enterkeyhint")]).toEqual(["1 KiB", "text", "done"]);
    await act(async () => {
      input.value = "2048";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await settle(t, db);
    });
    expect(t.calls("config.set").map(call => call.args)).toEqual([{ expected_hash: "before", changes: [{ field: "limits.data_warning_bytes", value: 2048 }] }]);
    // The typed text stays while the save is unconfirmed, and its draft ends when the reread shows it saved (#676).
    expect([input.value, model.config.draft(["limits", "data_warning_bytes"])?.text]).toEqual(["2048", "2048"]);
    await act(async () => { t.push({ t: "changed", thread_ids: [], list: false, config_changed: true }); await settle(t, db); });
    expect([input.value, model.config.draft(["limits", "data_warning_bytes"])]).toEqual(["2 KiB", undefined]);
  });

  it("refuses a wrong size under its field, sends nothing, and ends the refusal with its text (Studio issue 669)", async () => {
    let limits: Record<string, unknown> = { data_warning_bytes: 1024 ** 3, data_max_bytes: 2 ** 60 };
    let hash = "before";
    const { model, t, db } = await fixtureModel({ route: "settings", section: "storage", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => {
        const file = { present: true, valid: true, content_hash: hash, values: { limits, retention: { tool_raw_days: 7 } } };
        return call.command === "config.get" ? { ok: true, result: { file, loaded: file } } : answer(call);
      };
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const row = (id: string) => el.querySelector<HTMLElement>(`[data-setting-id="${id}"]`)!;
    const input = row("limits.data_warning_bytes").querySelector("input")!;
    const type = async (value: string, enter: boolean) => act(async () => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (enter) input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await settle(t, db);
    });
    const message = () => row("limits.data_warning_bytes").querySelector("[role=alert], [role=status]")?.textContent ?? "";
    const refused = () => [input.value, input.getAttribute("aria-invalid"), document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent];
    for (const [text, words] of [["512 MB", "Enter a size like 512 MiB."], ["0.1 KiB", "This size is not a whole number of bytes."], ["9000000 GiB", "This size is too large."]] as const) {
      await type(text, true);
      expect(refused()).toEqual([text, "true", words]);
      await type(`${text} `, false);
      expect([input.getAttribute("aria-invalid"), message()]).toEqual([null, ""]);
    }
    // The saved size in another spelling is no change: the field goes back to its one spelling.
    await type("1024 MiB", true);
    expect([input.value, message(), model.config.draft(["limits", "data_warning_bytes"])]).toEqual(["1 GiB", "", undefined]);
    // A change elsewhere is named in the same exact spelling as the field.
    await type("1.5 GiB", false);
    limits = { ...limits, data_warning_bytes: 1024 ** 3 + 1 }; hash = "elsewhere";
    await act(async () => { t.push({ t: "changed", thread_ids: [], list: false, config_changed: true }); await settle(t, db); });
    await type("1.5 GiB", true);
    expect([input.value, message()]).toEqual(["1.5 GiB", "Changed elsewhere to 1073741825 B."]);
    expect(t.calls("config.set")).toHaveLength(0);
    // A size Studio cannot hold exactly is neither shown as another number nor offered for editing.
    expect(text(row("limits.data_max_bytes"))).toBe(`Logical maximum${model.t.value("common.notReadable")}`);
    expect(row("limits.data_max_bytes").querySelector("input")).toBeNull();
    const days = row("retention.tool_raw_days").querySelector("input")!;
    expect([text(row("retention.tool_raw_days")), days.value, days.inputMode]).toEqual(["Raw output days", "7", "numeric"]);
  });

  it("Settings saves a connection/model choice atomically, rereads, and undoes both fields", async () => {
    const made = await fixtureModel({ route: "settings", section: "general", capabilities: ["config.edit"] });
    const before = made.db.answer;
    const values = { default_connection: "proxy", default_model: "old-model", connections: { proxy: {}, second: {} } };
    let side = { present: true, content_hash: "h1", valid: true, error: null, values, redacted_fields: [] };
    made.db.answer = (c) => {
      if (c.command === "config.get") return { ok: true, result: { loaded: side, file: side, differs: false } };
      if (c.command === "model.list") return { ok: true, result: { api: "responses", connection: (c.args as { connection: string }).connection, models: [(c.args as { connection: string }).connection === "second" ? "new-model" : "old-model"] } };
      if (c.command === "config.set") {
        side = side.content_hash === "h1" ? { ...side, content_hash: "h2", values: { ...values, default_connection: "second", default_model: "new-model" } } : { ...side, content_hash: "h3", values };
        return { ok: true, result: { written: true, content_hash: side.content_hash, restart_required: false, changes: [] } };
      }
      return before(c);
    };
    const el = draw(made.model);
    act(() => made.t.push({ t: "changed", thread_ids: [], list: false, config_changed: true }));
    await act(async () => { await settle(made.t, made.db); });
    const button = (name: string) => [...el.querySelectorAll<HTMLButtonElement>(".subview-main button")].find((b) => text(b) === name)!;
    act(() => button("proxy / old-model").click());
    await act(async () => { await settle(made.t, made.db); });
    act(() => [...document.querySelectorAll<HTMLButtonElement>(".model-picker button")].find((b) => b.getAttribute("aria-label") === "second / new-model")!.click());
    await act(async () => { await settle(made.t, made.db); });
    expect(made.t.calls("config.set").map((c) => c.args)).toEqual([{ expected_hash: "h1", changes: [{ field: "default_connection", value: "second" }, { field: "default_model", value: "new-model" }] }]);
    await act(async () => { void made.model.config.configChanged(); await settle(made.t, made.db); });
    expect(button("second / new-model")).toBeDefined();
    act(() => button("Undo").click());
    await act(async () => { await settle(made.t, made.db); });
    expect(made.t.calls("config.set").at(-1)!.args).toEqual({ expected_hash: "h2", changes: [{ field: "default_connection", value: "proxy" }, { field: "default_model", value: "old-model" }] });
    await act(async () => { void made.model.config.configChanged(); await settle(made.t, made.db); });
    expect(button("proxy / old-model")).toBeDefined();
  });

});

describe("Apps", () => {
  const open = async (appName?: string) => {
    const made = await fixtureModel({ route: "apps" });
    const el = draw(made.model);
    await act(async () => {
      await settle(made.t, made.db);
    });
    if (appName) {
      await act(async () => {
        made.model.applyRoute({ view: "conversation", appName, appQuery: "" });
        await settle(made.t, made.db);
      });
    }
    return { ...made, el };
  };
  const frame = (el: Element) => el.querySelector<HTMLIFrameElement>("iframe")!;
  /** An entry of the App's tab menu, as a person opens it: the list of open tabs, then the App's row menu. */
  const tabMenu = async (el: Element, label: string) => {
    const doc = el.ownerDocument;
    const shown = async (test: () => unknown) => { const seen = domPublication(doc.body, () => !!test()); try { await seen.promise; } finally { seen.dispose(); } };
    const rowMenu = () => doc.querySelector<HTMLButtonElement>(".document-tab-list-row button[aria-haspopup=menu]");
    const item = () => [...doc.querySelectorAll<HTMLElement>("[role=menuitem]")].find(entry => text(entry) === label);
    act(() => el.querySelector<HTMLButtonElement>(".document-tab-list")!.click());
    await shown(rowMenu);
    act(() => rowMenu()!.click());
    await shown(item);
    return item()!;
  };
  it("opens a parameter form from the card route and launches the exact submitted values", async () => {
    const { model, t, db } = await fixtureModel({ route: "apps" });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const card = [...el.querySelectorAll<HTMLAnchorElement>("a")].find(link => link.textContent === "Board")!;
    const readSpec = model.ops.appsLaunchSpec.bind(model.ops);
    let specResult: ReturnType<typeof readSpec> | undefined;
    vi.spyOn(model.ops, "appsLaunchSpec").mockImplementation((name, options) => specResult = readSpec(name, options));
    const spec = t.request("apps.launch.spec", call => (call.args as { name?: string } | undefined)?.name === "board");
    act(() => card.click());
    const receipt = await spec;
    const form = () => el.querySelector<HTMLFormElement>('form[aria-label="Board"]');
    await act(async () => {
      t.ok(receipt.id, { name: "board", title: "Board", params: [{ name: "note", label: "Note", kind: "text", required: true }] });
      await specResult;
    });
    expect(form()).not.toBeNull();
    expect(el.querySelector('iframe[title="Board"]')).toBeNull();
    const input = [...form()!.querySelectorAll("input")].find(input => input.labels && [...input.labels].some(label => label.textContent === "Note (required)"))!;
    act(() => { input.value = "Release notes"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const submit = model.apps.submitLaunch.bind(model.apps);
    let opening: ReturnType<typeof submit>;
    vi.spyOn(model.apps, "submitLaunch").mockImplementation(() => opening = submit());
    const opened = t.request("apps.open", call => (call.args as { name?: string } | undefined)?.name === "board" && (call.args as { params?: Record<string, string> } | undefined)?.params?.note === "Release notes");
    act(() => { form()!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    const launch = await opened;
    await act(async () => {
      t.ok(launch.id, { name: "board", title: "Board", url: "/a/launch/index.html", session: "launch", params: { note: "Release notes" }, labels: ["Release notes"] });
      await opening;
    });
    expect(el.querySelector('iframe[title="Board"]')).toBeTruthy();
    expect(model.apps.tabs.value.find(tab => tab.name === "board")?.params).toEqual({ note: "Release notes" });
    expect(model.route.value).toEqual({ view: "conversation", appName: "board", appQuery: "note=Release%20notes" });
  });
  it("keeps a rejected bookmark's draft in the launch sheet", async () => {
    const { model, t, db } = await fixtureModel({ route: "apps" });
    const target = draw(model);
    await act(async () => { await settle(t, db); });
    const open = t.request("apps.open", call => (call.args as { name?: string } | undefined)?.name === "board" && (call.args as { params?: Record<string, string> } | undefined)?.params?.view === "retired");
    const spec = t.request("apps.launch.spec", call => (call.args as { name?: string } | undefined)?.name === "board");
    const read = model.ops.appsLaunchSpec.bind(model.ops);
    let specResult: ReturnType<typeof read> | undefined;
    vi.spyOn(model.ops, "appsLaunchSpec").mockImplementation((name, options) => specResult = read(name, options));
    act(() => model.applyRoute({ view: "conversation", appName: "board", appQuery: "view=retired" }));
    const opened = await open;
    await act(async () => { t.ownerError(opened.id, "invalid_params", "That choice is no longer offered", { parameter: "view" }); await spec; });
    const receipt = await spec;
    await act(async () => {
      t.ok(receipt.id, { name: "board", title: "Board", params: [{ name: "view", label: "View", kind: "choice", required: true, choices: [{ value: "checks", label: "Checks" }] }] });
      await specResult;
    });
    const dialog = target.querySelector('dialog[open]');
    const choice = dialog?.querySelector("select");
    expect(choice?.value).toBe("retired");
    expect(choice?.getAttribute("aria-invalid")).toBe("true");
    expect(dialog?.textContent).toContain("Couldn't open the app.");
    expect(model.apps.tabs.value).toHaveLength(0);
    model.dispose();
  });
  it("lists apps, each opening by its artifact", async () => {
    const { el } = await open();
    const cards = [...el.querySelectorAll(".card")];
    expect(cards.map((c) => text(c.querySelector("h2")!))).toEqual(["Board", "Second"]);
    expect(cards[0]!.querySelector("a")!.getAttribute("href")).toBe("#/apps/board");
    expect(cards[1]!.querySelector("a")!.getAttribute("href")).toBe("#/apps/second");
  });
  it("All apps reaches an older Thread's app via Show more after viewing a different Thread", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead" });
    const plain = db.answer;
    db.answer = (c) => {
      if (c.command !== "apps.list") return plain(c);
      const { thread, cursor } = c.args as { thread?: string; cursor?: string };
      if (thread !== undefined) return { ok: true, result: { apps: [] } };
      const first = cursor === undefined;
      return { ok: true, result: first ? { apps: [{ name: "a1", title: "First", thread: "lead" }], next_cursor: "p2" } : { apps: [{ name: "a2", title: "Usage monitor", thread: "oldest" }] } };
    };
    const el = draw(model);
    await act(async () => {
      model.applyRoute({ view: "apps" });
      await settle(t, db);
    });
    const more = () => [...el.querySelectorAll("button")].find((b) => buttonAccessibleName(b) === model.t.value("apps.more"));
    expect([...el.querySelectorAll(".card h2")].map(text)).toEqual(["First"]);
    await act(async () => {
      more()!.click();
      await settle(t, db);
    });
    expect([...el.querySelectorAll(".card h2")].map(text)).toEqual(["First", "Usage monitor"]);
    expect(more()).toBeUndefined();
  });
  it("shows global app links even when an owner title is missing", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    db.answer = call => call.command === "apps.list" ? { ok: true, result: { apps: [
      { name: "one", title: "First board", thread: "outside-live", thread_title: "Live owner" },
      { name: "two", title: "Second board", thread: "missing-owner" },
    ], next_cursor: "later" } } : plain(call);
    const el = draw(model);
    await act(async () => { model.applyRoute({ view: "apps" }); await settle(t, db); });
    for (const name of ["one", "two"]) {
      const link = el.querySelector<HTMLAnchorElement>(`.app-card h2 a[href="#/apps/${name}"]`);
      expect(link?.textContent).toBe(name === "one" ? "First board" : "Second board");
    }
    expect(text(el)).toContain("Live owner");
    expect(text(el)).toContain("Second board");
    expect(text(el)).not.toContain("missing-");
    expect([...el.querySelectorAll("button")].find(button => buttonAccessibleName(button) === model.t.value("apps.more"))?.disabled).toBe(false);
  });
  it("reconciles archived displayed apps by page count and keeps the next page unloaded", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    let archived = false;
    let refuseReplacement = false;
    const a = { name: "a", title: "Board A", thread: "outside-a", thread_title: "Owner A" };
    const b = { name: "b", title: "Board B", thread: "outside-b", thread_title: "Owner B" };
    const c = { name: "c", title: "Board C", thread: "outside-c", thread_title: "Owner C" };
    const d = { name: "d", title: "Board D", thread: "outside-d", thread_title: "Owner D" };
    db.answer = (call) => {
      if (call.command !== "apps.list") return plain(call);
      if (refuseReplacement) return { ok: false, code: "owner_failed", message: "Catalogue unavailable" };
      const cursor = (call.args as { cursor?: string }).cursor;
      if (!archived) {
        return { ok: true, result: cursor === "p2" ? { apps: [a], next_cursor: "p3" } : cursor === "p3" ? { apps: [c] } : { apps: [b], next_cursor: "p2" } };
      }
      return { ok: true, result: cursor === "p2" ? { apps: [c], next_cursor: "p3" } : cursor === "p3" ? { apps: [d] } : { apps: [a], next_cursor: "p2" } };
    };
    const el = draw(model);
    await act(async () => { model.applyRoute({ view: "apps" }); await settle(t, db); });
    const links = () => [...el.querySelectorAll<HTMLAnchorElement>('a[href^="#/apps/"]')].map(a => a.getAttribute("href"));
    const showsMore = () => [...el.querySelectorAll("button")].find(button => buttonAccessibleName(button) === model.t.value("apps.more"));
    expect(links()).toEqual(["#/apps/b"]);
    expect(text(el)).toContain("Owner B");
    await act(async () => { showsMore()!.click(); await settle(t, db); });
    expect(links()).toEqual(["#/apps/b", "#/apps/a"]);
    expect(text(el)).toContain("Owner A");
    archived = true;
    refuseReplacement = true;
    const hint = () => t.push({ t: "changed", thread_ids: ["outside-b"], list: true, config_changed: false });
    await act(async () => { hint(); await settle(t, db); });
    expect(links()).toEqual(["#/apps/b", "#/apps/a"]);
    expect(text(el)).toContain("Could not refresh");
    expect(showsMore()?.disabled).toBe(false);
    refuseReplacement = false;
    await act(async () => { hint(); await settle(t, db); });
    expect(links()).toEqual(["#/apps/a", "#/apps/c"]);
    expect(text(el)).toContain("Owner A");
    expect(text(el)).toContain("Owner C");
    expect(text(el)).not.toContain("Owner B");
    expect(text(el)).not.toContain("Owner D");
    expect(showsMore()?.disabled).toBe(false);
  });
  it("does not say there are no apps while a first page without apps has a next page", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    db.answer = (c) => {
      if (c.command !== "apps.list") return plain(c);
      const first = (c.args as { cursor?: string }).cursor === undefined;
      return { ok: true, result: first ? { apps: [], next_cursor: "p2" } : { apps: [{ name: "a2", title: "Later", thread: "lead" }] } };
    };
    const el = draw(model);
    await act(async () => {
      model.applyRoute({ view: "apps" });
      await settle(t, db);
    });
    expect(text(el)).not.toContain("No apps yet");
    const more = () => [...el.querySelectorAll("button")].find((b) => buttonAccessibleName(b) === model.t.value("apps.more"));
    await act(async () => {
      more()!.click();
      await settle(t, db);
    });
    expect([...el.querySelectorAll(".card h2")].map(text)).toEqual(["Later"]);
  });
  it("distinguishes the first app read from a settled empty catalogue", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    db.answer = c => c.command === "apps.list" ? { ok: true, result: { apps: [] } } : plain(c);
    const el = draw(model);
    const loading = () => [...el.querySelectorAll('[role="status"]')].some(node => node.getAttribute("aria-label") === model.t.value("common.loading"));
    act(() => model.applyRoute({ view: "apps" }));
    expect(loading()).toBe(true);
    expect(text(el)).not.toContain(model.t.value("apps.empty"));
    await act(async () => { await settle(t, db); });
    expect(loading()).toBe(false);
    expect(text(el)).toContain(model.t.value("apps.empty"));
  });
  it("keeps the selected app session during navigation and replaces it on Reload", async () => {
    const { el, model, t, db } = await open("board");
    respondAsOwner(t, db, () => true);
    const original = frame(el);
    const session = original.getAttribute("src");
    expect(session).toBe("/a/s1/index.html");
    expect(original.getAttribute("sandbox")).toContain("allow-scripts");
    expect(original.getAttribute("sandbox")).not.toContain("allow-same-origin");
    act(() => model.applyRoute({ view: "settings" }));
    await act(async () => { model.applyRoute({ view: "conversation", appName: "board", appQuery: "" }); });
    expect(frame(el)).toBe(original);
    expect(frame(el).getAttribute("src")).toBe(session);

    const isBoardOpen = (call: ReturnType<typeof t.calls>[number]) => (call.args as { name?: string }).name === "board";
    const opened = t.request("apps.open", call => isBoardOpen(call));
    const reloadApp = vi.spyOn(model.apps, "reload");
    const reload = await tabMenu(el, model.t.value("apps.reloadTab"));
    act(() => reload.click());
    const held = await opened;
    expect(frame(el).getAttribute("src")).toBe(session);
    const fresh = "/a/board-reloaded/index.html";
    await act(async () => { t.ok(held.id, { name: "board", title: "Board", url: fresh, session: "board-reloaded", thread: "lead", params: {}, labels: [] }); await reloadApp.mock.results[0]!.value; });
    expect(frame(el)?.getAttribute("src")).toBe(fresh);
  });
  it("keeps the accepted catalogue extent when Show more repeats its cursor", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    db.answer = c => {
      if (c.command !== "apps.list") return plain(c);
      if ((c.args as { cursor?: string }).cursor === "next") return { ok: true, result: {
        apps: [{ name: "extra", title: "Extra", thread: "lead" }], next_cursor: "next",
      } };
      return { ok: true, result: { apps: [{ name: "board", title: "Board", thread: "lead" }], next_cursor: "next" } };
    };
    const el = draw(model);
    const titles = () => [...el.querySelectorAll(".card h2")].map(text);
    await act(async () => { model.applyRoute({ view: "apps", threadId: "lead" }); await settle(t, db); });
    await act(async () => {
      [...el.querySelectorAll("button")].find(b => buttonAccessibleName(b) === model.t.value("apps.more"))!.click();
      await settle(t, db);
    });
    expect(titles()).toEqual(["Board"]);
  });
  it("closing an App's tab removes its page and leaves the ordinary Conversation", async () => {
    const { el, model } = await open("board");
    await act(async () => {
      el.querySelector<HTMLButtonElement>('button[aria-label="Close Board"]')!.click();
    });
    expect(el.querySelector("iframe")).toBeNull();
    expect(model.route.value).toEqual({ view: "conversation" });
  });
  it("shows an app's errors as text, with a button that sends them to the bound Thread", async () => {
    const { el, model, t, db } = await open("board");
    await act(async () => {
      model.apps.report("board", { kind: "script", message: "<b>boom</b>", where: "app.js:3" }, "");
    });
    const copy = model.t.value;
    // The tab's name carries the count; the tab menu holds the last error and Send.
    expect(el.querySelector(`[role="tab"][aria-label="Board, ${copy("apps.errors", { n: 1 })}"]`)).toBeTruthy();
    const send = await tabMenu(el, "Send to the bound Thread");
    expect(text(send.closest("[role=menu]")!)).toContain("<b>boom</b>");
    expect(send.closest("[role=menu]")!.querySelector("b")).toBeNull();
    const originalAnswer=db.answer.bind(db);
    db.answer=call=>call.command==="message.send"?{ok:true,result:{message_id:"app-report",thread_id:(call.args as {thread_id:string}).thread_id}}:originalAnswer(call);
    await act(async () => {
      send.click();
      await settle(t, db);
    });
    const call = t.calls("message.send").at(-1)!;
    expect((call.args as { thread_id: string; text: string }).thread_id).toBe("lead");
    expect((call.args as { text: string }).text).toContain("boom");
    expect(text(el)).toContain("Sent to the bound Thread");
  });
  it("a deleted bound Thread leaves the app open, and says so", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    db.answer = (c) => (c.command === "thread.get" && (c.args as { thread_id: string }).thread_id === "lead" ? { ok: false, code: "thread_not_found" } : plain(c));
    const el = draw(model);
    await act(async () => {
      model.applyRoute({ view: "conversation", appName: "board", appQuery: "" });
      await settle(t, db);
    });
    expect(frame(el)).toBeTruthy();
    const tab = model.apps.tabs.value[0]!;
    await act(async () => {
      model.apps.report("board", { kind: "script", message: "x", where: undefined }, "");
    });
    const menu = (await tabMenu(el, model.t.value("apps.boundMissing", { title: tab.threadTitle ?? tab.thread! }))).closest("[role=menu]")!;
    expect(text(menu)).toContain("no longer exists");
    // A Thread that no longer exists takes no report.
    expect(text(menu)).not.toContain("Send to the bound Thread");
  });
});

describe("Phone tabs", () => {
  it("More holds Analytics and Settings, marks itself current, and closes on a choice", async () => {
    const { model } = await fixtureModel({ route: "analytics" });
    const el = draw(model);
    const button = el.querySelector<HTMLButtonElement>(".more-tab button")!;
    expect(button.getAttribute("aria-current")).toBe("page");
    act(() => button.click());
    const links = [...el.querySelectorAll<HTMLAnchorElement>(".more-panel a")];
    expect(links.map(text)).toEqual(["Apps", "Branches", "Analytics", "Settings"]);
    act(() => links[3]!.click());
    expect(el.querySelector(".more-panel")).toBeNull();
    act(() => button.click());
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    expect(el.querySelector(".more-panel")).toBeNull();
  });
  it.each([["en", "Inbox"], ["ja", "受信箱"]] as const)("uses the Inbox label in the %s nav and page title", (lang, inbox) => {
    const model = new AppModel({ data: new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => ({ start() {}, stop() {}, send: () => false }) }), scheduler: idleScheduler, lang });
    model.applyRoute({ view: "inbox" });
    const el = draw(model, { lang });
    const action = [...el.querySelectorAll(".tabbar a")].find(link => link.getAttribute("aria-label") === inbox);
    expect(action?.getAttribute("href")).toBe("#/inbox");
    expect([...el.querySelectorAll("h1")].map(text)).toContain(inbox);
  });
});

describe("Settings", () => {
  it("shows first-read feedback on owner settings, not browser appearance", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer.bind(db);
      const file = { present: true, valid: true, content_hash: "empty", values: {} };
      db.answer = call => call.command === "config.get" ? { ok: true, result: { file, loaded: file } } : answer(call);
    } });
    const el = draw(model);
    const loading = () => [...el.querySelectorAll('[role="status"]')].some(node => text(node) === model.t.value("common.loading"));
    for (const section of ["connections", "general", "storage", "index"] as const) {
      act(() => model.applyRoute({ view: "settings", section }));
      expect(loading()).toBe(true);
      expect(text(el)).not.toContain(model.t.value("config.cardUnavailable"));
    }
    act(() => model.applyRoute({ view: "settings", section: "general" }));
    expect(text(el)).toContain(model.t.value("set.models.defaults"));
    act(() => model.applyRoute({ view: "settings", section: "storage" }));
    expect([...el.querySelectorAll("a")].some(link => text(link) === model.t.value("set.store.open"))).toBe(true);
    act(() => model.applyRoute({ view: "settings", section: "appearance" }));
    expect(loading()).toBe(false);
    act(() => model.applyRoute({ view: "settings", section: "connections" }));
    await act(async () => { await settle(t, db); });
    expect(loading()).toBe(false);
  });
  const open = async (section: "connections" | "general" | "index" | "storage" | "studio" | "instructions" | "appearance") => {
    const { model, t, db } = await fixtureModel({ route: "settings" });
    const el = draw(model);
    await act(async () => {
      model.applyRoute({ view: "settings", section });
      await settle(t, db);
    });
    return { el, model, t, db };
  };
  it("lists the sections as links, and says it is read-only with no restart promise", async () => {
    const { el } = await open("connections");
    expect(el.querySelector('.secnav-item[aria-current="page"]')!.getAttribute("href")).toBe("#/settings/connections");
    expect(text(el)).toContain("Read-only");
    expect(text(el)).not.toContain("Changes take effect after owner restart");
    expect(el.querySelector(".subview-main input")).toBeNull();
  });
  it.each([1440, 390])("restores the originating Connections row and scrollport at %i px", async width => {
    const name = "alpha";
    const connections = Object.fromEntries([...Array.from({ length: 24 }, (_, i) => `Connection ${i + 1}`), "alpha.prod", name].map(key => [key, { api: "responses" }]));
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      const file = { values: { connections }, valid: true, present: true, content_hash: "list" };
      db.answer = call => call.command === "config.get" ? { ok: true, result: { loaded: file, file } } : answer(call);
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const pane = el.querySelector<HTMLElement>(".subview-main")!;
    const scroller = width === 390 ? pane : pane.closest<HTMLElement>(".subview")!;
    const computeStyle = window.getComputedStyle.bind(window);
    const style = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => element === pane
      ? { overflowY: width === 390 ? "auto" : "visible" } as CSSStyleDeclaration
      : computeStyle(element, pseudo));
    try {
      scroller.scrollTop = 1520;
      openConnection(el, name);
      expect(scroller.scrollTop).toBe(0);
      backToConnections(el, model.t.value);
      expect(scroller.scrollTop).toBe(1520);
      expect(document.activeElement).toBe(connectionRowButton(el, name));
    } finally { style.mockRestore(); }
  });
  it("opens sharing from Connections and returns focus to its page action", async () => {
    const made = await fixtureModel({ route: "settings", section: "connections", operationEpoch: "settings-epoch", capabilities: ["config.edit"] });
    const { model } = made;
    const el = draw(model);
    await act(async () => { await settle(made.t, made.db); });
    const t = model.t.value;
    const share = [...el.querySelectorAll("button")].find(b => text(b) === t("share.title"))!;
    act(() => share.click());
    const dialog = el.querySelector("dialog[open]");
    expect(dialog).not.toBeNull();
    expect(text(dialog!)).toContain(t("sheet.share.effect"));
    act(() => [...dialog!.querySelectorAll("button")].find(b => b.getAttribute("aria-label") === t("common.close"))!.click());
    expect(el.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement).toBe(share);
  });
  it.each(["with a snapshot", "without one"])("shows a refused read on the Connections list with Retry, %s", async kind => {
    let refuse = kind === "without one";
    const file = { present: true, valid: true, content_hash: "kept", values: { connections: { proxy: { api: "responses" } } } };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", operationEpoch: "settings-epoch", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command !== "config.get" ? answer(call) : refuse ? { ok: false, code: "io_failed", message: "unreadable" } : { ok: true, result: { file, loaded: file } };
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    if (!refuse) {
      refuse = true;
      await act(async () => { t.push({ t: "changed", thread_ids: [], list: false, config_changed: true }); await settle(t, db); });
    }
    const tr = model.t.value;
    const section = () => el.querySelector('.subview-main section[data-section-state]');
    const add = () => el.querySelector<HTMLButtonElement>('button[data-setting-id="connections.add"]')!;
    expect(section()?.getAttribute("data-section-state")).toBe(kind === "without one" ? "failed" : "stale");
    expect(text(section()!).includes("proxy")).toBe(kind !== "without one");
    expect([add().getAttribute("aria-disabled"), add().getAttribute("aria-busy")]).toEqual(["true", null]);
    refuse = false;
    await act(async () => { [...section()!.querySelectorAll("button")].find(b => text(b) === tr("action.retry"))!.click(); await settle(t, db); });
    expect(section()?.getAttribute("data-section-state")).toBe("ready");
    expect(text(section()!)).toContain("proxy");
    expect(add().getAttribute("aria-disabled")).toBeNull();
  });
  it("holds what acts at once without words while Core is away, and an open Share sheet makes no claim about Core", async () => {
    const file = { present: true, valid: true, content_hash: "kept", values: { default_connection: "proxy", default_model: "chat", connections: { proxy: { api: "responses" } } } };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", operationEpoch: "settings-epoch", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer.bind(db);
      db.answer = call => call.command === "config.get" ? { ok: true, result: { file, loaded: file } } : answer(call);
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    act(() => el.querySelector<HTMLButtonElement>('button[data-setting-id="connections.share"]')!.click());
    const sheet = () => el.querySelector("dialog[open]")!;
    await act(async () => { t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }); await settle(t, db); });
    expect(text(sheet())).toContain(model.t.value("sheet.share.effect"));
    expect(text(sheet())).not.toContain("isn't available");
    act(() => model.applyRoute({ view: "settings", section: "general" }));
    const controls = [...el.querySelectorAll<HTMLButtonElement>('[data-setting-id="default_model"] button, [data-setting-id="default-effort"] button, [data-setting-id="ui.language"] button')];
    expect(controls.length).toBeGreaterThan(3);
    expect(controls.map(node => [node.getAttribute("aria-disabled"), node.getAttribute("aria-busy")])).toEqual(controls.map(() => ["true", null]));
  });
  it.each(["responses", "chat_completions", "anthropic_messages"])("edits an optional maximum output token count in %s", async (api) => {
    let maxTokens: number | undefined;
    let hash = "before";
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", operationEpoch: "settings-epoch", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      db.answer = (call) => {
        if (call.command === "config.get") {
          const file = { present: true, valid: true, content_hash: hash, values: { connections: { proxy: { api, ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }) } } } };
          const loaded = { ...file, values: { connections: { proxy: { api, max_tokens: 32768 } } } };
          return { ok: true, result: { file, loaded } };
        }
        if (call.command === "config.set") {
          const { changes } = call.args as { changes: { value?: number }[] };
          maxTokens = changes[0]!.value;
          hash = maxTokens === undefined ? "cleared" : "saved";
          return { ok: true, result: { written: true, content_hash: hash } };
        }
        return answer(call);
      };
    } });
    const el = draw(model);
    openConnection(el, "proxy");
    const input = () => el.querySelector<HTMLInputElement>('input[aria-label="Maximum output tokens"]')!;
    const mark = () => t.push({ t: "changed", thread_ids: [], list: false, config_changed: true });
    const reads = t.calls("config.get").length;
    expect(input().value).toBe("");
    expect(t.calls("config.set")).toHaveLength(0);
    const description = el.querySelector(`[id="${input().getAttribute("aria-describedby")}"]`);
    expect(description?.textContent).toContain("Claude and similar models may be cut short");
    expect(description?.textContent).toContain("Anthropic Messages is recommended for Claude");
    act(() => { input().focus(); input().value = "4096"; input().dispatchEvent(new Event("input", { bubbles: true })); input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await act(async () => { await settle(t, db); });
    expect(t.calls("config.set").map((call) => call.args)).toEqual([{ expected_hash: "before", changes: [{ field: "connections.proxy.max_tokens", value: 4096 }] }]);
    await act(async () => { mark(); await settle(t, db); });
    expect(t.calls("config.get")).toHaveLength(reads + 1);
    backToConnections(el, model.t.value);
    openConnection(el, "proxy");
    expect(input().value).toBe("4096");
    expect(t.calls("config.get")).toHaveLength(reads + 1);
    act(() => { input().focus(); input().value = ""; input().dispatchEvent(new Event("input", { bubbles: true })); input().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
    await act(async () => { await settle(t, db); });
    expect(t.calls("config.set").at(-1)!.args).toEqual({ expected_hash: "saved", changes: [{ field: "connections.proxy.max_tokens" }] });
    await act(async () => { mark(); await settle(t, db); });
    expect(input().value).toBe("");
    expect(t.calls("config.get")).toHaveLength(reads + 2);
  });
  it("shows indexing cost and links storage use to Analytics", async () => {
    expect(text((await open("index")).el)).toContain("may incur charges");
    const { el } = await open("storage");
    expect(el.querySelector('a[href="#/analytics/storage"]')).toBeTruthy();
  });
  it("shows the Studio access guidance without developer source labels", async () => {
    const { el } = await open("studio");
    expect(text(el)).toContain("HTTPS reverse proxy or VPN");
    expect(text(el)).toContain("shellboy-studio guide user");
    expect(text(el)).not.toContain("tailscale serve");
    expect(text(el)).toContain("--allow-host");
    expect(text(el)).not.toContain("Source:");
  });
  it("opens Connections from an old Settings Compaction link without listing the retired page", () => {
    const route = parseRoute("#/settings/compaction");
    expect(route).toEqual({ view: "settings", section: "connections" });
    const model = new AppModel({ data: new ShellboyData({ ownerContext: { endpoint: "test" }, retainedBudget: new RetainedBudget(), connect: () => ({ start() {}, stop() {}, send: () => false }) }), scheduler: idleScheduler });
    model.applyRoute(route);
    const el = draw(model);
    expect(el.querySelector('a[href="#/settings/connections"][aria-current="page"]')).not.toBeNull();
    expect(el.querySelector('a[href="#/settings/compaction"]')).toBeNull();
  });
  it("keeps appearance choices", async () => {
    const { el } = await open("appearance");
    const light = [...el.querySelectorAll(".subview-main button")].find((b) => text(b) === "Light") as HTMLButtonElement;
    act(() => light.click());
    expect(light.getAttribute("aria-pressed")).toBe("true");
    const auto = [...el.querySelectorAll<HTMLButtonElement>("button")].find((button) => text(button) === "Auto")!;
    act(() => auto.click());
    expect(auto.getAttribute("aria-pressed")).toBe("true");
    expect(light.getAttribute("aria-pressed")).toBe("false");
  });
  it("the popover keeps quick choices and links to all settings", async () => {
    const { model } = await fixtureModel({ route: "inbox" });
    const el = draw(model);
    act(() => el.querySelector<HTMLButtonElement>("[data-settings-toggle]")!.click());
    const link = [...el.querySelectorAll(".panel a")].find((a) => text(a) === "All settings")!;
    expect(link.getAttribute("href")).toBe("#/settings/general");
  });
});

describe("Setup", () => {
  const KEY = "sk-smoke-SECRET-42";
  const owner = (db: { answer: (c: never) => unknown }, reply: (c: { command: string; args?: unknown }) => unknown) => {
    const before = db.answer.bind(db);
    db.answer = ((c: { command: string; args?: unknown }) => reply(c) ?? before(c as never)) as never;
  };
  const config = { config_path: "/temp/cfg/config.toml", loaded: { present: false, content_hash: "c".repeat(64), values: {}, redacted_fields: [] }, file: { present: false, content_hash: "c".repeat(64), valid: true, values: {}, redacted_fields: [] }, restart: { all_fields_require_restart: true } };
  const click = (el: Element | null | undefined) => act(() => void (el as HTMLElement).click());
  const button = (el: Element, label: string) => [...el.querySelectorAll("button, a.btn, a.nav-link")].find((b) => b.textContent?.trim() === label) as HTMLElement | undefined;

  it.each(["empty", "refused", "failed list", "existing", "filtered", "left", "returned", "sidebar", "pins held", "held list refresh"] as const)("continues from first setup with %s", async scenario => {
    const band = (which: "all" | "archive" | "pins") => (call: { args?: unknown }) => {
      const args = call.args as { order?: string; archived?: string; tags?: string[]; parent?: string; thread_ids?: string[] };
      return args.order === "created" && !args.parent && !args.thread_ids && (which === "pins" ? !!args.tags?.includes("pin") : !args.tags?.length && (which === "archive" ? args.archived === "only" : !args.archived));
    };
    const { model, t, db, data } = await fixtureModel({
      route: scenario === "sidebar" ? "conversation" : "setup", lang: "ja", capabilities: ["config.edit", "connection.setup", "history.window", ...(scenario === "pins held" ? ["thread.tags"] : [])],
      ownerResponds: call => call.command !== "thread.create" && !(scenario === "pins held" && call.command === "thread.list" && (["all", "archive", "pins"] as const).some(name => band(name)(call))),
      configureData: data => { if (scenario === "filtered") data.setListFilter({ cwd: "/no-match" }); },
      configure(d) {
        d.threads = (scenario === "existing" || scenario === "filtered") ? { lead: summary("lead", { title: "Unsent" }) } : {};
        d.details = (scenario === "existing" || scenario === "filtered") ? { lead: details("lead", { title: "Unsent" }) } : {};
        owner(d as never, c => {
          if (c.command === "config.get") return { ok: true, result: config };
          if (c.command === "thread.list" && scenario === "failed list") return { ok: false, code: "unavailable", message: "list unavailable" };
          if (c.command === "connection.test") return { ok: true, result: { ok: true, http_status: 200, models: ["model-a"] } };
          if (c.command === "config.set") return { ok: true, result: { changes: [], content_hash: "h2", restart_required: false } };
          if (c.command === "credentials.set") return { ok: true, result: { connection: "openai", key_source: "stored", credentials_path: "/fixture/key", changed_by: null, stored: true, replaced: false, permissions_tightened: false } };
        });
      },
    });
    const el = draw(model, { lang: "ja" });
    const wait = (check: () => boolean) => domPublication(el, check).promise;
    const previousUrl = location.href;
    history.replaceState(null, "", scenario === "sidebar" ? "#/conversation" : "#/setup");
    const events = new AbortController();
    const readLocation = () => model.applyRoute(parseRoute(location.hash));
    for (const event of ["hashchange", "popstate"]) addEventListener(event, readLocation, { signal: events.signal });
    const go = (href: string) => click(el.querySelector(`a[href="${href}"]`));
    const tr = model.t.value;
    const create = () => button(el, tr("action.new"));
    const composer = () => el.querySelector<HTMLTextAreaElement>(".composer-root textarea");
    try {
      if (scenario !== "sidebar") {
        await wait(() => !!el.querySelector("select"));
        act(() => { const select = el.querySelector("select")!; select.value = "openai"; select.dispatchEvent(new Event("change", { bubbles: true })); });
        const password = () => el.querySelector<HTMLInputElement>('input[type="password"]');
        await wait(() => !!password());
        act(() => { password()!.value = KEY; password()!.dispatchEvent(new Event("input", { bubbles: true })); });
        click(button(el, tr("setup.test.run")));
        const radio = () => [...el.querySelectorAll("label")].find(label => label.textContent?.trim() === "model-a")?.querySelector("input");
        await wait(() => !!radio());
        click(radio());
        await wait(() => button(el, tr("setup.save.run"))?.getAttribute("aria-disabled") === null);

        if (scenario === "pins held") {
          const named = (name: Parameters<typeof band>[0]) => t.calls("thread.list").find(band(name)) ?? t.request("thread.list", band(name));
          t.ok((await named("all")).id, { items: [] });
          t.ok((await named("archive")).id, { items: [] });
          await named("pins"); // The saved action must not wait for this reply.
        }
        let releaseArchive: (() => void) | undefined;
        if (scenario === "held list refresh") {
          const empty = () => visibleText(el).includes(tr("threads.empty"));
          await wait(empty);
          const all = t.request("thread.list", band("all"));
          const archive = t.request("thread.list", band("archive"));
          const arrived = summary("arrived", { title: "Already on this Core" });
          db.threads.arrived = arrived;
          t.push({ t: "changed", thread_ids: ["arrived"], list: true, config_changed: false });
          const held = await archive;
          releaseArchive = () => t.ok(held.id, { items: [] });
          t.ok((await all).id, { items: [arrived] });
          expect(empty()).toBe(true);
        }
        click(button(el, tr("setup.save.run")));
        await wait(() => !!(create() || button(el, tr("setup.done"))));
        if (scenario === "pins held") {
          expect(create()).toBeDefined();
          return;
        }
        if (scenario === "existing" || scenario === "failed list" || scenario === "filtered" || scenario === "held list refresh") {
          const link = button(el, tr("setup.done"));
          expect(link?.getAttribute("href")).toBe("#/conversation");
          if (releaseArchive) {
            expect(visibleText(el)).not.toContain("Already on this Core");
            releaseArchive();
            await wait(() => visibleText(el).includes("Already on this Core"));
          }
          expect(create()).toBeUndefined();
          if (scenario === "existing") {
            click(link);
            await wait(() => !!composer() && visibleText(el).includes("Unsent"));
            expect(visibleText(el)).not.toContain("未送信");
          }
          return;
        }
      }
      let requested = t.request("thread.create", () => true);
      click(scenario === "sidebar" ? el.querySelector(`#thread-sidebar button[aria-label="${tr("threads.new")}"]`) : create());
      let call = await requested;
      if (scenario !== "sidebar") await wait(() => !!el.querySelector(".setup button[aria-busy=true]"));
      if (scenario === "refused") {
        t.ownerError(call.id, "unavailable", "Core is busy");
        await wait(() => !!create() && !el.querySelector(".setup button[aria-busy=true]") && !!el.querySelector('[data-band-notice="error"] [role="alert"]')?.textContent);
        requested = t.request("thread.create", () => true);
        click(create());
        call = await requested;
      }
      if (scenario === "left" || scenario === "returned" || scenario === "sidebar") {
        go("#/inbox");
        await wait(() => !!el.querySelector('a[href="#/inbox"][aria-current="page"]'));
        if (scenario === "returned") {
          location.hash = "#/setup";
          await wait(() => [...el.querySelectorAll("h1,h2")].some(heading => heading.textContent === tr("setup.title")));
        }
      }
      if (scenario === "empty") act(() => { window.dispatchEvent(new Event("hashchange")); });
      db.threads.first = summary("first", { title: "Unsent", title_fallback: "not_sent" });
      db.details.first = details("first", { title: "Unsent", title_fallback: "not_sent" });
      db.history.first = [];
      t.ok(call.id, db.details.first);
      t.push({ t: "changed", thread_ids: ["first"], list: true, config_changed: false });
      if (scenario === "left" || scenario === "returned" || scenario === "sidebar") {
        await wait(() => visibleText(el).includes("未送信"));
        expect(composer()).toBeNull();
        if (scenario === "returned") expect(visibleText(el)).toContain(tr("setup.title"));
        else expect(el.querySelector('a[href="#/inbox"][aria-current="page"]')).not.toBeNull();
      } else {
        await wait(() => !!composer() && visibleText(el).includes("未送信"));
        act(() => { composer()!.focus(); composer()!.value = "最初のメッセージ"; composer()!.dispatchEvent(new Event("input", { bubbles: true })); });
        expect(composer()?.value).toBe("最初のメッセージ");
      }
    } finally { events.abort(); history.replaceState(null, "", previousUrl); model.dispose(); data.stop(); }
  });

  it("on an owner without the operations, says so and gives the manual steps", async () => {
    const { model } = await fixtureModel({ route: "setup" });
    const el = draw(model);
    expect(text(el)).toContain("Setting up here needs a newer Shellboy");
    expect(text(el)).toContain("shellboy config init");
    expect(el.querySelector(".choice-list-root")).toBeNull();
  });

  it("sets a key through Settings connection setup and clears it from Connections", async () => {
    let configured = false;
    let keySource = "none";
    const { model, t } = await fixtureModel({
      route: "settings",
      section: "connections",
      operationEpoch: "settings-epoch",
      capabilities: ["config.edit", "connection.setup"],
      ownerResponds: call => ["config.get", "connection.test", "credentials.set", "credentials.clear", "config.set"].includes(call.command),
      configure: (d) =>
        owner(d as never, (c) => {
          if (c.command === "config.get") {
            if (!configured) return { ok: true, result: config };
            const loaded = { ...config.loaded, present: true, values: { connections: { openai: { base_url: "https://example.invalid" } } }, credential_source: { openai: keySource } };
            return { ok: true, result: { ...config, loaded, file: { ...config.file, ...loaded } } };
          }
          if (c.command === "connection.test") return { ok: true, result: { ok: true, http_status: 200, models: ["model-a", "model-b"], api_key_env: { name: "OPENAI_API_KEY", set: false } } };
          if (c.command === "credentials.set") {
            keySource = "stored";
            return { ok: true, result: { connection: "openai", stored: true, replaced: false, key_source: "stored", credentials_path: "/owner-reported/credentials.toml", permissions_tightened: false, changed_by: null } };
          }
          if (c.command === "credentials.clear") {
            keySource = "none";
            return { ok: true, result: { connection: "openai", cleared: true, key_source: "none", credentials_path: "/owner-reported/credentials.toml", changed_by: null } };
          }
          if (c.command === "config.set") {
            configured = true;
            return { ok: true, result: { written: true, restart_required: true, changes: [] } };
          }
          return undefined;
        }),
    });
    await signalArrival(() => model.config.read.value.value).promise;
    const el = draw(model);
    click(connectionButton(el, model.t.value("setup.add")));
    expect(text(el)).toContain(model.t.value("setup.title"));
    const keyPrompt = domPublication(el, () => !!el.querySelector('input[type="password"]'));
    act(() => selectProvider(el, "openai"));
    await keyPrompt.promise;
    const field = el.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(el.querySelector('a[href="https://platform.openai.com/api-keys"]')).toBeTruthy();
    act(() => {
      field.value = KEY;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const tested = domPublication(el, () => text(el).includes("The model list was fetched"));
    click(button(el, "Test connection"));
    await tested.promise;
    expect(text(el)).toContain("The model list was fetched: 2 models (HTTP 200).");
    expect(el.querySelector('input[type="password"]')).toBeNull();
    expect(el.innerHTML).not.toContain(KEY);
    click([...el.querySelectorAll("label")].find(label => label.textContent?.trim() === "model-a")?.querySelector("input"));
    const saved = domPublication(el, () => text(el).includes("Saved, but not yet active"));
    click(button(el, "Save and use this connection"));
    await saved.promise;
    expect(text(el)).toContain("Saved");
    expect(text(el)).toContain("/owner-reported/credentials.toml");
    expect(text(el)).toContain("plain-text file");
    expect(text(el)).toContain("Saved, but not yet active");
    expect(text(el)).toContain("stop it with Ctrl+C");
    expect(text(el)).toContain("run the same command again");
    expect(el.querySelector('a[href="#/conversation"]')).toBeTruthy();
    expect(el.innerHTML).not.toContain(KEY);
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(KEY);
    expect(t.calls("credentials.set")).toHaveLength(1);
    const stored = signalArrival(() => model.config.read.value.value?.loaded.credentialSource?.openai === "stored" ? true : undefined);
    act(() => model.applyRoute({ view: "settings", section: "connections" }));
    await stored.promise;
    const row = domPublication(el, () => {
      try { return !!connectionRowButton(el, "openai"); } catch { return false; }
    });
    await row.promise;
    openConnection(el, "openai");
    const tr = model.t.value;
    const status = () => [...el.querySelectorAll("section")].find(node => node.getAttribute("aria-label") === tr("config.connectionCheck"))?.querySelector('[role="status"]');
    expect(status()?.textContent).toBe(tr("config.checkIdle"));
    const checked = domPublication(el, () => status()?.textContent === tr("config.checkReadyValue"));
    const checkRequest = t.request("connection.test", call => {
      const args = call.args as { connection?: string; expected_hash?: string; try_reply?: boolean } | undefined;
      return args?.connection === "openai" && args.expected_hash === config.file.content_hash && args.try_reply !== true;
    });
    click([...el.querySelectorAll("button")].find(b => buttonAccessibleName(b) === tr("agentConnection.check")));
    t.ok((await checkRequest).id, { ok: true, http_status: 200, models: ["model-a", "model-b"] });
    await checked.promise;
    click([...el.querySelectorAll("button")].find(b => buttonAccessibleName(b) === tr("config.connectionActions", { name: "openai" })));
    click(button(el, "Remove saved key"));
    expect(t.calls("credentials.clear")).toHaveLength(0);
    // The removal is the sheet's footer action; the sheet closes once Core confirmed it (Studio 660).
    const sheet = () => el.querySelector<HTMLDialogElement>('dialog[open][role="alertdialog"]');
    const confirm = sheet()!.querySelector<HTMLButtonElement>(".work-sheet-confirmation")!;
    expect(buttonAccessibleName(confirm)).toBe("Remove saved key");
    const cleared = domPublication(el, () => !sheet());
    click(confirm);
    await cleared.promise;
    expect(t.calls("credentials.clear").map(call => call.args)).toEqual([{ connection: "openai", expected_hash: "c".repeat(64) }]);
    expect(model.config.read.value.value?.loaded.credentialSource?.openai).toBe("stored");
    const refreshed = signalArrival(() => model.config.read.value.value?.loaded.credentialSource?.openai === "none" ? true : undefined);
    t.push({ t: "changed", thread_ids: [], list: false, config_changed: true });
    await refreshed.promise;
  });

  it("warns beside the Local model picker about Ollama's context", async () => {
    const { model, t, db } = await fixtureModel({
      route: "setup",
      capabilities: ["connection.setup"],
      configure: (d) =>
        owner(d as never, (c) => {
          if (c.command === "config.get") return { ok: true, result: config };
          if (c.command === "connection.test") return { ok: true, result: { http_status: 200, models: ["llama"] } };
          return undefined;
        }),
    });
    const el = draw(model, { lang: "en" });
    await act(async () => void (await settle(t, db)));
    await act(async () => {
      selectProvider(el, "local");
      await settle(t, db);
    });
    expect(namedInput(el, "Address")!.value).toBe("http://localhost:11434/v1");
    await act(async () => {
      click(button(el, "Test connection"));
      await settle(t, db);
    });
    expect(text(el)).toContain("4k tokens");
    expect(text(el)).toContain("64k");
    expect(el.querySelector('a[href="https://docs.ollama.com/context-length"]')).toBeTruthy();
  });

  describe("several connections and embeddings", () => {
    const file = {
      default_connection: "proxy",
      connections: { proxy: { base_url: "http://localhost:4000/v1", api: "chat_completions" }, claude: { base_url: "https://api.anthropic.com/v1", api: "anthropic_messages" } },
    };
    const withFile = { config_path: "/temp/cfg/config.toml", loaded: { present: true, content_hash: "d".repeat(64), values: file, redacted_fields: [] }, file: { present: true, content_hash: "d".repeat(64), valid: true, values: file, redacted_fields: [] }, restart: { all_fields_require_restart: true } };
    const setupWith = (route: "setup" | "settings", turningOff = false) => {
      const config = turningOff ? { ...withFile, file: { ...withFile.file, values: { ...file, embedding: { connection: "proxy", model: "embed-a" } } } } : withFile;
      return fixtureModel({
        route,
        capabilities: ["config.edit", "connection.setup"],
        ...(turningOff ? { ownerResponds: (call: { command: string }) => call.command !== "config.set" } : {}),
        configure: (d) =>
          owner(d as never, (c) => {
            if (c.command === "config.get") return { ok: true, result: config };
            if (c.command === "connection.test") return { ok: true, result: { http_status: 200, models: ["embed-a", "chat-b"] } };
            if (c.command === "config.set") return { ok: true, result: { written: true, restart_required: true, changes: [] } };
            return undefined;
          }),
      });
    };
    const pumpOf = (t: never, db: never) => async (work?: () => void) => {
      await act(async () => {
        work?.();
        await settle(t, db);
      });
    };

    it("asks before replacing a connection and offers the default as a choice", async () => {
      const { model, t, db } = await setupWith("setup");
      const el = draw(model);
      const pump = pumpOf(t as never, db as never);
      await pump();
      await pump(() => selectProvider(el, "local"));
      await pump(() => click(button(el, "Test connection")));
      expect(text(el)).toContain("Make this the default connection and model");
      const name = namedInput(el, "Connection name")!;
      expect(name.value).toBe("local");
      await pump(() => {
        name.value = "proxy";
        name.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(text(el)).toContain("already exists");
      expect([...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Save"))?.getAttribute("aria-disabled")).toBe("true");
    });

    function embeddingConnection(root: Element, groupLabel: string, name: string): HTMLInputElement {
      const group = root.querySelector(`[role="radiogroup"][aria-label="${groupLabel}"]`)!;
      // Fixture names are distinct prefixes; the label can include a provider note.
      const options = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter(radio =>
        [...radio.labels ?? []].some(label => label.textContent?.trim().startsWith(name)),
      );
      expect(options).toHaveLength(1);
      return options[0]!;
    }

    it("shows the Anthropic case, the plain warning and no embeddings request", async () => {
      const { model, t, db } = await setupWith("setup");
      const el = draw(model);
      const pump = pumpOf(t as never, db as never);
      await pump();
      model.applyRoute({ view: "setup", step: "embedding" });
      await pump();
      expect(text(el)).toContain("starts automatic indexing of new conversation text");
      expect(text(el)).toContain("may cost money");
      expect(text(el)).toContain("only when you ask");
      await pump(() => click(embeddingConnection(el, model.t.value("setup.embed.conn.label"), "claude")));
      const turnOn = [...el.querySelectorAll("button")].find(button => buttonAccessibleName(button) === model.t.value("setup.embed.on"))!;
      const reasonId = turnOn.getAttribute("aria-describedby")!;
      const blocker = el.querySelector(`[id="${reasonId}"]`)!;
      const connection = el.querySelector(`[aria-label="${model.t.value("setup.embed.step.conn")}"]`)!;
      const diagnostic = connection.querySelector('[role="alert"]')!;
      expect(blocker.textContent).toBe(diagnostic.textContent);
      expect(blocker.querySelector("code")?.textContent).toBe("claude");
      expect(diagnostic.querySelector("code")?.textContent).toBe("claude");
      await pump(() => click(embeddingConnection(el, model.t.value("setup.embed.conn.label"), "proxy")));
      expect(connection.querySelector('[role="alert"]')).toBeNull();
      expect(text(el)).toContain("can't tell which of them make embeddings");
      expect(t.calls().some((c) => /embed|index|rag/.test(c.command))).toBe(false);
    });

    it("retains the unsupported connection diagnostic while turning embeddings off", async () => {
      const { model, t, db } = await setupWith("setup", true);
      const el = draw(model);
      const pump = pumpOf(t as never, db as never);
      model.applyRoute({ view: "setup", step: "embedding" });
      await pump();
      await pump(() => click(embeddingConnection(el, model.t.value("setup.embed.conn.label"), "claude")));
      const connection = el.querySelector(`[aria-label="${model.t.value("setup.embed.step.conn")}"]`)!;
      const diagnostic = () => connection.querySelector('[role="alert"]');
      expect(diagnostic()?.querySelector("code")?.textContent).toBe("claude");
      const turnOff = [...el.querySelectorAll("button")].find(button => buttonAccessibleName(button) === model.t.value("setup.embed.off"))!;
      const ownerCall = t.onOwnerCall;
      const writing = new Promise<void>(resolve => {
        t.onOwnerCall = call => {
          ownerCall?.(call);
          if (call.command === "config.set") resolve();
        };
      });
      await act(async () => {
        click(turnOff);
        await writing;
      });
      expect(turnOff.getAttribute("aria-disabled")).toBe("true");
      expect(diagnostic()?.querySelector("code")?.textContent).toBe("claude");
    });

    it("Settings links to connection setup and edits embedding settings", async () => {
      const { model, t, db } = await setupWith("settings");
      model.applyRoute({ view: "settings", section: "connections" });
      const el = draw(model);
      await pumpOf(t as never, db as never)();
      expect(text(el)).toContain("Add a connection");
      expect(el.querySelector('button[data-setting-id="connections.add"]')).toBeTruthy();
      model.applyRoute({ view: "settings", section: "index" });
      await pumpOf(t as never, db as never)();
      expect(text(el)).toContain("Embedding settings");
    });
  });
});


describe("Character status information", () => {
  it("keeps Core's admitted wait visible while a shell runs and the Thread awaits a named reply", async () => {
    const tool = "wait-shell";
    const question = "worker-question";
    const description = "Wait for the worker report";
    const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: () => true, configure(db) {
      db.threads.lead = summary("lead", { title: "Worker", state: "running", activity: "tools", awaiting_named_count: 0 });
      db.details.lead = details("lead", { run_id: "run-1", title: "Worker", pending_replies: { owed_by: { count: 0, exact: true }, asked_by: { count: 1, exact: true } } });
      db.replies = [pendingReply(question, "lead", { kind: "name", name: "human" }, "Any feedback?")];
      db.work.lead = [{kind:"turn",id:"turn-1",thread_id:"lead",run_id:"run-1",state:"running"}, { kind: "shell", id: tool, thread_id: "lead", run_id: "run-1", execution_id: tool, state: "running", description, command_excerpt: "shellboy wait" }];
      db.shells.lead = [{ execution_id: tool, state: "running", description, command_excerpt: "shellboy wait" }];
    } });
    try {
      const el = draw(model);
      const header = () => el.querySelector("[data-conversation-header]");
      const list = () => el.querySelector('a[href="#/conversation/lead"]');
      const footer = () => el.querySelector(".conversation-status");
      const work = () => footer()?.querySelector("[data-status-description]")?.textContent;
      const tr = model.t.value;
      const sent = () => [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(tab => {
        const name = buttonAccessibleName(tab);
        return name === tr("panel.tab.decisions") || name.startsWith(`${tr("panel.tab.decisions")} `);
      });
      const ready = domPublication(el, () => !!header()?.querySelector('[data-status]') && !!list() && work() === description && !!sent());
      try { await ready.promise; } finally { ready.dispose(); }
      const publishedQuestion = domPublication(el, () => {
        const panel = document.getElementById(sent()?.getAttribute("aria-controls") ?? "");
        return panel?.hidden === false && [...panel.querySelectorAll("button")].some(button => button.textContent?.includes("Any feedback?"));
      });
      try {
        await act(async () => { sent()!.click(); });
        await publishedQuestion.promise;
      } finally { publishedQuestion.dispose(); }
      const waiting = domPublication(el, () => !!header()?.querySelector('[data-status="waiting"]'));
      try {
        await act(async () => {
          db.threads.lead = { ...db.threads.lead!, state: "waiting", activity: "waiting" };
          t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
        });
        await waiting.promise;
      } finally { waiting.dispose(); }
      const checkWaiting = () => {
        const label = model.t.value("status.waiting");
        expect(header()?.querySelector('[data-status="waiting"]')?.textContent).toBe(label);
        expect(list()?.querySelector('[data-status="waiting"]')?.getAttribute("aria-label")).toBe(label);
        expect(el.querySelector("[data-conversation-announcement]")?.textContent).toBe(label);
        expect(footer()?.textContent).toContain(label);
        expect(work()).toBe(description);
      };
      // The separately accepted reply page must not override the summary's activity.
      checkWaiting();
      const ownQuestions = tr("sidebar.ownQuestions", { n: "1" });
      const attention = domPublication(el, () => { const row = list()?.closest('[role="treeitem"]'); return !!row && accessibleDescription(row).includes(ownQuestions); });
      try {
        await act(async () => {
          db.threads.lead = { ...db.threads.lead!, awaiting_named_count: 1 };
          t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false });
        });
        await attention.promise;
      } finally { attention.dispose(); }
      checkWaiting();
    } finally { model.dispose(); data.stop(); }
  });

  it("keeps tool description and concurrent count alongside running activity", async () => {
    const { model, t, db } = await fixtureModel({ configure(db) {
      db.history.lead = (db.history.lead ?? []).map(node => node.kind === "assistant_response" && node.excerpt ? {...node,items:[{item_identity:"ordinary-text",kind:"text",text:node.excerpt,text_complete:true}]} : node);
      db.work.lead = [{kind:"turn",id:"turn-1",thread_id:"lead",run_id:"run-1",state:"running"}, ...["verify", "inspect"].map((id) => ({ kind: "shell", id, thread_id: "lead", run_id: "run-1", execution_id: id, state: "running", description: id === "verify" ? "Verify query ranking and compare the resulting search relevance across the corpus" : undefined, started_at: "2026-11-07T10:19:00Z" }))];
      db.shells.lead = [
        { execution_id: "verify", state: "running", description: "Verify query ranking and compare the resulting search relevance across the entire regression corpus while the command remains active", command_excerpt: "npm run check" },
        { execution_id: "inspect", state: "running", command_excerpt: "git diff --check" },
      ];
    } });
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      const status = el.querySelector(".conversation-status")!;
      expect(status.textContent).toContain("Running tools");
      const description = status.querySelector<HTMLElement>("[data-status-description]")!;
      expect(description.textContent).toContain("Verify query ranking and compare the resulting search relevance");
      expect(description.tabIndex).toBe(0);
      expect(status.querySelector(".conversation-status-facts")?.textContent).toContain("2+ tools");
      expect(status.querySelector(".conversation-status-facts [data-run-elapsed]")).not.toBeNull();
      expect(status.textContent).toContain("2+ tools");
      expect(status.textContent).toContain("1m");
      expect(el.querySelector(".dock")?.contains(status)).toBe(false);
      expect(status.querySelector(".character-status")).not.toBeNull();
      const avatars = [...el.querySelectorAll(".character-avatar")];
      expect(avatars.length).toBeGreaterThan(0);
      expect(avatars.every(avatar => avatar.getAttribute("src") === characterAssets.neutral)).toBe(true);
    } finally { model.dispose(); }
  });
});


describe("approved Studio brand", () => {
  it("shows inline accent-following logo at the existing sidebar position", async () => {
    const { model } = await fixtureModel();
    try {
      const el = draw(model);
      const brand = el.querySelector(".side .brand svg.brand-logo")!;
      expect(brand.getAttribute("aria-hidden")).toBe("true");
      expect(brand.querySelector(".logo-tile")?.getAttribute("fill")).toBe("var(--accent)");
      expect(brand.querySelector(".logo-wink")?.getAttribute("stroke")).toBe("var(--accent)");
      expect(brand.querySelectorAll("rect,path,ellipse")).toHaveLength(5);
      expect(brand.parentElement?.textContent).toContain("Shellboy");
    } finally { model.dispose(); }
  });
});

describe("limited Branches comparison UI", () => {
  it("keeps the compare choice separate from actions and compares only pairs with a confirmed split", async () => {
    const { model, t, db } = await fixtureModel();
    try {
      model.navigate({ view: "branches", threadId: "lead" }); await settle(t, db);
      const el = draw(model); await act(async () => { await settle(t, db); });
      expect(text(el)).toContain("How do they differ?");
      expect(model.branchCompare.state.value.selected).toEqual(["lead", "fork-a"]);
      const card = (name: string) => [...el.querySelectorAll(".branch-line")].find((c) => text(c.querySelector(".lanes-name")!).includes(name))!;
      act(() => card("Plain child").querySelector<HTMLInputElement>("input")!.click());
      expect(model.branchCompare.state.value.selected).toEqual(["fork-a", "plain-child"]);
      expect(text(el)).toContain("These two can't be compared here.");
      expect(t.calls("thread.archive")).toHaveLength(0);
      expect(t.calls("thread.fork")).toHaveLength(0);
      expect(t.calls("thread.rewind")).toHaveLength(0);
      model.navigate({ view: "inbox" });
      expect(model.branchCompare.state.value.selected).toEqual([]);
    } finally { model.dispose(); }
  });
});

it("joins named changes only from a first page of the current owner, keeping the shown question over a restart (Studio issue 590)", async () => {
  const recipient = { kind: "name", name: "human" } as const;
  const first = { ...pendingReply("ask-first", "lead", recipient, "First fenced question"), order_key: ["2026-12-13T01:00:00Z", "receipt-first"] };
  const human = (call: { command: string; args?: unknown }) => call.command === "message.list" && (call.args as { to?: string })?.to === "human";
  const exactPage = (call: { command: string; args?: unknown }) => human(call) && (call.args as { include_change_cursor?: boolean }).include_change_cursor === true;
  const fenced = (instance_id: string) => ({ state: "connected" as const, info: { protocol_version: 117, instance_id, capabilities: ["history.window", "events.named_request_fence"] } });
  let mounted!: Awaited<ReturnType<typeof fixtureModel>>;
  let el!: HTMLElement;
  await act(async () => {
    mounted = await fixtureModel({ route: "inbox", realPending: true, capabilities: ["history.window"], ownerResponds: call => !human(call) });
    el = draw(mounted.model);
  });
  const { model, t } = mounted;
  const fences = () => t.watches().map(watch => (watch.named as { fence?: { page_cursor?: string } } | undefined)?.fence?.page_cursor).filter(Boolean);
  try {
    const firstPage = t.request("message.list", exactPage);
    await act(async () => {
      t.push({ t: "owner", event: "restarted", owner: fenced("fenced-owner") });
      t.okRaw((await firstPage).id, { items: [first], limit: 16, filters: { reply_state: "awaiting" }, change_cursor: "first-fence" });
    });
    await signalArrival(() => model.pending.items.value.some(row => row.id === first.message_id) ? true : undefined).promise;
    expect(fences().at(-1)).toBe("first-fence");
    const replacement = t.request("message.list", exactPage);
    await act(async () => { t.push({ t: "owner", event: "restarted", owner: fenced("replacement-owner") }); });
    const page = await replacement;
    await act(async () => { await flush(); });
    // The kept question stays on screen; its old fence is not offered to the new owner.
    expect(el.textContent).toContain(first.excerpt);
    // The watch in force (the last one sent) no longer carries the old owner's fence.
    expect((t.watches().at(-1)?.named as { fence?: { page_cursor?: string } } | undefined)?.fence?.page_cursor).not.toBe("first-fence");
    // The first page fails; Retry reads it again, never a list hint (Studio issue 620).
    await act(async () => { t.ownerError(page.id, "busy"); });
    const hinted = t.calls("message.list").filter(exactPage).length;
    await act(async () => { t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false }); });
    expect(t.calls("message.list").filter(exactPage)).toHaveLength(hinted);
    const again = t.request("message.list", exactPage);
    await act(async () => { model.pending.retry?.(); });
    const retry = await again;
    expect(model.pending.canAct.value).toBe(false);
    await act(async () => { t.okRaw(retry.id, { items: [first], limit: 16, filters: { reply_state: "awaiting" }, change_cursor: "replacement-fence" }); });
    await act(async () => { await flush(); });
    expect(model.pending.canAct.value).toBe(true);
    // The watch goes out on its own microtask after the page is accepted.
    await act(async () => { await flush(); });
    expect(fences().at(-1)).toBe("replacement-fence");
  } finally { model.dispose(); }
});

it.each([false, true])("keeps the shown Inbox question through a switch (new reply first: %s)", async newestFirst => {
  const pending = fixturePendingAdapter([
    { id: "body-a", threadId: "lead", question: "Question A", askedAt: "2026-01-01T00:00:00Z" },
    { id: "body-b", threadId: "lead", question: "Question B", askedAt: "2026-01-01T00:00:00Z" },
  ]);
  const { model, t, data } = await fixtureModel({ route: "inbox", pending, ownerResponds: call => call.command !== "history.read" });
  try {
    const reading = (id: string) => t.request("history.read", call => (call.args as { node_id?: string }).node_id === id);
    const first = reading("body-a");
    const page = draw(model);
    const old = await first;
    const card = () => page.querySelector(".qdetail .q")!;
    const input = card().querySelector("textarea")!;
    input.focus();
    act(() => { input.value = "A draft"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const pick = (word: string) => [...page.querySelectorAll<HTMLButtonElement>("button")].find(button => !card().contains(button) && button.textContent?.includes(word))!.click();
    const second = reading("body-b");
    act(() => pick("Question B"));
    expect(card().textContent).toContain("Question A");
    expect(card().querySelector("textarea")?.value).toBe("A draft");
    const current = await second;
    const late = () => t.okRaw(old.id, { node_id: "body-a", kind: "user", text: "Question A\n\nLate old body" });
    if (!newestFirst) {
      expect(t.wasCanceled(old.id)).toBe(true);
      await act(async () => { late(); });
      expect(card().textContent).toContain("Question A");
      expect(card().textContent).not.toContain("Late old body");
      expect(card().querySelector("textarea")?.value).toBe("A draft");
    }
    const published = domPublication(page, () => card()?.querySelector("a[href='https://example.test/plan']")?.textContent === "plan");
    try {
      await act(async () => { t.okRaw(current.id, { node_id: "body-b", kind: "user", text: "Question B\n\nRead the [plan](https://example.test/plan)." }); });
      await published.promise;
    } finally { published.dispose(); }
    if (newestFirst) act(late);
    expect(card().textContent).not.toContain("Late old body");
    expect(card().querySelector(".question-card-text p")?.textContent).toBe("Question B");
  } finally { model.dispose(); data.stop(); }
});

it("keeps the draft and focus when a question body arrives, and answers after a refused body read", async () => {
  const pending = fixturePendingAdapter([{ id: "body-only", threadId: "lead", question: "Short question", askedAt: "2026-01-01T00:00:00Z" }]);
  const { model, t, data } = await fixtureModel({ route: "inbox", pending, ownerResponds: call => call.command !== "history.read" });
  const request = () => t.request("history.read", call => (call.args as { node_id?: string }).node_id === "body-only");
  try {
    const first = request();
    const page = draw(model);
    const card = page.querySelector(".qdetail .q")!;
    const input = card.querySelector("textarea")!;
    input.focus();
    act(() => { input.value = "My draft"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const failed = domPublication(card, () => !!card.textContent?.includes(model.t.value("work.textUnavailable")));
    try { await act(async () => { t.ownerError((await first).id, "busy"); }); await failed.promise; } finally { failed.dispose(); }
    const answer = [...card.querySelectorAll("button")].find(button => button.textContent === model.t.value("inbox.answerResume"))!;
    act(() => answer.click());
    expect(pending.answers).toEqual([["body-only", "My draft"]]);
    const retry = request();
    act(() => [...card.querySelectorAll("button")].find(button => button.textContent === model.t.value("action.retry"))!.click());
    const arrived = domPublication(card, () => !!card.querySelector(".question-card-text a"));
    try {
      await act(async () => { t.okRaw((await retry).id, { node_id: "body-only", kind: "user", text: "Short question\n\nRead the [plan](https://example.test/plan)." }); });
      await arrived.promise;
    } finally { arrived.dispose(); }
    expect(card.querySelector("textarea")?.value).toBe("My draft");
    expect(document.activeElement).toBe(input);
  } finally { model.dispose(); data.stop(); }
});

it("opens a saved CLI question with its own relative file link", async () => {
  const id = "cli-question";
  const { model, t, data } = await fixtureModel({ route: "inbox", realPending: true, pathBrowse: "available",
    ownerResponds: call => call.command !== "history.read", configure(db) {
      db.replies = [{ ...pendingReply(id, "lead", { kind: "name", name: "human" }, "Review the plan"), asked_by: null,
        sender: { kind: "external_cli", label: "Release tool" } }];
    } });
  try {
    const wanted = t.request("history.read", call => (call.args as { node_id?: string }).node_id === id);
    const page = draw(model);
    const link = () => page.querySelector<HTMLButtonElement>('.qdetail button[title="/saved/release/plan.md"]');
    const arrived = domPublication(page, () => link()?.textContent === "release plan");
    try {
      const read = await wanted;
      await act(async () => { t.okRaw(read.id, { node_id: id, kind: "user", cwd: "/saved/release", text: "Review the plan\n\nRead the [release plan](plan.md)." }); });
      await arrived.promise;
    } finally { arrived.dispose(); }
    expect(page.querySelector(".qdetail .q")?.textContent).toContain("Release tool");
  } finally { model.dispose(); data.stop(); }
});

it("retires a saved question before the same question ID is answered by a different backend at the same path", async () => {
  const id = "shared-question";
  const f = await fixtureModel({ route: "inbox", realPending: true, dataDir: "/data", ownerMark: "a".repeat(64),
    ownerResponds: call => call.command !== "history.read", configure(db) {
      db.replies = [pendingReply(id, "lead", { kind: "name", name: "human" }, "Shared question")];
    } });
  const read = () => f.t.request("history.read", call => (call.args as { node_id?: string }).node_id === id);
  const answer = (call: { id: number }, text: string) => f.t.okRaw(call.id, { node_id: id, kind: "user", text });
  const first = read();
  const el = draw(f.model);
  const shown = async (predicate: () => boolean) => {
    const publication = domPublication(el, predicate);
    try { await publication.promise; } finally { publication.dispose(); }
  };
  try {
    const initial = await first;
    act(() => answer(initial, "Saved question from A"));
    await shown(() => el.textContent?.includes("Saved question from A") === true);
    const second = read();
    act(() => {
      f.t.drop(); f.t.open();
      f.t.push({ t: "hello", bridge_version: "test", enrolled_owner: null, data_dir: "/data", owner_mark: "b".repeat(64), owner: { state: "unreachable" } });
    });
    await shown(() => !el.textContent?.includes("Saved question from A"));
    act(() => f.t.push({ t: "owner", event: "connected", owner: { state: "connected", info: { protocol_version: 5, instance_id: "i2", capabilities: ["history.window", "events.named_request_fence"] } } }));
    const pending = await second;
    expect(el.textContent).not.toContain("Saved question from A");
    act(() => answer(pending, "Saved question from B"));
    await shown(() => el.textContent?.includes("Saved question from B") === true);
  } finally { f.model.dispose(); f.data.stop(); }
});

it("shows the first page of a shared question while the next answer is held", async () => {
  const pending = fixturePendingAdapter([
    { id: "old-question", threadId: "lead", question: "Old question", askedAt: "2026-01-01T00:00:00Z" },
    { id: "shared-question", threadId: "lead", question: "Shared question excerpt", askedAt: "2026-01-01T00:00:00Z" },
  ]);
  const { model, t, data } = await fixtureModel({ route: "inbox", pending, ownerResponds: call => call.command !== "history.read" });
  const reader = new HistoryBodies(model.retainedBodies);
  const request = (id: string, cursor?: string) => t.request("history.read", call => {
    const args = call.args as { node_id?: string; cursor?: string };
    return args.node_id === id && args.cursor === cursor;
  });
  try {
    const old = request("old-question");
    const page = draw(model);
    const shown = () => page.querySelector(".qdetail .question-card-text");
    const oldShown = domPublication(page, () => shown()?.querySelector("p")?.textContent === "Old saved question");
    try {
      await act(async () => { t.okRaw((await old).id, { node_id: "old-question", kind: "user", text: "Old saved question" }); });
      await oldShown.promise;
    } finally { oldShown.dispose(); }
    const id = "shared-question";
    const first = request(id);
    const reading = readHistoryBody(data.operations, data.threadContext("lead"), reader, { nodeId: id, ordinal: undefined },
      () => model.t.peek(), { current: () => true, manual: false });
    const initial = await first;
    act(() => [...page.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Shared question excerpt"))!.click());
    const next = request(id, "held-next");
    const prefix = domPublication(page, () => shown()?.querySelector("p")?.textContent === "First saved page");
    try {
      await act(async () => { t.okRaw(initial.id, { node_id: id, kind: "user", text: "First saved page", next_cursor: "held-next" }); });
      const held = await next;
      await prefix.promise;
      expect(shown()?.textContent).not.toContain("Second saved page");
      await act(async () => { t.okRaw(held.id, { node_id: id, kind: "user", text: "\n\nSecond saved page" }); await reading; });
      expect(shown()?.textContent).toContain("Second saved page");
    } finally { prefix.dispose(); }
  } finally { reader.dispose(); model.dispose(); data.stop(); }
});

it("continues a cut question on demand and preserves the saved prefix until Retry succeeds", async () => {
  const id = "long-question";
  const pending = fixturePendingAdapter([{ id, threadId: "lead", question: "Long question", askedAt: "2026-01-01T00:00:00Z" }]);
  const { model, t, data } = await fixtureModel({ route: "inbox", pending, ownerResponds: call => call.command !== "history.read" });
  try {
    const first = t.request("history.read", call => (call.args as { node_id?: string }).node_id === id);
    const page = draw(model);
    const body = () => page.querySelector(".qdetail .question-card-text");
    const cardButton = (label: string) => [...page.querySelectorAll<HTMLButtonElement>(".qdetail button")].find(button => button.textContent === label);
    const showAll = () => cardButton(model.t.value("convo.fullMessage"));
    const retry = () => cardButton(model.t.value("action.retry"));
    const cut = domPublication(page, () => !!showAll());
    try {
      await act(async () => { t.okRaw((await first).id, { node_id: id, kind: "user", text: "Long saved question", next_cursor: "next-page" }); });
      await cut.promise;
    } finally { cut.dispose(); }
    expect(t.calls("history.read").some(call => {
      const args = call.args as { node_id?: string; cursor?: string };
      return args.node_id === id && args.cursor !== undefined;
    })).toBe(false);
    const continuation = () => t.request("history.read", call => {
      const args = call.args as { node_id?: string; cursor?: string };
      return args.node_id === id && args.cursor === "next-page";
    });
    const next = continuation();
    const rest = "\n\nRead [details](https://example.test/details).";
    const refused = domPublication(page, () => !!retry() && !!page.querySelector(".qdetail")?.textContent?.includes(model.t.value("work.textUnavailable")));
    try {
      act(() => { data.retainedBudget.setLimit(0); showAll()!.click(); });
      await act(async () => { t.okRaw((await next).id, { node_id: id, kind: "user", text: rest }); });
      await refused.promise;
    } finally { refused.dispose(); }
    expect(body()?.querySelector("p")?.textContent).toBe("Long saved question");
    expect(body()?.querySelector("a")).toBeNull();
    act(() => { data.retainedBudget.setLimit(64 * 1024 * 1024); });
    const nextAfterRetry = continuation();
    const complete = domPublication(page, () => body()?.querySelector('a[href="https://example.test/details"]')?.textContent === "details" && !retry() && !showAll());
    try {
      act(() => retry()!.click());
      const request = await nextAfterRetry;
      expect(request.id).not.toBe((await next).id);
      await act(async () => { t.okRaw(request.id, { node_id: id, kind: "user", text: rest }); });
      await complete.promise;
    } finally { complete.dispose(); }
    expect([...body()!.querySelectorAll("p")].map(paragraph => paragraph.textContent)).toEqual(["Long saved question", "Read details."]);
  } finally { model.dispose(); data.stop(); }
});

it("publishes exact named requests to the mounted Inbox and Decisions without reading the named page again", async () => {
  const recipient = { kind: "name", name: "human" } as const;
  const first = { ...pendingReply("ask-first", "lead", recipient, "First fenced question"), order_key: ["2026-12-13T01:00:00Z", "receipt-first"] };
  const second = { ...pendingReply("ask-second", "lead", recipient, "Second committed question"), order_key: ["2026-12-13T02:00:00Z", "receipt-second"] };
  const human = (call: { command: string; args?: unknown }) => call.command === "message.list" && (call.args as { to?: string })?.to === "human";
  let mounted!: Awaited<ReturnType<typeof fixtureModel>>;
  let el!: HTMLElement;
  await act(async () => {
    mounted = await fixtureModel({ route: "inbox", realPending: true, capabilities: ["history.window"], ownerResponds: call => !human(call) });
    el = draw(mounted.model);
  });
  const { model, t, data } = mounted;
  try {
    const firstPage = t.request("message.list", call => human(call) && (call.args as { include_change_cursor?: boolean }).include_change_cursor === true);
    await act(async () => {
      t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: {
        protocol_version: 117, instance_id: "fenced-owner", capabilities: ["history.window", "events.named_request_fence"],
      } } });
      const baseline = await firstPage;
      t.okRaw(baseline.id, { items: [first], limit: 16, filters: { reply_state: "awaiting" }, change_cursor: "first-fence" });
    });
    const published = signalArrival(() => model.pending.items.value.some(row => row.id === first.message_id) ? true : undefined);
    await published.promise;
    await act(async () => { model.data.retainedBudget.setLimit(0); });
    expect(el.textContent).toContain(first.excerpt);
    const reads = t.calls("message.list").filter(human).length;
    await act(async () => { t.push({ t: "named_requests", offer: { reset: false, unit_cursor: "next-unit", changes: { gap: false, facts: [
      { recipient: "human", message_id: first.message_id, disposition: "replied" },
      { recipient: "human", message_id: second.message_id, disposition: "pending", row: second },
    ] } } }); });
    expect(el.textContent).toContain(first.excerpt);
    expect(t.watches().at(-1)?.named).toEqual({ fence: { page_cursor: "first-fence", unit_cursor: "next-unit" } });
    await act(async () => { t.push({ t: "named_requests", offer: { request: { page_cursor: "first-fence", unit_cursor: "next-unit" }, fence: { position: "before", coverage: "apply_unit" }, reset: false } }); });
    expect(el.textContent).not.toContain(first.excerpt);
    expect(el.textContent).toContain(second.excerpt);
    expect(t.calls("message.list").filter(human)).toHaveLength(reads);
    model.data.retainedBudget.setLimit(64 * 1024 * 1024);
    await act(async () => { model.navigate({ view: "conversation", threadId: "lead" }); model.setPanelTab("decisions"); });
    expect(el.textContent).toContain(second.excerpt);
    // The badge keeps the same joined cut alive across navigation.
    expect(t.watches().at(-1)?.named).toEqual({});
    expect(el.textContent).toContain(second.excerpt);
    await act(async () => { t.push({ t: "named_requests", offer: { reset: false, unit_cursor: "close-unit", changes: { gap: false, facts: [
      { recipient: "human", message_id: second.message_id, disposition: "cancelled" },
    ] } } }); });
    expect(el.textContent).not.toContain(second.excerpt);
    expect(t.calls("message.list").filter(human)).toHaveLength(reads);
    const readScopes: (string | undefined)[] = [];
    const previous = t.onCall;
    t.onCall = call => {
      previous?.(call);
      if (!human(call)) return;
      const owner = data.owner.peek();
      readScopes.push(owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined);
    };
    const requested = t.request("message.list", call => human(call) && (call.args as { include_change_cursor?: boolean }).include_change_cursor === true);
    await act(async () => {
      t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: {
        protocol_version: 117, instance_id: "replacement-owner", capabilities: ["history.window", "events.named_request_fence"],
      } } });
      t.push({ t: "resync" });
      t.push({ t: "named_requests", offer: { reset: true } });
      const page = await requested;
      t.okRaw(page.id, { items: [], limit: 16, filters: { reply_state: "awaiting" }, change_cursor: "replacement-fence" });
    });
    expect(readScopes).toContain("replacement-owner");
    expect(readScopes.every(scope => scope === "replacement-owner")).toBe(true);
    await act(async () => { model.navigate({ view: "settings" }); });
    expect(t.watches().at(-1)?.named).toBeDefined();
  } finally { model.dispose(); }
});

it("keeps the cold-start Inbox badge live and keeps its demand when opening an enrolled Thread", async () => {
  const recipient = { kind: "name", name: "human" } as const;
  const first = { ...pendingReply("badge-first", "lead", recipient, "Badge-only question"), order_key: ["2026-12-13T01:00:00Z", "badge-first"] };
  const human = (call: { command: string; args?: unknown }) => call.command === "message.list" && (call.args as { to?: string })?.to === "human";
  const { model, t, data } = await fixtureModel({ route: "conversation", threadId: "lead", realPending: true, capabilities: ["history.window", "events.named_request_fence"], ownerResponds: call => !human(call) });
  const publish = (id: number, items: (typeof first)[], cursor: string) => t.okRaw(id, { items, limit: 16, filters: { reply_state: "awaiting" }, change_cursor: cursor });
  const badge = (el: HTMLElement) => el.querySelector('a[href="#/inbox"]')?.getAttribute("aria-label");
  const endpoint = "https://enrolled.example";
  const remoteId = "remote-thread";
  const owners = new OwnerSwitch(model.data.retainedBudget, watchBaseline(endpoint, async path => {
    if (path === "changes") return new Promise(() => {});
    if (path === "thread-list") return { owner: endpoint, state: "ready", page: { limit: 50, filters: {}, items: [{ thread_id: remoteId, title: "Remote Thread", state: "active", has_children: false, awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true }] } };
  }), new WatchClock());
  owners.follow(endpoint);
  owners.enableAwaiting(owners.remote.peek()!);
  const session = owners.session.peek()!;
  const list = session.data.trackThreadList();
  try {
    expect(await signalArrival(() => session.data.threadList.value.acceptedRows?.some(row => row.thread_id === remoteId) || session.data.threadList.value.error).promise).toBe(true);
    const initial = t.request("message.list", human);
    const el = draw(model, {}, undefined, undefined, owners);
    await act(async () => {
      const admitted = signalArrival(() => model.pending.items.value.some(row => row.id === first.message_id) || undefined);
      publish((await initial).id, [first], "badge-fence");
      await admitted.promise;
    });
    expect(badge(el)).toMatch(/Inbox, 1/);
    // Keep the first-page fence outstanding so release has an unproven cut to cool.
    expect(t.watches().at(-1)?.named).toEqual({ fence: { page_cursor: "badge-fence" } });
    await act(async () => { model.data.retainedBudget.setLimit(0); });
    expect(badge(el)).toMatch(/Inbox, 1/);
    const reads = t.calls("message.list").filter(human).length;
    expect(reads).toBe(1);
    await act(async () => { model.navigate(owners.routeFor(session.data.threadContext(remoteId))!); });
    expect(badge(el)).toMatch(/Inbox, 1/);
    expect(data.owner.peek().state).toBe("connected");
    expect(t.watches().at(-1)?.named).toEqual({ fence: { page_cursor: "badge-fence" } });
    expect(t.calls("message.list").filter(human)).toHaveLength(reads);
  } finally { list.close(); session.data.retireReadOwner(); model.dispose(); }
});

it("retires the selected exact Inbox question from its terminal fact without reading it again", async () => {
  const recipient = { kind: "name", name: "human" } as const;
  const first = { ...pendingReply("ask-first", "lead", recipient, "First fenced question"), order_key: ["2026-12-13T01:00:00Z", "receipt-first"] };
  const human = (call: { command: string; args?: unknown }) => call.command === "message.list" && (call.args as { to?: string })?.to === "human";
  let el!: HTMLElement;
  let mounted!: Awaited<ReturnType<typeof fixtureModel>>;
  await act(async () => {
    mounted = await fixtureModel({ route: "inbox", realPending: true, capabilities: ["history.window"], ownerResponds: call => !human(call) });
    el = draw(mounted.model);
  });
  const { model, t } = mounted;
  try {
    const firstPage = t.request("message.list", call => human(call) && (call.args as { include_change_cursor?: boolean }).include_change_cursor === true);
    await act(async () => {
      t.push({ t: "owner", event: "restarted", owner: { state: "connected", info: {
        protocol_version: 117, instance_id: "fenced-owner", capabilities: ["history.window", "events.named_request_fence"],
      } } });
      const baseline = await firstPage;
      t.okRaw(baseline.id, { items: [first], limit: 16, filters: { reply_state: "awaiting" }, change_cursor: "first-fence" });
    });
    const published = signalArrival(() => model.pending.items.value.some(row => row.id === first.message_id) ? true : undefined);
    await published.promise;
    await act(async () => { t.push({ t: "named_requests", offer: { request: { page_cursor: "first-fence" }, fence: { position: "at", coverage: "covered" }, reset: false } }); });
    await act(async () => { model.openInboxQuestion(first.message_id); });
    expect(el.textContent).toContain(first.excerpt);
    expect(el.querySelector("textarea")).not.toBeNull();
    const receipts = t.calls("message.get").length;
    await act(async () => { t.push({ t: "named_requests", offer: { reset: false, unit_cursor: "answered-unit", changes: { gap: false, facts: [
      { recipient: "human", message_id: first.message_id, disposition: "replied" },
    ] } } }); });
    expect(el.textContent).not.toContain(first.excerpt);
    expect(el.textContent).toContain(model.t.value("panel.requestUnavailable"));
    expect(el.querySelector("textarea")).toBeNull();
    expect(t.calls("message.get")).toHaveLength(receipts);
  } finally { model.dispose(); }
});

it("real HumanInbox reread does not transiently unmount or lose the message draft", async () => {
  const { model, t, db } = await fixtureModel({ route:"inbox", realPending:true });
  try {
    db.replies = [pendingReply("stable-human", "lead", {kind:"name",name:"human"}, "Stable question"), pendingReply("claude-only", "lead", {kind:"name",name:"claude"}, "Claude-only question")];
    const el=draw(model); await act(async () => { await settle(t, db); });
    expect(model.pending.items.value.map(row => row.id)).toEqual(["stable-human"]);
    const box=el.querySelector("textarea")!; expect(box).toBeTruthy();
    expect(el.querySelector('.qlist [aria-label="You"]')?.textContent).not.toContain("Claude-only question");
    act(()=>{box.value="kept draft";box.dispatchEvent(new Event("input",{bubbles:true}));});
    // Retry reads the list again; a list hint no longer does (Studio issue 620).
    act(()=>{model.pending.retry?.();});
    expect(el.querySelector("textarea")).toBe(box);expect(box.value).toBe("kept draft");expect(el.querySelector(".qdetail .empty-state-root")).toBeNull();
    expect(el.querySelector("textarea")).toBe(box); await act(async()=>settle(t,db));
    expect(el.querySelector("textarea")).toBe(box);expect(box.value).toBe("kept draft");
  } finally {model.dispose();}
});


it("only offers team sign-out in the application panel while auth mode confirms OIDC", async () => {
  const { model } = await fixtureModel({ route: "conversation", threadId: "lead" });
  const t = model.t.value;
  const { showAuthMode, teamOidc } = await import("../../../app/auth-mode");
  const { signOut } = await import("../../../app/team-session");
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ authentication_required: true }) });
  vi.stubGlobal("fetch", fetcher);
  await showAuthMode(model.lang);
  const signOutAction = vi.fn(() => signOut(() => {}));
  const page = draw(model, {}, { confirmed: teamOidc, signOut: signOutAction });
  act(() => page.querySelector<HTMLButtonElement>("[data-settings-toggle]")!.click());
  const action = () => [...page.querySelectorAll<HTMLButtonElement>("aside button")]
    .find(button => [t("team.signOut"), t("team.retrySignOut")].includes(button.textContent ?? ""));
  expect(action()).toBeUndefined();
  fetcher.mockResolvedValue({ ok: true, json: async () => ({ authentication_required: true, team_oidc: true }) });
  await act(async () => { await showAuthMode(model.lang); });
  const button = action()!;
  expect(button.disabled).toBe(false);
  fetcher.mockResolvedValue({ ok: false, status: 503 });
  await act(async () => { button.click(); await signOutAction.mock.results[0]!.value; });
  expect(fetcher).toHaveBeenLastCalledWith("/_team/sign-out", expect.objectContaining({ method: "POST" }));
  expect(action()?.disabled).toBe(false);
  fetcher.mockResolvedValue({ ok: false, status: 401 });
  await act(async () => { await showAuthMode(model.lang); });
  expect(action()).toBeUndefined();
});

it("publishes the decoded startup record through the App owner binding", async () => {
  const { model, data, t } = await fixtureModel({ route: "inbox", settle: false });
  try {
    const el = draw(model);
    const frame = parseServerFrame(JSON.stringify({ t: "startup_stage", stage: "database", progress: {
      version: 1, instance_id: "d6bc1f07-553b-4123-a67a-d61b43bf2ffc", stage: "database_migration",
      stage_started_at_ms: 1, last_progress_at_ms: 2, interruption: "resume_committed_migrations",
      migration: { version: 85, current: 2, total: 4 }, estimated_fraction_done: .25,
    } }));
    if (!frame.ok) throw new Error("startup frame rejected");
    act(() => {
      t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.8.0", desktop: true, core_management: true, owner: { state: "unreachable" } });
      t.push({ t: "launcher_state", state: { phase: "starting", instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null } });
      t.push(frame.frame);
    });
    expect(el.querySelector<HTMLProgressElement>(".startup-plan progress")?.value).toBe(.25);
    act(() => t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.8.0", desktop: true, core_management: true, owner: connected }));
    expect(el.querySelector(".startup-progress, .startup-troubleshooting")).toBeNull();
    expect(el.querySelector(".shell")).not.toBeNull();
  } finally { model.dispose(); data.stop(); }
});

it("shows the same saved first rescue row in two views without either sending it", async () => {
  const { model, data } = await fixtureModel({ lang: "en" });
  const startupRecord = JSON.stringify({ version: 1, stage: "database", interruption: "reopen_database" });
  const clock = animationClock();
  const views = [new FakeTransport(), new FakeTransport()].map(transport => ({ transport, el: document.createElement("div") }));
  try {
    for (const { transport, el } of views) {
      document.body.appendChild(el);
      act(() => render(<AppRescueConversation main={model} session="rescue" thread="lead" transport={transport} />, el, clock.scheduler));
      const db = fixtureDb();
      db.history.lead = [{ node_id: "seed", kind: "user", excerpt: startupRecord, provenance: { sender: { kind: "human" } } }];
      await act(async () => {
        transport.open();
        transport.push({ t: "hello", enrolled_owner: null, bridge_version: "0.9.1", owner: { state: "connected", info: { protocol_version: 85, instance_id: "i1", operation_epoch: "epoch-1", capabilities: ["history.window", "live.text"] } } });
        await settle(transport, db);
      });
    }
    await act(() => vi.dynamicImportSettled());
    for (const { el } of views) expect(el.querySelector('[data-node="seed"]')?.textContent).toContain(startupRecord);
    const first = views[0]!;
    await act(async () => first.transport.push({ t: "live", thread_id: "lead", attempt_id: "a1", gap: false,
      deltas: [{ offset: 0, reasoning: false, text: "Rescue live frame" }] }));
    expect(first.el.textContent).not.toContain("Rescue live frame");
    expect(clock.pending).toBe(1);
    await act(async () => clock.deliver());
    expect(first.el.textContent).toContain("Rescue live frame");
    expect(views[1]!.el.textContent).not.toContain("Rescue live frame");
    for (const { transport } of views) expect(transport.calls("message.send")).toHaveLength(0);
    const box = first.el.querySelector("textarea")!;
    act(() => { box.value = "My own question"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => first.el.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    expect(first.transport.calls("message.send")).toHaveLength(1);
    expect(first.transport.calls("message.send")[0]?.args).toMatchObject({ thread_id: "lead", text: "My own question" });
    expect(views[1]!.transport.calls("message.send")).toHaveLength(0);
  } finally {
    for (const { el } of views) { act(() => render(null, el)); el.remove(); }
    model.dispose(); data.stop();
  }
});
