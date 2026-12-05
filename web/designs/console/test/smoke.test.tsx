import { createGuidePreference } from "../../../app/guide-preference";
import { backToConnections, connectionButton, connectionRowButton, openConnection } from "./connection-navigation";
import { StudioStorage } from "../screens/StudioStorage";
import { animationClock } from "../../../test-support/animation-clock";
import { waitForCondition } from "../../../test-support/wait-for-condition.mjs";
import { Conversation as RescueConversation, RescueChat } from "../screens/RescueChat";
import { parseServerFrame } from "../../../data/src/protocol";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { ANALYTICS_NOW, analyticsPeriodFixture } from "../../../ui-core/test/analytics-period-fixture";
import { namedInput, selectProvider } from "./setup-controls";
import { pendingReply } from "../../../data/test/harness";
import type { Signal } from "@preact/signals-core";
// @vitest-environment happy-dom
// One smoke test per view on the shared fixture, through the real components.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { options, render } from "preact";
import { OverlayHost } from "../system/components/OverlayHost";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WindowOwner } from "../../../ui-core/test/window-owner";
import { fixtureCompaction, fixtureDb, fixtureModel, fixturePendingAdapter, usageItem, usagePage } from "../../../ui-core/test/fixture";
import { ShellboyData, type ServerFrame } from "../../../data/src";
import { connected, details, FakeTransport, settle, summary } from "../../../data/test/harness";
import { AppModel, formatBytes, noPending, parseRoute, translator, type AnalyticsSection, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { Conversation } from "../screens/Conversation";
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

function draw(model: AppModel, prefs: Partial<Prefs> = {}, teamSession?: DesignContext["teamSession"], setGuideEnabled?: DesignContext["setGuideEnabled"], readGuideServeLine?: DesignContext["readGuideServeLine"]) {
  const value = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 }, ...prefs });
  const context: DesignContext = {
    model,
    designs: DESIGNS,
    prefs: value,
    ...(teamSession ? { teamSession } : {}),
    ...(setGuideEnabled ? { setGuideEnabled } : {}),
    ...(readGuideServeLine ? { readGuideServeLine } : {}),
    setPrefs(change) {
      value.value = { ...value.value, ...change };
      model.lang.value = value.value.lang;
    },
    submitToken: async () => true,
  };
  host = document.createElement("div");
  document.body.append(host);
  act(() => render(<App context={context} />, host!));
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
          ? { ok: false, code: "invalid_argument", message: "That move would create a cycle" }
          : { ok: true, result: { ...db.details[args.thread_id], parent_thread_id: args.parent_thread_id } };
      };
    },
  });
  try {
    const el = draw(model);
    const link = (id: string) => el.querySelector(`#thread-sidebar a[href="#/conversation/${id}"]`)?.closest('[role="treeitem"]') ?? null;
    const button = (label: string, scope: ParentNode = el) => {
      const item = [...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
      expect(item, label).toBeDefined();
      act(() => item!.click());
    };
    const openPicker = () => {
      act(() => el.querySelector<HTMLButtonElement>('[data-conversation-header] button[aria-haspopup="menu"]')!.click());
      button("Set parent", document);
    };
    const alerts = () => el.querySelector("dialog[data-picker-sheet][open]")!;
    const pick = (candidate: string) => {
      openPicker();
      const dialog = alerts();
      button(candidate, dialog);
      button("Choose", dialog);
      expect(alerts()).toBe(dialog);
    };
    const moves = () => t.calls().filter(call => call.command === "thread.set").map(call => call.args);
    expect(link("lead")?.getAttribute("aria-level")).toBe("1");
    pick("Destination parent");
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

    pick("Review query path");
    button("Move", el.querySelector("dialog[data-picker-sheet][open]")!);
    await act(async () => settle(t, db));
    expect(moves().at(-1)).toEqual({ thread_id: "lead", parent_thread_id: "child" });
    expect(alerts()?.querySelector('[role="alert"]')?.textContent).toContain("That move would create a cycle");
    expect(link("lead")?.getAttribute("aria-level")).toBe("2");
    button("Cancel", alerts());

    // Close before the owner replies, both with and without a newer picker.
    for (const reopen of [false, true]) {
      pick("Review query path");
      button("Move", alerts());
      button("Cancel", alerts());
      if (reopen) openPicker();
      await act(async () => settle(t, db));
      expect(alerts()?.querySelector('[role="alert"]') ?? null).toBeNull();
      expect([...(alerts()?.querySelectorAll("button") ?? [])].some(b => b.textContent?.trim() === "Review query path")).toBe(reopen);
    }
  } finally { model.dispose(); data.stop(); }
});

describe("Desktop navigation", () => {
  it("moves desktop Quit from the status footer to a confirmation in Core settings", async () => {
    const { model, t, data } = await fixtureModel({ route: "inbox" });
    try {
      t.push({ t: "hello", bridge_version: "0.0.1", desktop: true, data_dir: "/temp/owner-a",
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
      act(() => quitButton(el)!.click());
      const dialog = () => el.querySelector('[role="alertdialog"]')!;
      expect(dialog().textContent).toContain(model.t.value("launcher.exitScope"));
      expect(sent()).toEqual([]);
      act(() => button(dialog(), model.t.value("core.cancel"))!.click());
      expect(dialog()).toBeNull();
      expect(sent()).toEqual([]);
      act(() => quitButton(el)!.click());
      act(() => quitButton(dialog())!.click());
      expect(sent()).toEqual([{ t: "launcher", action: "exit" }]);
    } finally { model.dispose(); data.stop(); }
  });

  it("keeps the desktop Thread sidebar in Settings and opens the selected Conversation", async () => {
    const { model, t, db, data } = await fixtureModel({ route: "analytics" });
    const previousUrl = location.href;
    history.replaceState(null, "", "#/settings/general");
    const applyHash = () => model.applyRoute(parseRoute(location.hash));
    addEventListener("hashchange", applyHash);
    try {
      const el = draw(model);
      Object.defineProperty(el.querySelector(".app"), "clientWidth", { configurable: true, value: 1300 });
      const sidebar = el.querySelector("#thread-sidebar");
      expect(sidebar).not.toBeNull();
      await act(async () => {
        model.applyRoute({ view: "settings", section: "general" });
        await settle(t, db);
      });
      expect(el.querySelector("#thread-sidebar")).toBe(sidebar);
      expect(el.querySelector(".main > .top .crumb")?.textContent).toBe("Settings");
      expect(el.querySelector('.main .view .subview-nav a[href="#/settings/general"]')).not.toBeNull();
      expect(el.querySelector(".main .tabbar")).not.toBeNull();
      const link = sidebar!.querySelector<HTMLAnchorElement>('a[id^="thread-link-sidebar-"][href="#/conversation/lead"]')!;
      expect(link).toBeTruthy();
      await act(async () => {
        const changed = new Promise<void>(resolve => addEventListener("hashchange", () => resolve(), { once: true }));
        link.click();
        await changed;
        await settle(t, db);
      });
      expect(location.hash).toBe("#/conversation/lead");
      expect(model.route.value).toMatchObject({ view: "conversation", threadId: "lead" });
      expect(el.querySelector(".view .subview-nav")).toBeNull();
      expect(el.querySelector("#thread-sidebar")).toBe(sidebar);
    } finally {
      removeEventListener("hashchange", applyHash);
      history.replaceState(null, "", previousUrl);
      model.dispose(); data.stop();
    }
  });

  it("toggles the rail and keeps named, titled destinations", async () => {
    const { model } = await fixtureModel();
    const el = draw(model);
    const toggle = () => el.querySelector<HTMLButtonElement>(".shell-footer-left .shell-toggle")!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(toggle().querySelector(".shell-toggle-strip")?.classList.contains("filled")).toBe(true);
    expect(el.querySelector(".side-header .brand-logo")).not.toBeNull();
    expect(el.querySelector(".nav-toggle")).toBeNull();
    expect(el.querySelector(".menu")).not.toBeNull();
    const navGlyphs = [...el.querySelectorAll(".side nav .nav-item .i")].map(icon => icon.innerHTML);
    act(() => toggle().click());
    expect(el.querySelector(".shell")?.classList.contains("nav-collapsed")).toBe(true);
    expect(toggle().getAttribute("aria-label")).toBe("Expand navigation");
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(toggle().querySelector(".shell-toggle-strip")?.classList.contains("filled")).toBe(false);
    expect([...el.querySelectorAll(".side nav .nav-item .i")].map(icon => icon.innerHTML)).toEqual(navGlyphs);
    for (const link of el.querySelectorAll(".side nav a")) {
      expect(link.getAttribute("aria-label")).toBeTruthy();
      expect(link.getAttribute("title")).toBe(link.getAttribute("aria-label"));
    }
    act(() => toggle().click());
    expect(el.querySelector(".shell")?.classList.contains("nav-collapsed")).toBe(false);
    model.dispose();
  });

  it("anchors the right footer toggle to the rail tab column and keeps counts on rail icons", async () => {
    const { model } = await fixtureModel({ route: "conversation" });
    const el = draw(model);
    Object.defineProperty(el.querySelector(".app"), "clientWidth", { configurable: true, value: 1300 });
    const panel = el.querySelector<HTMLElement>(".details")!;
    const toggle = () => panel.querySelector<HTMLButtonElement>(".shell-footer-right .shell-toggle")!;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(panel.querySelector(".panel-tabs-rail")).toBeNull();
    const openCounts = [...panel.querySelectorAll(".panel-tab-count")].map(node => text(node));
    act(() => toggle().click());
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(panel.hasAttribute("data-panel-rail")).toBe(true);
    expect(panel.querySelectorAll(".panel-tabs-rail").length).toBe(1);
    expect([...panel.querySelectorAll(".panel-tab-count")].map(node => text(node))).toEqual(openCounts);
    expect(toggle().querySelector(".shell-toggle-strip.filled")).toBeNull();
    act(() => toggle().click());
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    model.dispose();
  });
});

describe("Thread model picker", () => {
  it("opens from the composer model and effort chip and explains when changes apply", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["history.window", "thread.settings"] });
    const el = draw(model);
    const button = [...el.querySelectorAll<HTMLButtonElement>(".composer-row button")].find((b) => text(b).includes("example-model"))!;
    button.focus();
    act(() => button.click());
    expect(document.activeElement).toBe(el.querySelector('input[aria-label="Search models or enter an ID"]'));
    await act(async () => { await settle(t, db); });
    expect(el.querySelector('[role="dialog"]')?.textContent).toContain("next request");
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Search models or enter an ID"]')).not.toBeNull();
    const other = [...el.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((item) => text(item) === "Other")!;
    act(() => other.click());
    expect(el.querySelector<HTMLInputElement>('input[aria-label="Other"]')).not.toBeNull();
    model.dispose();
  });
});

it("keeps the context disclosure before the first measurement and after summarizing", async () => {
  const { model, t, db } = await fixtureModel({ configure(db) {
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
  expect(model.panelTab.value).toBe('info');
});

describe("App request and guide", () => {
  it("requires review before sending the full request and shows guidance", async () => {
    const { model, t } = await fixtureModel({ route: "apps" });
    const el = draw(model);
    expect(text(el)).toContain("AGENTS.md");
    act(() => [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b) === "New app")!.click());
    const section = [...el.querySelectorAll("section")].find((node) => text(node).includes("Create an app"))!;
    act(() => [...section.querySelectorAll<HTMLButtonElement>("button")].find((b) => text(b) === "Enter another folder")!.click());
    const request = section.querySelector("textarea")!;
    const cwd = section.querySelectorAll("input")[1]!;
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
    expect(preview.value).toContain("$SHELLBOY_DATA_DIR/studio/agent-guide.md");
    expect(preview.value).toContain("Make a board");
    expect(t.calls("thread.create")).toHaveLength(0);
    model.dispose();
  });
});

describe("Conversation right-panel activity", () => {
  it("shows nonempty activity sections in the right panel and removes them on a hint", async () => {
    const { model, t, db } = await fixtureModel();
    db.work.lead = [
      { kind: "shell", id: "exec-1", execution_id: "exec-1", thread_id: "lead", run_id: "run-1", state: "running" },
      { kind: "message", id: "m", message_id: "m", thread_id: "lead", state: "held" },
    ];
    db.bodies.m = "Please review";
    db.shells.lead = [{ execution_id: "exec-1", state: "running", command_excerpt: "test command" }];
    const el = draw(model);
    act(() => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
    await act(async () => settle(t, db));
    const sidebar = el.querySelector(".details")!;
    const headings = [...sidebar.querySelectorAll("#panel-page-work h3")].map(node => text(node).replace(/\d+$/, ""));
    expect(headings).toEqual(["Running", "Waiting for history", "Services", "Schedules", "Context commands"]);
    expect(text(sidebar)).not.toContain("This also stops this Run’s shells.");
    expect(text(sidebar)).toContain("test command");
    expect(text(sidebar)).toContain("Please review");
    db.work.lead = [];
    act(() => t.push({ t: "changed", config_changed: false, thread_ids: ["lead"], list: false }));
    await act(async () => settle(t, db));
    expect(el.querySelectorAll("#panel-page-work [data-panel-row-id]")).toHaveLength(0);
    expect([...el.querySelectorAll("#panel-page-work h3")].map(node => text(node).replace(/\d+$/, ""))).toEqual(["Running", "Waiting for history", "Services", "Schedules", "Context commands"]);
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
      const list = [...Array.from({ length: 50 }, (_, i) => summary(`first-${i}`)), { ...db.threads.lead!, activity: "completed" }];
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
      await act(async () => { const more = model.data.loadMoreThreads(); await settle(t, db); await more; });
      const footer = () => el.querySelector(".conversation-status")?.textContent;
      const mark = () => [...el.querySelectorAll('[data-sidebar-row]')].find(row => row.querySelector('a[href*="lead"]'))?.querySelector('[data-status]')?.getAttribute('data-status');
      expect(footer()).toBe("");
      expect(el.querySelector('.conversation-status [data-status="idle"]')?.getAttribute("aria-label")).toBe("No activity");
      expect(el.querySelector('[data-conversation-header] [data-status="idle"]')?.textContent).toBe("");
      expect(mark()).toBe("idle");
      for (const [activity, count, status] of [["awaiting_model", 0, "running"], ["tools", 0, "running"], ["completed", 1, "awaiting"], ["completed", 0, "idle"]] as const) {
        db.threads.lead = summary("lead", { ...db.threads.lead, activity, awaiting_named_count: count });
        await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }); await settle(t, db); });
        expect(mark()).toBe(status);
        if (status === "running") expect(footer()).not.toContain(model.t.value("status.completed"));
        else if (status === "awaiting") expect(footer()).toContain(model.t.value("status.awaiting"));
        else expect(footer()).toBe("");
        expect(el.querySelector("[data-conversation-header] [data-status]")?.getAttribute("data-status")).toBe(status);
      }
      for (const [activity, label] of [["recovery", "Recovery wait"], ["failed", "Failed"]] as const) {
        db.threads.lead = summary("lead", { ...db.threads.lead, activity, awaiting_named_count: 0 });
        await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }); await settle(t, db); });
        const status = el.querySelector(".conversation-status")!;
        expect(status.textContent).toContain(label);
        expect(status.querySelector(".character-status")?.getAttribute("src")).toBe(characterAssets.error);
      }
    } finally { model.dispose(); }
  });

  it.each(['running', 'completed'] as const)('renders one authoritative conversation status in the accepted window (%s)', async status => {
    const owner = new WindowOwner(7);
    const { model } = await fixtureModel({ capabilities: ['history.window'], configure: db => {
      const base = db.answer.bind(db);
      db.threads.lead = { ...db.threads.lead!, state: status };
      db.answer = call => call.command === 'history.window' ? owner.answer(call) : base(call);
    } });
    const el = draw(model);
    await act(async () => flushPromises());
    const statuses = [...el.querySelectorAll('.conversation-status')];
    expect(statuses).toHaveLength(1);
    expect(statuses[0]!.hasAttribute('role')).toBe(false);
    expect(el.querySelector('[data-conversation-announcement][role="status"][aria-live="polite"]')?.textContent).toBeTruthy();
    model.dispose();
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
    const el = draw(model);
    expect(model.longReader.value).toBeTruthy();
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
    expect(el.querySelector(".convo > .conversation-status")?.textContent).toContain("Running");
    expect(box.querySelector(".conversation-status")).toBeNull();
    expect(el.querySelectorAll(".conversation-status")).toHaveLength(1);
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

describe("Conversation", () => {
  it("shows the Thread, its steps and measured context, and hides bookkeeping", async () => {
    const { model } = await fixtureModel({configure(db){
      // This control asserts the public history execution metadata, not a shell-map join.
      db.history.lead=(db.history.lead as import('../../../data/src/protocol').HistoryItem[]).map(node=>({...node,executions:node.executions?.map(execution=>execution.execution_id==='exec-1'?{...execution,exit_code:0}:execution)}));
    }});
    const el = draw(model);
    expect(text(el)).toContain("Improve history search");
    expect(text(el)).not.toContain("cargo test history::search");
    await act(async () => {
      const row=model.conversation.value.find(row=>row.type==='steps')!;
      model.openToolGroups.value=new Set([row.id]);
      if(row.type==='steps')model.toolStepChoices.value=new Map(row.steps.map(step=>[step.executionId,true]));
      const group=el.querySelector<HTMLDetailsElement>('[data-work-group]');if(group){group.open=true;group.dispatchEvent(new Event('toggle'));}
      await flushPromises();
    });
    expect(el.querySelector("[data-work-group] .work-element-row")).toBeTruthy();
    expect(text(el)).toContain("cargo test history::search");
    expect(text(el)).toContain("exited");
    const exitedExecution=[...el.querySelectorAll('[data-execution-id]')].find(row=>row.textContent?.includes('cargo test history::search'));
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
    expect(el.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Analytics");
    expect(el.querySelector('#panel-page-info:not([hidden])')).not.toBeNull();
    expect(text(el)).not.toContain("Shellboy event v1");
    expect(el.querySelector('.st[data-status="running"]')).toBeTruthy();
  });
  it.each([
    { threshold: 180000, state: "normal", amounts: "41.2 K / 180 K" },
    { threshold: 0, state: "disabled", amounts: "41.2 K / off" },
    { threshold: undefined, state: "unknown", amounts: undefined },
  ] as const)("shares owner context facts between the tooltip and name: $state", async ({ threshold, state, amounts }) => {
    const { model } = await fixtureModel({ configure(db) {
      for (const row of Object.values(db.details)) row.effective_auto_compact_at = threshold;
    } });
    const el = draw(model);
    const ring = el.querySelector('.composer-row .context-ring')?.closest('button')!;
    const name = ring.getAttribute("aria-label")!;
    expect(ring.getAttribute("title")).toBeNull();
    expect(ring.parentElement?.querySelector('[popover]')?.textContent).toBe(name);
    expect(name).toContain(model.t.value(`context.state.${state}`));
    if (amounts) expect(name).toContain(amounts);
    else expect(name).not.toMatch(/\d/);
  });
  it("offers Stop only with an open Run, and the composer needs a connection", async () => {
    const { model, t } = await fixtureModel();
    const el = draw(model);
    expect(el.querySelector('button[aria-label="Running actions"]')).toBeTruthy();
    act(() => t.drop());
    const send = el.querySelector<HTMLButtonElement>(".composer-root .btn-primary")!;
    expect(send.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(send.getAttribute("aria-describedby")!)?.textContent).toBe(model.t.value("activity.actionDisconnected"));
  });
  it("shows recovery with the owner's words and a Retry", async () => {
    const { model, t, db } = await fixtureModel();
    const el = draw(model);
    await act(async () => {
      model.openThread("broken");
      await (await import("../../../data/test/harness")).settle(t, db);
    });
    const notice = el.querySelector(".dock .notice")!;
    const diagnostic = notice.querySelector("[data-owner-diagnostic]")!;
    expect(text(diagnostic)).toContain("provider: connection interrupted");
    expect(text(diagnostic)).toContain("Choose an action");
    expect([...el.querySelectorAll("button")].filter(button => text(button).trim() === "Retry").map(button => notice.contains(button))).toEqual([true]);
  });
  it("loads Thread totals only in a visible Analytics observation, including reopening", async () => {
    const observers = new Map<Element, ResizeObserverCallback>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly notify: ResizeObserverCallback) {}
      observe(target: Element) { observers.set(target, this.notify); }
      unobserve(target: Element) { observers.delete(target); }
      disconnect() { for (const [target, notify] of observers) if (notify === this.notify) observers.delete(target); }
    });
    const { model, t, db } = await fixtureModel();
    const el = draw(model);
    const panel = el.querySelector<HTMLElement>("[data-panel-root]")!;
    const info = () => el.querySelector("[data-panel-info]")?.textContent ?? "";
    const reveal = (shown: boolean) => act(() => {
      panel.style.display = shown ? "block" : "none";
      observers.get(panel)!([], {} as ResizeObserver);
    });
    expect(t.calls("usage.get")).toHaveLength(0);
    act(() => model.setPanelTab("info"));
    reveal(false);
    expect(t.calls("usage.get")).toHaveLength(0);
    reveal(true);
    expect(info()).toContain("Reading");
    expect(info()).not.toContain("Owner doesn't report this");
    await act(async () => { await settle(t, db); });
    expect(t.calls("usage.get").map(call => call.args)).toEqual([{ thread_id: "lead" }]);
    expect(info()).toContain("75%");
    await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
    expect(t.calls("usage.get")).toHaveLength(2);
    reveal(false);
    expect(info()).not.toContain("75%");
    await act(async () => { t.push({ t: "resync" }); await settle(t, db); });
    expect(t.calls("usage.get")).toHaveLength(2);
    reveal(true);
    expect(info()).not.toContain("75%");
    const pending = t.calls("usage.get").at(-1)!;
    act(() => { model.setPanelTab("work"); });
    expect(t.cancels()).toContain(pending.id);
    await act(async () => { await settle(t, db); });
    expect(info()).not.toContain("75%");
    expect(t.calls("usage.get")).toHaveLength(3);
  });
  it("edits and resets only the selected Thread setting, then waits for hint readback before Undo", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.settings"], configure(db) {
      Object.assign(db.details.lead!, { spill: false, effective_spill: false, auto_compact_at: null, effective_auto_compact_at: 200000 });
    } });
    const el = draw(model);
    act(() => model.setPanelTab("settings"));
    const row = (key: string) => el.querySelector<HTMLElement>(`[data-setting-id="thread.${key}"]`)!;
    const button = (key: string, label: string) => [...row(key).querySelectorAll("button")].find(x => x.textContent === label)!;
    expect(row("auto_compact_at").textContent).toContain("200000Default");
    expect(row("cwd").textContent).not.toContain("Default");
    expect(row("spill").textContent).toContain("OffSet for this Thread");
    act(() => button("cwd", "Change").click());
    const input = row("cwd").querySelector("input")!;
    expect(document.activeElement).toBe(input);
    act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.activeElement).toBe(button("cwd", "Change"));
    expect(t.calls("thread.set")).toHaveLength(0);
    act(() => button("spill", "Reset to default").click());
    const call = t.calls("thread.set").at(-1)!;
    expect(call.args).toEqual({ thread_id: "lead", spill: "" });
    const reads = t.calls("thread.get").length;
    await act(async () => { t.ok(call.id, { ...db.details.lead, spill: null, effective_spill: true }); });
    expect(row("spill").textContent).toContain("OffSet for this Thread");
    expect(button("spill", "Undo")).toBeUndefined();
    expect(t.calls("thread.get")).toHaveLength(reads);
    db.answered.add(call.id);
    db.details.lead = { ...db.details.lead!, spill: null, effective_spill: true };
    await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
    expect(row("spill").textContent).toContain("OnDefault");
    act(() => button("spill", "Undo").click());
    expect(t.calls("thread.set").at(-1)?.args).toEqual({ thread_id: "lead", spill: "off" });
  });
  it("explains when an AGENTS change takes effect after readback", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.settings"] });
    const el = draw(model);
    act(() => model.setPanelTab("settings"));
    const row = el.querySelector('[data-setting-id="thread.agents"]')!;
    const button = (label: string) => [...row.querySelectorAll("button")].find(b => b.textContent === label)!;
    act(() => button("Change").click());
    const input = row.querySelector("input")!;
    act(() => { input.value = "/fixture/new-agents.md"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    act(() => button("Save").click());
    const call = t.calls("thread.set").at(-1)!;
    expect(call.args).toEqual({ thread_id: "lead", agents: "/fixture/new-agents.md" });
    const saved = { ...db.details.lead!, agents_path: "/fixture/new-agents.md" };
    db.answered.add(call.id);
    await act(async () => { t.ok(call.id, saved); });
    db.details.lead = saved;
    await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
    expect(text(row)).toContain("Applies on the next new Turn");
    expect(text(row)).not.toContain("Applies now");
  });

  it("closes an untouched title editor without writing the display title", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["thread.settings"] });
    const el = draw(model);
    act(() => model.setPanelTab("settings"));
    const row = el.querySelector<HTMLElement>('[data-setting-id="thread.title"]')!;
    act(() => row.querySelector("button")!.click());
    const editor = el.querySelector('dialog[open]')!;
    expect(editor.querySelector("input")?.value).toBe(model.details.value?.title);
    await act(async () => { editor.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
    expect(el.querySelector('dialog[open] input')).toBeNull();
    expect(t.calls("thread.set")).toHaveLength(0);
  });

  it("closes untouched inherited threshold and spill editors without creating overrides", async () => {
    const { model, t } = await fixtureModel({ capabilities: ["thread.settings"], configure(db) {
      db.details.lead = { ...db.details.lead!, auto_compact_at: null, effective_auto_compact_at: 200000,
        spill: null, effective_spill: true };
    } });
    const el = draw(model);
    act(() => model.setPanelTab("settings"));
    for (const [key, prefill] of [["auto_compact_at", "200000"], ["spill", "on"]] as const) {
      const row = el.querySelector<HTMLElement>(`[data-setting-id="thread.${key}"]`)!;
      const action = (name: string) => [...row.querySelectorAll("button")].find(button => button.textContent === name)!;
      act(() => action("Change").click());
      expect(row.querySelector<HTMLInputElement | HTMLSelectElement>("input, select")?.value).toBe(prefill);
      await act(async () => { action("Save").click(); });
      expect(row.querySelector("input, select")).toBeNull();
      expect(row.textContent).toContain("Default");
    }
    expect(t.calls("thread.set")).toHaveLength(0);
  });

  it("clears an unreadable output override without calling it unset or offering a guessed Undo", async () => {
    const { model, t, db } = await fixtureModel({ capabilities: ["thread.settings"], configure(db) {
      db.details.lead = { ...db.details.lead!, max_tokens: Number.MAX_SAFE_INTEGER + 1 };
    } });
    const el = draw(model);
    act(() => model.setPanelTab("settings"));
    const row = () => el.querySelector<HTMLElement>('[data-setting-id="thread.max_tokens"]')!;
    expect(row().textContent).toContain(model.t.value("common.notReadable"));
    expect(row().textContent).toContain("Set for this Thread");
    expect(row().textContent).not.toContain("Not set");
    act(() => [...row().querySelectorAll("button")].find(b => b.textContent === "Reset to default")!.click());
    const call = t.calls("thread.set").at(-1)!;
    expect(call.args).toEqual({ thread_id: "lead", max_tokens: "" });
    const readback = { ...db.details.lead!, max_tokens: null, effective_max_tokens: 32768 };
    db.answered.add(call.id);
    await act(async () => { t.ok(call.id, readback); });
    expect(row().textContent).toContain("Set for this Thread");
    db.details.lead = readback;
    await act(async () => { t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); await settle(t, db); });
    expect(row().textContent).toContain("32768Default");
    expect(row().textContent).not.toContain("Undo");
  });
  it("keeps an unfilled context disclosure without reporting usage when the owner has no measurement", async () => {
    const { model, t, db } = await fixtureModel();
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

describe("Awaiting you", () => {
  it("renders synthetic legacy 17+ without fabricating an oldest age", async () => {
    const pending = fixturePendingAdapter([{ id: "legacy", threadId: "lead", question: "Synthetic legacy question", askedAt: undefined }]);
    const { model, t, db } = await fixtureModel({ route: "inbox", pending, configure(db) {
      db.threads.lead = summary("lead", { awaiting_named_count: 17, awaiting_named_count_exact: false });
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    expect(text(el)).toContain("t-lead (17+)");
    expect(text(el)).toContain("Synthetic legacy question");
    expect(el.querySelector(".qitem")?.textContent).not.toMatch(/ago|minute|hour/);
  });
  it("renders questions from the fixture adapter and sends the answer through it", async () => {
    const pending = fixturePendingAdapter();
    const { model, t, db } = await fixtureModel({ route: "inbox", pending });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    expect(el.querySelectorAll(".qitem").length).toBe(2);
    expect(el.querySelector(".nav .count")?.textContent).toBe("2");
    expect(el.querySelector(".q .question-card-text")?.textContent).toBe("Should this go to company A or B?");
    const box = el.querySelector("textarea")!;
    act(() => {
      box.value = "Company A";
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => el.querySelector<HTMLButtonElement>(".q .btn-primary")!.click());
    expect(pending.answers).toEqual([["q1", "Company A"]]);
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
  it("settings lists Console, Light and Terminal and changes the theme preference", async () => {
    const { model } = await fixtureModel();
    const el = draw(model);
    act(() => el.querySelector<HTMLButtonElement>('.top .right .btn[data-settings-toggle]')!.click());
    const buttons = [...el.querySelectorAll<HTMLButtonElement>(".panel .btn")];
    expect(buttons.map(text)).toEqual(expect.arrayContaining(["Console", "Light", "Terminal", "English", "日本語"]));
    act(() => buttons.find((b) => text(b) === "Light")!.click());
    expect(el.querySelector('.panel .btn[aria-pressed="true"]')?.textContent).toBe("Light");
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
  it("names the owner being down", async () => {
    const { model, t } = await fixtureModel();
    const el = draw(model);
    act(() => t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }));
    expect(text(el)).toContain("Shellboy isn't reachable");
  });
  it("shows a token prompt when the bridge keeps refusing the browser", async () => {
    const { model, t } = await fixtureModel();
    const el = draw(model);
    act(() => {
      t.drop();
      t.handlers!.onClose();
    });
    expect(text(el)).toContain("Connect to the bridge");
    expect(el.querySelector('input[type="password"]')).toBeTruthy();
  });
});

describe("Recorded usage (#118)", () => {
  const group = (key: string, input = 100) => usageItem(key, { input, cached: 40, output: 3, count: 1 });
  const choose = (el: HTMLElement, label: string) => Array.from(el.querySelectorAll("button")).find(b => b.textContent === label);
  async function byThread(items: ReturnType<typeof usageItem>[]) {
    const r = await fixtureModel({ route: "analytics", section: "threads", configure(db) {
      const orig = db.answer.bind(db);
      db.answer = c => c.command === "usage.get" ? { ok: true, result: (c.args as { group_by?: string }).group_by === "model"
        ? usagePage([group("historical-model", 100)]) : usagePage(items) } : orig(c);
    } });
    const el = draw(r.model);
    act(() => choose(el, "Detailed usage table")!.click());
    return { ...r, el };
  }
  const dispose = (r: Awaited<ReturnType<typeof fixtureModel>>) => { r.model.dispose(); r.data.stop(); };
  it("opens a selected Thread's historical model totals with the existing owner read", async () => {
    const r = await byThread([group("lead")]);
    try {
      expect(r.t.calls("usage.get").some(c => (c.args as { group_by?: string }).group_by === "model")).toBe(false);
      expect(choose(r.el, "Show models")).toBeDefined();
      act(() => choose(r.el, "Show models")!.click());
      await act(async () => { await settle(r.t, r.db); });
      expect(text(r.el)).toContain("historical-model");
      expect(r.t.calls("usage.get").at(-1)?.args).toMatchObject({ thread_id: "lead", group_by: "model" });
    } finally { dispose(r); }
  });
  async function info(missingUsage = false) {
    const r = await fixtureModel({ configure(db) {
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
    await act(async () => { r.model.setPanelTab("info"); el.querySelector<HTMLElement>("[data-panel-root]")!.style.display = "block"; notify([], {} as ResizeObserver); });
    await act(async () => { await settle(r.t, r.db); });
    return { ...r, panel: el.querySelector("[data-panel-info]")! };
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
      const term = [...thread.panel.querySelectorAll('dt')].find(dt => text(dt) === t("series.cacheRate"));
      const value = term?.nextElementSibling;
      expect(value).toBeDefined();
      expect(text(value!)).toContain(t("usage.excludedOne"));
      expect(text(value!)).not.toMatch(/\d\s*%/);
    } finally { dispose(thread); }
  });
  it("shows separate summary tokens in both Thread Info and By Thread", async () => {
    const r = await info();
    try { expect(r.panel).not.toBeNull(); expect(text(r.panel)).toContain("Summary tokens"); expect(text(r.panel)).toContain("71"); } finally { dispose(r); }
    const t = await byThread([usageItem("lead", { input: 100, cached: 40, output: 3, compactions: 1, summary: [71, 16, 8] })]);
    try { expect(text(t.el.querySelector("tbody tr")!)).toContain("71"); } finally { dispose(t); }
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
        if (section === "threads") act(() => choose(el, "Detailed usage table")!.click());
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
      act(() => choose(el, "Detailed usage table")!.click());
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
    const r = await byThread(Array.from({ length: 26 }, (_, i) => group(`thread-${String(i).padStart(2, "0")}`, 200 - i)));
    try {
      expect(r.el.querySelectorAll("tbody tr")).toHaveLength(25);
      const before = r.t.calls("usage.get").length;
      expect(choose(r.el, "Show more usage rows")).toBeDefined();
      act(() => choose(r.el, "Show more usage rows")!.click());
      expect(r.el.querySelectorAll("tbody tr")).toHaveLength(26);
      expect(r.t.calls("usage.get")).toHaveLength(before);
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
        return found && [...found.children].slice(1).map(text);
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
        return row?.children[column]?.textContent;
      };
      expect(threadTokens()).toBe("1,020");
      await click(days);
      expect(threadTokens()).toBe("799,020");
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
      setPrefs(change) { prefs.value = { ...prefs.value, ...change }; },
      submitToken: async () => true,
    };
    host = document.createElement("div"); document.body.append(host);
    act(() => render(<AnalyticsScreen context={context} />, host!));
    try {
      const disclosure = [...host.querySelectorAll<HTMLDetailsElement>(".subview-main details")]
        .find(node => node.querySelector("summary")?.textContent === model.t.value("weights.adjust"));
      expect(disclosure).toBeDefined();
      expect(disclosure?.open).toBe(false);
      expect(host.querySelector("figure.chart-figure")).not.toBeNull();
      act(() => disclosure!.querySelector("summary")!.click());
      expect(disclosure?.open).toBe(true);
      const cachedLabel = [...disclosure!.querySelectorAll("label")]
        .find(label => label.textContent === model.t.value("weights.n"));
      const cached = cachedLabel?.querySelector<HTMLInputElement>("input")
        ?? (cachedLabel?.htmlFor ? disclosure!.querySelector<HTMLInputElement>(`#${CSS.escape(cachedLabel.htmlFor)}`) : null);
      expect(cached).not.toBeNull();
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
  it("shows LoadingRows in both Storage sections before their first reads return", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    try {
      model.applyRoute({ view: "analytics", section: "storage" });
      const el = draw(model);
      const sections = [...el.querySelectorAll(".subview-main section")].slice(0, 2);
      expect(sections).toHaveLength(2);
      for (const section of sections) expect(section.querySelector('.loadrows[role="status"]')).toBeTruthy();
      const refresh = el.querySelector<HTMLButtonElement>("button[aria-label]");
      expect(refresh?.getAttribute("aria-label")).toBeTruthy();
      await act(async () => { await settle(t, db); });
      for (const section of sections) expect(section.querySelector(".loadrows")).toBeNull();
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
  it("Storage offers no destructive action, and explains why", async () => {
    const { el, t, db } = await open("storage");
    await act(async () => {
      await settle(t, db);
    });
    const body = text(el);
    for (const phrase of ["no preview", "needs the owner stopped", "no bounded read of storage by Thread", "3.7 GiB"]) expect(body, phrase).toContain(phrase);
    const buttons = [...el.querySelectorAll("button")].map((b) => text(b).toLowerCase());
    for (const word of ["collect", "vacuum", "prune", "delete"]) expect(buttons.some((b) => b.includes(word)), word).toBe(false);
  });
  it("Index says recreating costs money", async () => {
    const { el, t, db } = await open("index");
    await act(async () => {
      await settle(t, db);
    });
    expect(text(el)).toContain("Recreating an index costs money");
    expect(text(el)).toContain("mock-embed");
  });
  it("Memory shows cache limits and localized missing values when a value is unavailable", async () => {
    const { el, t, db } = await open("memory");
    await act(async () => {
      await settle(t, db);
    });
    expect(text(el)).toContain("Not reported");
    expect(el.querySelector('[role="meter"]')).toBeTruthy();
    const facts = [...el.querySelectorAll(".subview-main section .fact-list-root")];
    expect(facts).toHaveLength(2);
    expect(text(facts[1]!)).toContain("Bridge resident memory");
    expect(text(facts[1]!)).toContain("40 MiB");
  });
  it.each(["ranking", "usage table"] as const)("Show compaction from the %s opens the selected Thread", async view => {
    const { el, t, db, model } = await open("threads");
    await act(async () => { await settle(t, db); });
    expect(text(el)).toContain("Improve history search");
    const entry = [...el.querySelectorAll("button")].find(button => view === "ranking"
      ? button.getAttribute("aria-label") === "Open breakdown for Improve history search"
      : text(button) === "Detailed usage table")!;
    act(() => entry.click());
    const show = [...el.querySelectorAll<HTMLAnchorElement>("a[href]")].find(link => text(link) === "Show compaction")!;
    expect(show.getAttribute("href")).toBe("#/analytics/compaction/lead");
    await act(async () => { model.applyRoute(parseRoute(show.getAttribute("href")!)); await settle(t, db); });
    expect(model.route.value).toEqual({ view: "analytics", section: "compaction", threadId: "lead" });
    expect(model.insights.compaction.value.threadId).toBe("lead");
    expect(text(el)).toContain("Compaction effect");
  });
  it("reports no compaction events only after the selected Thread's read settles", async () => {
    const r = await fixtureModel({ route: "analytics", section: "compaction", configure(db) {
      const answer = db.answer;
      db.answer = call => call.command === "compact.list" ? { ok: true, result: { ...fixtureCompaction, items: [] } } : answer(call);
    } });
    try {
      const el = draw(r.model);
      const empty = r.model.t.value("compact.none");
      act(() => r.model.applyRoute({ view: "analytics", section: "compaction", threadId: "lead" }));
      expect(text(el)).not.toContain(empty);
      await act(async () => { await settle(r.t, r.db); });
      expect(text(el)).toContain(empty);
      act(() => r.t.drop());
      expect(text(el)).not.toContain(empty);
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
    expect(text(el)).toContain("Reading stopped");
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
  it("a conversation row carries a mark only where the read reports a point", async () => {
    const { model } = await fixtureModel({ route: "conversation", threadId: "lead", configure: db => {
      // Seed the branch point before the first accepted positional snapshot is read.
      db.history.lead = [{ node_id: "n100", kind: "assistant_response", excerpt: "Here it splits", items: [{ item_identity: "split-text", kind: "text", text: "Here it splits", text_complete: true }], execution_count: 0, provenance: { created_at: "2026-11-07T10:19:00.000000+00:00", sender: { kind: "assistant" } }, selection: { ordinal: 0 } }];
    } });
    const el = draw(model);
    const marks = [...el.querySelectorAll<HTMLAnchorElement>(".bmark")];
    expect(marks.length).toBeGreaterThan(0);
    expect(marks[0]!.getAttribute("href")).toBe("#/branches/lead/n100");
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
      expect(el.querySelector('[data-setting-id="studio.info"]')?.textContent).toContain("Owner data folder");
      expect(el.querySelector('[data-setting-id="studio.info"]')?.textContent).toContain("/temp/owner-a");
    } finally { model.dispose(); data.stop(); }
  });

  it("uses the current Welcome for Core version facts and Hello for bundled Services in Settings", async () => {
    const { model, data, t } = await fixtureModel({ route: "settings", section: "studio" });
    try {
      const el = draw(model);
      const servicesVersion = "services-build-fixture";
      const fact = (id: string) => el.querySelector(`[data-setting-id="studio.fact.${id}"] dd`)?.textContent;
      await act(async () => t.push({ t: "hello", desktop: true, bridge_version: "0.9.1", bundled_services_version: servicesVersion,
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
      expect(footer()).toContain("Use the Core release matching your client.");
      expect(footer()).toContain("Core guidance");
      await act(async () => t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } }));
      expect(footer()).not.toContain("Core guidance");
    } finally { model.dispose(); data.stop(); }
  });

  it("keeps launcher refusal facts when the observer reports a different refusal", async () => {
    const { model, t, data } = await fixtureModel({ route: "inbox", desktop: true });
    try {
      const el = draw(model);
      const facts = { message: "Launcher refused", client_protocol_version: 85, owner_protocol_version: 88, owner_version: null, hint: "Launcher guidance" };
      await act(async () => {
        t.push({ t: "hello", desktop: true, bridge_version: "0.0.1", core_management: true, owner: { state: "unreachable" } });
        t.push({ t: "launcher_state", state: { phase: "failed", instance_id: null, ready_at_ms: null,
          automatic_restart_available: true, restarted_after: null, failure: { kind: "protocol_mismatch", message: facts } } });
        t.push({ t: "owner", event: "unreachable", owner: { state: "protocol_refused", refusal: { ...facts,
          message: "Observer refused", owner_protocol_version: 90, hint: "Observer guidance" } } });
      });
      const main = el.querySelector("main.startup-troubleshooting");
      expect(main?.textContent).toContain("Launcher refused");
      expect(main?.textContent).toContain("Launcher guidance");
      expect(main?.textContent).toContain(`${model.t.value("conn.ownerProtocol")}: 88`);
      expect(main?.textContent).not.toContain("Observer refused");
      expect(main?.textContent).not.toContain("Observer guidance");
    } finally { model.dispose(); data.stop(); }
  });

  it("keeps the existing Start eligibility after a Core version refusal", async () => {
    const { model, t, data } = await fixtureModel({ route: "settings", section: "core" });
    try {
      const el = draw(model);
      await act(async () => {
        t.push({ t: "hello", bridge_version: "0.0.1", core_management: true,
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

  it("shows reconnect, disconnect, and a version mismatch only after a typed launcher result", async () => {
    const { model, t, data } = await fixtureModel({ route: "inbox" });
    try {
      t.drop();
      const el = draw(model);
      const footer = () => el.querySelector("footer.status")!;
      expect(footer().textContent).toContain("Connecting");
      const hello = (owner: typeof connected | { state: "unreachable" }) => t.push({t:"hello",bridge_version:"0.0.1",owner});
      await act(async () => { t.open(); hello(connected); });
      expect(footer().textContent).toContain("Connected");
      await act(async () => { t.drop(); });
      expect(footer().textContent).toContain("Reconnecting");
      await act(async () => { t.open(); hello({state:"unreachable"}); });
      expect(footer().textContent).toContain("Disconnected");
      expect(footer().querySelector("a")?.textContent).toBe("Open connection setup");
      await act(async () => { t.push({t:"launcher_diagnostic",message:"Version mismatch"}); });
      expect(footer().textContent).not.toContain("Version mismatch");
      await act(async () => {
        t.push({t:"launcher_state",state:{phase:"failed",instance_id:null,ready_at_ms:null,automatic_restart_available:true,restarted_after:null,failure:{kind:"protocol_mismatch",message:{message:"Refused",client_protocol_version:85,owner_protocol_version:88,owner_version:null,hint:null}}}});
      });
      expect(footer().textContent).toContain("Version mismatch");
      expect(footer().querySelector("a")?.textContent).toBe("Release notes");
      await act(async () => {
        t.push({t:"launcher_state",state:{phase:"failed",instance_id:null,ready_at_ms:null,automatic_restart_available:false,restarted_after:null,failure:{kind:"owner_failure",message:"Core exited before ready"}}});
      });
      expect(footer().textContent).toContain("Disconnected");
      expect(footer().querySelector("a")?.textContent).toBe("Open connection setup");
      expect(footer().textContent).not.toContain("Version mismatch");
      await act(async () => { hello(connected); });
      expect(footer().textContent).toContain("Connected");
      expect(footer().textContent).not.toContain("Version mismatch");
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
    await act(async () => { void made.model.config.configChanged(); await settle(made.t, made.db); });
    expect(made.t.calls("config.set")).toHaveLength(1);
    expect(made.t.calls("config.set")[0]!.args).toEqual({ expected_hash: "effort-hash", changes: [{ field: "connections.proxy.default_effort", value: "high" }] });
    expect(high.getAttribute("aria-pressed")).toBe("true");
    expect(effort.querySelector("input")).toBeNull();
    expect(made.model.config.read.value.value?.file.contentHash).toBe("effort-saved");
    expect(text(el)).toContain("Applies after the owner restarts");
  });

  it("offers the instance-bound serve command only for an attached owner", async () => {
    const { model, t, db } = await fixtureModel({ route: "settings", section: "agent" });
    const instance = model.data.owner.value;
    if (instance.state !== "connected" || !instance.info.instance_id) throw new Error("expected attached fixture owner");
    const line = "shellboy serve --instructions '/fixture/space path/studio/agent-pointer.md'";
    let release!: (value: undefined) => void;
    const withheld = new Promise<undefined>(resolve => { release = resolve; });
    let requested!: () => void;
    const managedRead = new Promise<void>(resolve => { requested = resolve; });
    const read: NonNullable<DesignContext["readGuideServeLine"]> = async () => {
      if (model.data.launcher.value?.phase !== "running") return { instance: instance.info.instance_id!, line };
      requested();
      return withheld;
    };
    const el = draw(model, {}, undefined, undefined, read);
    await act(async () => { await settle(t, db); });
    const copy = () => el.querySelector('button[aria-label="Copy Core serve command"]');
    const code = () => [...el.querySelectorAll("code")].some(node => text(node) === line);
    expect(code()).toBe(true);
    const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    try {
      await act(async () => { copy()!.dispatchEvent(new MouseEvent("click", { bubbles: true })); await flushPromises(); });
      expect(write).toHaveBeenCalledWith(line);
    } finally { write.mockRestore(); }
    await act(async () => { t.push({ t: "launcher_state", state: { phase: "running", instance_id: instance.info.instance_id,
      ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null } }); await flushPromises(); });
    await managedRead;
    expect(copy()).toBeNull();
    expect(code()).toBe(false);
    await act(async () => { release(undefined); await withheld; });
    expect(copy()).toBeNull();
    expect(code()).toBe(false);
  });

  it("offers manual guide setup without reading or writing owner settings", async () => {
    const { model, t } = await fixtureModel({ route: "settings", section: "agent" });
    const legacyBrowserPrefs = { lang: "en" as const, guideOptOut: true };
    const el = draw(model, legacyBrowserPrefs);
    expect(el.querySelector('[data-setting-id="guide.manual"]')).not.toBeNull();
    expect(el.querySelector('[data-setting-id="guide.registration"]')).toBeNull();
    const toggle = () => el.querySelector('[data-setting-id="guide.registration"] button[aria-pressed]');
    act(() => { model.guidePreference.value = { enabled: true, busy: false }; });
    expect(toggle()?.getAttribute("aria-pressed")).toBe("true");
    act(() => { model.guidePreference.value = { enabled: false, busy: false }; });
    expect(toggle()?.getAttribute("aria-pressed")).toBe("false");
    expect(t.calls("config.set")).toHaveLength(0);
  });

  it("shows the source and manual removal of saved Core instructions without a delete action", async () => {
    const path = "/fixture/configured-guide.md";
    const file = { present: true, valid: true, content_hash: "instructions", values: { extra_instructions: [path] } };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "agent", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      db.answer = call => call.command === "config.get" ? { ok: true, result: { file, loaded: file } } : answer(call);
    } });
    let finish!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { finish = resolve; });
    const changes: unknown[] = [];
    const guide = createGuidePreference(model.guidePreference, async (_url, options) => {
      if (options?.method !== "POST") return Response.json({ enabled: true });
      changes.push(JSON.parse(String(options.body)));
      return held;
    });
    await guide.read();
    const el = draw(model, {}, undefined, guide.setEnabled);
    await act(async () => { await settle(t, db); });
    const configured = [...el.querySelectorAll("section")].find(region => region.getAttribute("aria-label") === model.t.value("guide.configured"));
    expect(configured).toBeDefined();
    expect(text(configured!)).toContain(path);
    expect(text(configured!)).toContain("extra_instructions");
    const guidance = [...configured!.querySelectorAll("p")].find(note => /\bremove\b/i.test(text(note)));
    expect(guidance?.checkVisibility()).toBe(true);
    expect(text(guidance!)).toMatch(/restart Core/i);
    const controls = configured!.querySelectorAll("button, [role=button], a[href]");
    expect([...controls].some(action => /delete/i.test(action.getAttribute("aria-label") ?? text(action)))).toBe(false);
    const actions = () => [...el.querySelectorAll("button")];
    const button = actions().find(action => text(action) === model.t.value("guide.disable"))!;
    act(() => button.click());
    expect(changes).toEqual([{ enabled: false }]);
    const pending = actions().find(action => text(action) === model.t.value("guide.disable"))!;
    expect(pending.getAttribute("aria-disabled")).toBe("true");
    expect(pending).toBe(button);
    pending.focus();
    expect(document.activeElement).toBe(pending);
    act(() => pending.click());
    expect(changes).toEqual([{ enabled: false }]);
    const reason = document.getElementById(pending.getAttribute("aria-describedby")!);
    expect(reason?.checkVisibility()).toBe(true);
    expect(reason?.textContent?.trim()).toBeTruthy();
    await act(async () => { finish(Response.json({ enabled: false })); await flushPromises(); });
    const confirmed = actions().find(action => text(action) === model.t.value("guide.enable"));
    expect(confirmed?.disabled).toBe(false);
    expect(reason?.isConnected).toBe(false);
    expect(t.calls("config.set")).toHaveLength(0);
  });

  it("focuses Settings model search and restores the trigger on Escape", async () => {
    const values = { connections: { proxy: {} }, default_connection: "proxy", default_model: "test-model" };
    const file = { present: true, valid: true, content_hash: "models", values };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "general", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      db.answer = call => call.command === "config.get" ? { ok: true, result: { file, loaded: file } } : answer(call);
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const trigger = el.querySelector<HTMLButtonElement>('[data-setting-id="default_model"] button')!;
    const originalUrl = window.location.href;
    const settingsHash = "#/settings/general";
    window.history.replaceState(null, "", settingsHash);
    try {
      const sectionSearch = el.querySelector<HTMLInputElement>(".secnav-search input")!;
      sectionSearch.focus();
      imeEscape(sectionSearch);
      expect(window.location.hash).toBe(settingsHash);
      expect(document.activeElement).toBe(sectionSearch);
      for (const target of ["search", "trigger"]) {
        trigger.focus();
        act(() => trigger.click());
        const search = el.querySelector<HTMLInputElement>(".model-picker input")!;
        expect(search).not.toBeNull();
        expect(document.activeElement).toBe(search);
        imeEscape(search);
        expect(window.location.hash).toBe(settingsHash);
        expect(el.querySelector(".model-picker")).not.toBeNull();
        expect(document.activeElement).toBe(search);
        const recipient = target === "search" ? search : trigger;
        recipient.focus();
        const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        act(() => { recipient.dispatchEvent(escape); });
        expect(window.location.hash).toBe(settingsHash);
        expect(model.route.peek().view).toBe("settings");
        expect(escape.defaultPrevented).toBe(true);
        expect(el.querySelector(".model-picker")).toBeNull();
        expect(document.activeElement).toBe(trigger);
      }
    } finally {
      window.history.replaceState(null, "", originalUrl);
    }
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
    const group = el.querySelector<HTMLFieldSetElement>("fieldset.settings-checks")!;
    expect(text(group.querySelector("legend")!)).toBe("Content to index");
    expect(group.disabled).toBe(false);
    const choices = [...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(choices.map(choice => choice.checked)).toEqual([true, true, false, false, false, false]);
    expect(t.calls("config.set")).toHaveLength(0);
  });

  it("Settings groups sections and filters navigation by names and descriptions", async () => {
    const made = await fixtureModel({ route: "settings", section: "general" });
    const el = draw(made.model);
    await act(async () => { await settle(made.t, made.db); });
    expect(text(el)).toContain("Getting started");
    expect(el.querySelector('.secnav-group[aria-label="Agent"] h3 svg')).toBeNull();
    expect(text(el.querySelector('a[href="#/settings/agent"]')!)).toBe("Guide registration");
    const search = el.querySelector<HTMLInputElement>('.secnav-search input')!;
    expect(search.placeholder).toBe("Search settings");
    act(() => { search.value = "summaries"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(text(el)).toContain("Summary");
    expect(el.querySelectorAll(".secnav-item")).toHaveLength(1);
  });

  it("opens and focuses an Advanced connection field from keyboard search", async () => {
    const values = { connections: { "beta.prod": { request_timeout_ms: 20 }, alpha: { request_timeout_ms: 10 } } };
    const file = { values, content_hash: "timeouts", valid: true, present: true };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", capabilities: ["config.edit"], configure(db) {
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

  it("Settings restores refused text and custom effort even when Core returns the same values", async () => {
    const values = { default_connection: "proxy", connections: { proxy: { base_url: "https://example.invalid", default_effort: "custom-original" } } };
    const file = { values, content_hash: "unchanged", valid: true, present: true };
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", capabilities: ["config.edit"], configure(db) {
      const answer = db.answer;
      db.answer = (call) => call.command === "config.get" ? { ok: true, result: { loaded: file, file } } : call.command === "config.set" ? { ok: false, code: "invalid_argument", message: "Refused by Core" } : answer(call);
    } });
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    openConnection(el, "proxy");
    const commit = async (input: HTMLInputElement, value: string) => {
      act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      await act(async () => { await settle(t, db); });
    };
    const url = () => el.querySelector<HTMLInputElement>('[data-setting-id="connections.proxy.base_url"] input')!;
    await commit(url(), "https://refused.invalid");
    expect(url().value).toBe(values.connections.proxy.base_url);
    expect(text(el)).toContain("Refused by Core");
    act(() => model.applyRoute({ view: "settings", section: "general" }));
    await act(async () => { await settle(t, db); });
    const effort = () => el.querySelector<HTMLInputElement>('[data-setting-id="default-effort"] input')!;
    await commit(effort(), "custom-refused");
    expect(effort().value).toBe("custom-original");
    expect(text(el)).toContain("Refused by Core");
    expect(t.calls("config.set")).toHaveLength(2);
  });

  it("Settings says editing isn't available on a v0.10.0 owner, and draws no control", async () => {
    const made = await fixtureModel({ route: "settings", section: "storage" });
    const el = draw(made.model);
    await act(async () => {
      await settle(made.t, made.db);
    });
    expect(text(el)).toContain("this Shellboy (v0.10.0) has no operation for it");
    expect(text(el)).toContain("Settings are not available here.");
    expect(text(el)).not.toContain("Logical warning");
    expect(el.querySelector(".subview-main input")).toBeNull();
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
    act(() => button("second / new-model").click());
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
        made.model.applyRoute({ view: "apps", appName });
        await settle(made.t, made.db);
      });
    }
    return { ...made, el };
  };
  const frame = (el: Element) => el.querySelector<HTMLIFrameElement>("iframe")!;
  it("lists apps, each opening by its artifact", async () => {
    const { el } = await open();
    const cards = [...el.querySelectorAll(".card")];
    expect(cards.map((c) => text(c.querySelector("h2")!))).toEqual(["Board", "Second"]);
    expect(cards[0]!.querySelector("a")!.getAttribute("href")).toBe("#/apps/board");
    expect(cards[1]!.querySelector("a")!.getAttribute("href")).toBe("#/apps/second");
    expect(el.querySelector("details")?.hasAttribute("open")).toBe(false);
  });
  it("All apps reaches an older Thread's app via Show more after viewing a different Thread", async () => {
    const { model, t, db } = await fixtureModel({ route: "conversation", threadId: "lead" });
    const plain = db.answer;
    db.answer = (c) => {
      if (c.command !== "apps.list") return plain(c);
      const { thread, cursor } = c.args as { thread?: string; cursor?: string };
      if (thread !== undefined) return { ok: true, result: { apps: [] } };
      const first = cursor === undefined;
      return { ok: true, result: first ? { apps: [{ name: "a1", title: "First", thread: "lead", instances: ["alpha"] }], next_cursor: "p2" } : { apps: [{ name: "a2", title: "Usage monitor", thread: "oldest", instances: ["beta"] }] } };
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
    expect([...el.querySelectorAll(".card .app-names a")].map(a => a.getAttribute("href"))).toEqual(["#/apps/a1/alpha", "#/apps/a2/beta"]);
    expect(t.calls("apps.instances")).toHaveLength(0);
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
      return { ok: true, result: first ? { apps: [], next_cursor: "p2" } : { apps: [{ name: "a2", title: "Later" }] } };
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
  it("remembers different Apps and Settings disclosure choices through navigation", async () => {
    const { el, model, t, db } = await open("board");
    const copy = model.t.value;
    const toggle = (key: "sections.expand" | "sections.collapse") => [...el.querySelectorAll("button")].find(button => buttonAccessibleName(button) === copy(key))!;
    const visit = async (view: "apps" | "settings") => act(async () => { model.applyRoute({ view }); await settle(t, db); });
    await act(async () => toggle("sections.collapse").click());
    expect(toggle("sections.expand").getAttribute("aria-expanded")).toBe("false");
    await visit("settings");
    expect(toggle("sections.collapse").getAttribute("aria-expanded")).toBe("true");
    await visit("apps");
    expect(toggle("sections.expand").getAttribute("aria-expanded")).toBe("false");
    await visit("settings");
    expect(toggle("sections.collapse").getAttribute("aria-expanded")).toBe("true");
  });
  it("keeps the selected app session during navigation and replaces it on Reload", async () => {
    const { el, model, t, db } = await open("board");
    const original = frame(el);
    const session = original.getAttribute("src");
    expect(session).toBe("/a/s1/index.html");
    expect(original.getAttribute("sandbox")).toContain("allow-scripts");
    expect(original.getAttribute("sandbox")).not.toContain("allow-same-origin");
    await act(async () => { model.applyRoute({ view: "settings" }); await settle(t, db); });
    await act(async () => { model.applyRoute({ view: "apps", appName: "board" }); await settle(t, db); });
    expect(frame(el)).toBe(original);
    expect(frame(el).getAttribute("src")).toBe(session);

    const isBoardOpen = (call: ReturnType<typeof t.calls>[number]) => (call.args as { name?: string }).name === "board";
    const prior = new Set(t.calls("apps.open").filter(isBoardOpen).map(call => call.id));
    const reload = [...el.querySelectorAll("button")].find(button => buttonAccessibleName(button) === model.t.value("apps.reloadTab"))!;
    act(() => reload.click());
    const held = await waitForCondition("Reload requests a session for Board", () => t.calls("apps.open").find(call => isBoardOpen(call) && !prior.has(call.id)));
    expect(frame(el).getAttribute("src")).toBe(session);
    const fresh = "/a/board-reloaded/index.html";
    db.answered.add(held.id);
    await act(async () => { t.ok(held.id, { name: "board", title: "Board", url: fresh, thread: "lead" }); await settle(t, db); });
    await waitForCondition("Board renders the session from the Reload reply", () => frame(el)?.getAttribute("src") === fresh);
  });
  it("opens another name from the library and lists its open instance", async () => {
    const { el, model, t, db } = await open("board");
    const plain = db.answer;
    void model.apps.refresh("lead");
    const older = t.calls("apps.list").at(-1)!;
    db.answered.add(older.id);
    let created = false;
    db.answer = (c) => {
      if (c.command === "apps.instance.create") { created = true; return { ok: true, result: { changed: true, thread: "lead" } }; }
      if (c.command === "apps.list" && created) return { ok: true, result: { apps: [{ name: "board", title: "Board", instances: ["alpha"] }] } };
      return plain(c);
    };
    await act(async () => { model.applyRoute({ view: "apps" }); await settle(t, db); });
    act(() => [...el.querySelectorAll("summary")].find(summary => text(summary) === model.t.value("apps.openNamed"))!.click());
    const input = el.querySelector<HTMLInputElement>(`input[aria-label="${model.t.value("apps.nameLabel")}"]`)!;
    act(() => { input.value = "bad/name"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const openAction = input.form!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(openAction.disabled).toBe(false);
    expect(openAction.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(openAction.getAttribute("aria-describedby")!)?.textContent).toBe(model.t.value("apps.invalidName"));
    act(() => { input.value = "alpha"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { input.form!.querySelector("button")!.click(); await settle(t, db); });
    await act(async () => { t.ok(older.id, { apps: [{ name: "board", title: "Board", instances: [] }] }); await settle(t, db); });
    expect(model.route.value).toEqual({ view: "apps", appName: "board", appInstance: "alpha" });
    expect(text(el.querySelector(".apps-toolbar strong")!)).toBe("Board: alpha");
    expect(text(el)).not.toContain("Instance");
    await act(async () => { model.applyRoute({ view: "apps" }); await settle(t, db); });
    expect([...el.querySelectorAll('nav[aria-label="Apps"] a')].map(text)).toContain("Board: alpha");
  });
  for (const changed of [false, true]) it(changed
    ? "shows a new saved name on a later page without paging again"
    : "opens an existing name without rereading or dropping loaded catalogue pages", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    let saved = !changed;
    db.answer = c => {
      if (c.command === "apps.instance.create") {
        saved = true;
        return { ok: true, result: changed ? { changed, thread: "lead" } : { changed } };
      }
      if (c.command === "apps.list") {
        return (c.args as { cursor?: string }).cursor === undefined
          ? { ok: true, result: { apps: [{ name: "board", title: "Board" }], next_cursor: "next" } }
          : { ok: true, result: { apps: [{ name: "later", title: "Later", instances: saved ? ["alpha"] : [] }] } };
      }
      if (c.command === "apps.open") return { ok: true, result: { name: "later", title: "Later", url: "/a/s1/index.html", thread: "lead" } };
      return plain(c);
    };
    const el = draw(model);
    await act(async () => { model.applyRoute({ view: "apps" }); await settle(t, db); });
    await act(async () => {
      [...el.querySelectorAll("button")].find(b => buttonAccessibleName(b) === model.t.value("apps.more"))!.click();
      await settle(t, db);
    });
    const link = () => el.querySelector('.card .app-names a[href="#/apps/later/alpha"]');
    expect(Boolean(link())).toBe(!changed);
    const before = t.calls("apps.list").length;
    await act(async () => {
      model.applyRoute({ view: "apps", appName: "later", appInstance: "alpha" });
      await settle(t, db);
    });
    expect(text(el.querySelector(".apps-toolbar strong")!)).toBe("Later: alpha");
    await act(async () => { model.applyRoute({ view: "apps" }); await settle(t, db); });
    if (!changed) expect(t.calls("apps.list")).toHaveLength(before);
    expect([...el.querySelectorAll(".card h2")].map(text)).toEqual(["Board", "Later"]);
    expect(link()).toBeTruthy();
  });
  it("keeps the accepted catalogue extent when Show more repeats its cursor", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    let saved = false;
    db.answer = c => {
      if (c.command === "apps.instance.create") {
        saved = true;
        return { ok: true, result: { changed: true, thread: "lead" } };
      }
      if (c.command !== "apps.list") return plain(c);
      if ((c.args as { cursor?: string }).cursor === "next") return { ok: true, result: {
        apps: [{ name: "extra", title: "Extra" }], ...(saved ? {} : { next_cursor: "next" }),
      } };
      return { ok: true, result: { apps: [{ name: "board", title: "Board", instances: saved ? ["alpha"] : [] }], next_cursor: "next" } };
    };
    const el = draw(model);
    const titles = () => [...el.querySelectorAll(".card h2")].map(text);
    await act(async () => { model.applyRoute({ view: "apps", threadId: "lead" }); await settle(t, db); });
    await act(async () => {
      [...el.querySelectorAll("button")].find(b => buttonAccessibleName(b) === model.t.value("apps.more"))!.click();
      await settle(t, db);
    });
    expect(titles()).toEqual(["Board"]);
    await act(async () => { void model.apps.createInstance("board", "alpha"); await settle(t, db); });
    expect(el.querySelector('.card .app-names a[href="#/apps/board/alpha"]')).toBeTruthy();
    expect(titles()).toEqual(["Board"]);
  });
  it("reconciles the affected catalogue after a held acknowledgement across a Thread switch", async () => {
    const { model, t, db } = await fixtureModel({ route: "inbox" });
    const plain = db.answer;
    let saved = false;
    db.answer = c => {
      if (c.command !== "apps.list") return plain(c);
      const { thread } = c.args as { thread: string };
      const apps = thread === "other"
        ? [{ name: "board", title: "Board", instances: saved ? ["alpha"] : [] }]
        : [{ name: "notes", title: "Notes" }];
      return { ok: true, result: { apps, next_cursor: "next" } };
    };
    const el = draw(model);
    const link = () => el.querySelector('.card .app-names a[href="#/apps/board/alpha"]');
    const titles = () => [...el.querySelectorAll(".card h2")].map(text);
    const more = () => [...el.querySelectorAll("button")].find(b => buttonAccessibleName(b) === model.t.value("apps.more"));
    await act(async () => { model.applyRoute({ view: "apps", threadId: "lead" }); await settle(t, db); });
    expect(titles()).toEqual(["Notes"]);
    const created = model.apps.createInstance("board", "alpha");
    const write = t.calls("apps.instance.create").at(-1)!;
    db.answered.add(write.id);
    await act(async () => { model.applyRoute({ view: "apps", threadId: "other" }); await settle(t, db); });
    expect(more()?.disabled).toBe(false);
    expect(titles()).toEqual(["Board"]);
    expect(link()).toBeNull();
    saved = true;
    await act(async () => { t.ok(write.id, { changed: true, thread: "other" }); await created; });
    expect(link()).toBeNull();
    expect(more()?.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(more()!.getAttribute("aria-describedby")!)?.textContent).toBe(model.t.value("common.loadingRows"));
    await act(async () => { await settle(t, db); });
    expect(link()).toBeTruthy();
    expect(more()?.disabled).toBe(false);
  });
  it("closing a tab removes its page and returns to the list", async () => {
    const { el, model } = await open("board");
    await act(async () => {
      el.querySelector<HTMLButtonElement>('button[aria-label="Close Board"]')!.click();
    });
    expect(el.querySelector("iframe")).toBeNull();
    expect(model.route.value).toEqual({ view: "apps" });
  });
  it("shows an app's errors as text, with a button that sends them to the bound Thread", async () => {
    const { el, model, t, db } = await open("board");
    await act(async () => {
      model.apps.report("board", { kind: "script", message: "<b>boom</b>", where: "app.js:3" });
    });
    expect(text(el)).toContain("<b>boom</b>");
    expect(el.querySelector(".apps-alerts b")).toBeNull();
    const copy = model.t.value;
    const control = (name: string) => [...el.querySelectorAll("button")].find(button => buttonAccessibleName(button) === name);
    expect(el.querySelector(`nav[aria-label="Apps"] [role="img"][aria-label="${copy("apps.errors", { n: 1 })}"]`)).toBeTruthy();
    expect(control(`${copy("sections.collapse")}: ${copy("apps.openErrors")}`)).toBeUndefined();
    await act(async () => control(copy("sections.collapse"))!.click());
    const expand = `${copy("sections.expand")}: ${copy("apps.openErrors")}`;
    expect(control(expand)?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => control(expand)!.click());
    expect(control(copy("sections.collapse"))?.getAttribute("aria-expanded")).toBe("true");
    const originalAnswer=db.answer.bind(db);
    db.answer=call=>call.command==="message.send"?{ok:true,result:{message_id:"app-report",thread_id:(call.args as {thread_id:string}).thread_id}}:originalAnswer(call);
    const send = [...el.querySelectorAll<HTMLButtonElement>(".apps-alerts button")].find((b) => text(b) === "Send to the bound Thread")!;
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
      model.applyRoute({ view: "apps", appName: "board" });
      await settle(t, db);
    });
    expect(frame(el)).toBeTruthy();
    expect(text(el)).toContain("no longer exists");
    await act(async () => {
      model.apps.report("board", { kind: "script", message: "x", where: undefined });
    });
    expect([...el.querySelectorAll(".apps-alerts button")].some((b) => text(b) === "Send to the bound Thread")).toBe(false);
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
  it("Awaiting you and Conversation have tabs of their own, in that order", async () => {
    const { model } = await fixtureModel();
    const el = draw(model);
    expect([...el.querySelectorAll(".tabbar > .nav-item")].map(text)).toEqual(["Requests by recipient", "Conversation"]);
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
    act(() => model.applyRoute({ view: "settings", section: "compaction" }));
    expect(loading()).toBe(false);
    expect(text(el)).toContain(model.t.value("set.threadSettings"));
    const guidance = [...el.querySelectorAll('section')].find(section => section.getAttribute("aria-label") === model.t.value("set.section.compaction") && text(section).includes(model.t.value("set.threadSettings")));
    expect(guidance?.querySelector('input')).toBeNull();
    act(() => model.applyRoute({ view: "settings", section: "appearance" }));
    expect(loading()).toBe(false);
    act(() => model.applyRoute({ view: "settings", section: "connections" }));
    await act(async () => { await settle(t, db); });
    expect(loading()).toBe(false);
  });
  const open = async (section: "connections" | "general" | "index" | "storage" | "compaction" | "studio" | "agent" | "appearance") => {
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
    const nav = [...el.querySelectorAll(".secnav-item")].map(text);
    expect(nav).toEqual(["General", "Connections", "Summary", "Indexing", "Guide registration", "Storage & capacity", "Appearance", "Studio", "Core"]);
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
    const { el, model } = await open("connections");
    const t = model.t.value;
    const share = [...el.querySelectorAll("button")].find(b => text(b) === t("share.title"))!;
    act(() => share.click());
    const dialog = el.querySelector("dialog[open]");
    expect(dialog).not.toBeNull();
    expect(text(dialog!)).toContain(t("share.intro"));
    act(() => [...dialog!.querySelectorAll("button")].find(b => text(b) === t("common.close"))!.click());
    expect(el.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement).toBe(share);
  });
  it.each(["responses", "chat_completions", "anthropic_messages"])("edits an optional maximum output token count in %s", async (api) => {
    let maxTokens: number | undefined;
    let hash = "before";
    const { model, t, db } = await fixtureModel({ route: "settings", section: "connections", capabilities: ["config.edit"], configure(db) {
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
    act(() => { input().value = "4096"; input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    await act(async () => { await settle(t, db); });
    expect(t.calls("config.set").map((call) => call.args)).toEqual([{ expected_hash: "before", changes: [{ field: "connections.proxy.max_tokens", value: 4096 }] }]);
    await act(async () => { mark(); await settle(t, db); });
    expect(t.calls("config.get")).toHaveLength(reads + 1);
    backToConnections(el, model.t.value);
    openConnection(el, "proxy");
    expect(input().value).toBe("4096");
    expect(t.calls("config.get")).toHaveLength(reads + 1);
    act(() => { input().value = ""; input().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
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
  it("points per-thread settings to Conversation and keeps appearance choices", async () => {
    expect(text((await open("compaction")).el)).toContain("conversation screen");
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
    const { model, t, db } = await fixtureModel({
      route: "settings",
      section: "connections",
      capabilities: ["config.edit", "connection.setup"],
      configure: (d) =>
        owner(d as never, (c) => {
          if (c.command === "config.get") {
            if (!configured) return { ok: true, result: config };
            const loaded = { ...config.loaded, present: true, values: { connections: { openai: { base_url: "https://example.invalid" } } }, credential_source: { openai: keySource } };
            return { ok: true, result: { ...config, loaded, file: { ...config.file, ...loaded } } };
          }
          if (c.command === "connection.test") return { ok: true, result: { http_status: 200, models: ["model-a", "model-b"], api_key_env: { name: "OPENAI_API_KEY", set: false } } };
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
    const el = draw(model);
    const pump = async (work?: () => void) => {
      await act(async () => {
        work?.();
        await settle(t, db);
      });
    };
    await pump();
    await pump(() => connectionButton(el, model.t.value("setup.add")).click());
    expect(text(el)).toContain(model.t.value("setup.title"));
    await pump(() => selectProvider(el, "openai"));
    const field = el.querySelector<HTMLInputElement>('input[type="password"]')!;
    expect(text(el)).toContain("An API key is required");
    expect(el.querySelector('a[href="https://platform.openai.com/api-keys"]')).toBeTruthy();
    await pump(() => {
      field.value = KEY;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await pump(() => click(button(el, "Test connection")));
    expect(text(el)).toContain("The model list was fetched: 2 models (HTTP 200).");
    expect(el.querySelector('input[type="password"]')).toBeNull();
    expect(el.innerHTML).not.toContain(KEY);
    await pump(() => click([...el.querySelectorAll("label")].find(label => label.textContent?.trim() === "model-a")?.querySelector("input")));
    await pump(() => click(button(el, "Save and use this connection")));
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
    await pump(() => model.applyRoute({ view: "settings", section: "connections" }));
    openConnection(el, "openai");
    await pump(() => click(button(el, "Remove stored key")));
    expect(t.calls("credentials.clear")).toHaveLength(0);
    await pump(() => click(button(el, "Confirm removal")));
    expect(t.calls("credentials.clear").map(call => call.args)).toEqual([{ connection: "openai" }]);
    expect(text(el)).toContain("Stored key removed.");
    await act(async () => {
      t.push({ t: "changed", thread_ids: [], list: false, config_changed: true });
      await settle(t, db);
    });
    expect(model.config.read.value.value?.loaded.credentialSource?.openai).toBe("none");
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
    const setupWith = (route: "setup" | "settings") =>
      fixtureModel({
        route,
        capabilities: ["config.edit", "connection.setup"],
        configure: (d) =>
          owner(d as never, (c) => {
            if (c.command === "config.get") return { ok: true, result: withFile };
            if (c.command === "connection.test") return { ok: true, result: { http_status: 200, models: ["embed-a", "chat-b"] } };
            if (c.command === "config.set") return { ok: true, result: { written: true, restart_required: true, changes: [] } };
            return undefined;
          }),
      });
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
      await pump(() => click([...el.querySelectorAll(".choice-list-option input")][1]));
      expect(text(el)).toContain("Anthropic's API has no embeddings");
      await pump(() => click([...el.querySelectorAll(".choice-list-option input")][0]));
      expect(text(el)).not.toContain("Anthropic's API has no embeddings");
      expect(text(el)).toContain("can't tell which of them make embeddings");
      expect(t.calls().some((c) => /embed|index|rag/.test(c.command))).toBe(false);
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
  it("keeps tool description and concurrent count alongside running activity", async () => {
    const { model, t, db } = await fixtureModel({ configure(db) {
      db.history.lead = (db.history.lead ?? []).map(node => node.kind === "assistant_response" && node.excerpt ? {...node,items:[{item_identity:"ordinary-text",kind:"text",text:node.excerpt,text_complete:true}]} : node);
      db.work.lead = ["verify", "inspect"].map((id) => ({ kind: "shell", id, thread_id: "lead", run_id: "run-1", execution_id: id, state: "running", started_at: "2026-11-07T10:19:00Z" }));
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

it("keeps same-message Inbox DOM and draft across updates/reorder, but resets a different message", async () => {
  const pending = fixturePendingAdapter(); const { model, t, db } = await fixtureModel({ route: "inbox", pending });
  try {
    const el = draw(model); await act(async () => { await settle(t, db); }); const box = el.querySelector("textarea")!;
    act(() => { box.value = "synthetic draft"; box.dispatchEvent(new Event("input", { bubbles:true })); });
    const original = pending.items.value;
    act(() => { (pending.items as Signal<typeof pending.items.value>).value = [original[1]!, { ...original[0]!, question:"Updated same message" }]; });
    // Keep the original picked message selected, rather than silently switching with order.
    expect(el.querySelector("textarea")).toBe(box); expect(box.value).toBe("synthetic draft");
    expect(el.querySelector(".q .question-card-text")?.textContent).toBe("Updated same message");
    act(() => { (pending.items as Signal<typeof pending.items.value>).value = [original[1]!]; });
    expect(el.querySelector("textarea")).not.toBe(box); expect(el.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("");
  } finally { model.dispose(); }
});

it("real HumanInbox reread does not transiently unmount or lose the message draft", async () => {
  const { model, t, db } = await fixtureModel({ route:"inbox", realPending:true });
  try {
    db.replies = [pendingReply("stable-human", "lead", {kind:"name",name:"human"}, "Stable question"), pendingReply("claude-only", "lead", {kind:"name",name:"claude"}, "Claude-only question")];
    t.push({ t: "changed", thread_ids: [], list: true, config_changed: false }); await settle(t,db);
    expect(model.pending.items.value, JSON.stringify({error:model.pending.error?.value,calls:t.calls("thread.get").map(x=>x.args)})).not.toEqual([]);
    expect(model.pending.items.value.map(row => row.id)).toEqual(["stable-human"]);
    const el=draw(model); await act(async () => { await settle(t, db); });
    const box=el.querySelector("textarea")!; expect(box).toBeTruthy();
    expect(el.querySelector('.qlist [aria-label="You"]')?.textContent).not.toContain("Claude-only question");
    act(()=>{box.value="kept draft";box.dispatchEvent(new Event("input",{bubbles:true}));});
    act(()=>{t.push({ t: "changed", thread_ids: [], list: true, config_changed: false });});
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
  await showAuthMode();
  const page = draw(model, {}, { confirmed: teamOidc, signOut });
  act(() => page.querySelector<HTMLButtonElement>("[data-settings-toggle]")!.click());
  const action = () => [...page.querySelectorAll<HTMLButtonElement>("aside button")]
    .find(button => [t("team.signOut"), t("team.retrySignOut")].includes(button.textContent ?? ""));
  expect(action()).toBeUndefined();
  fetcher.mockResolvedValue({ ok: true, json: async () => ({ authentication_required: true, team_oidc: true }) });
  await act(async () => { await showAuthMode(); });
  const button = action()!;
  expect(button.disabled).toBe(false);
  fetcher.mockResolvedValue({ ok: false, status: 503 });
  await act(async () => { button.click(); });
  expect(fetcher).toHaveBeenLastCalledWith("/_team/sign-out", expect.objectContaining({ method: "POST" }));
  await waitForCondition("action enabled", () => action()?.disabled === false);
  fetcher.mockResolvedValue({ ok: false, status: 401 });
  await act(async () => { await showAuthMode(); });
  expect(action()).toBeUndefined();
});

it("shows desktop startup progress until connected and reserves troubleshooting for launcher failure", async () => {
  const { model, data, t, db } = await fixtureModel({ route: "inbox" });
  const launcher = { instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null };
  const desktop = { t: "hello", bridge_version: "0.8.0", desktop: true, core_management: true } as const;
  try {
    t.push({ ...desktop, owner: { state: "unreachable" } });
    t.push({ t: "launcher_state", state: { ...launcher, phase: "starting" } });
    const el = draw(model);
    const progress = el.querySelector('.startup-progress [role="status"]');
    expect(el.querySelector(".brand")).not.toBeNull();
    expect(progress).not.toBeNull();
    expect(el.querySelector("main.startup-troubleshooting")).toBeNull();
    const previousStatus = progress?.textContent;
    await act(async () => t.push({ t: "startup_stage", stage: "database_migration" }));
    expect(el.querySelector('.startup-progress [role="status"]')).toBe(progress);
    expect(progress?.textContent).not.toBe(previousStatus);
    await act(async () => { t.push({ ...desktop, owner: connected }); await settle(t, db); });
    expect(el.querySelector(".startup-progress, .startup-troubleshooting")).toBeNull();
    expect(el.querySelector(".shell")).not.toBeNull();
    await act(async () => {
      t.push({ ...desktop, owner: { state: "unreachable" } });
      t.push({ t: "launcher_state", state: { ...launcher, phase: "exited" } });
    });
    expect(el.querySelector(".startup-troubleshooting")).toBeNull();
    for (const [phase, kind] of [["failed", "owner_failure"], ["exited", "exited_before_ready"]] as const) {
      await act(async () => t.push({ t: "launcher_state", state: { ...launcher, phase, failure: { kind, message: "Fixture exit" } } }));
      expect(el.querySelector(".startup-progress")).toBeNull();
      expect(el.querySelector(".startup-troubleshooting")).not.toBeNull();
      expect(el.querySelector(".startup-troubleshooting button")?.textContent).toContain(model.t.value("desktop.failure.retry"));
    }
  } finally { model.dispose(); data.stop(); }
});


it("renders Core startup activity and qualified estimates independently of the legacy stage", async () => {
  const { model, data, t } = await fixtureModel({ route: "inbox", lang: "en" });
  const now = 1_800_000_000_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    t.push({ t: "hello", bridge_version: "0.8.0", desktop: true, core_management: true, owner: { state: "unreachable" } });
    t.push({ t: "launcher_state", state: { phase: "starting", instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null } });
    const el = draw(model);
    const record = { version: 1 as const, instance_id: "d6bc1f07-553b-4123-a67a-d61b43bf2ffc", stage_started_at_ms: now - 24000, last_progress_at_ms: now - 2000 };
    const push = async (stage: string, progress: unknown) => {
      const decoded = parseServerFrame(JSON.stringify({ t: "startup_stage", stage, progress }));
      if (!decoded.ok) throw new Error("startup frame rejected");
      await act(async () => t.push(decoded.frame));
    };
    const show = async (stage: string, fields: Partial<NonNullable<Extract<ServerFrame, { t: "startup_stage" }>["progress"]>>) => {
      await push("future_legacy_stage", { ...record, ...fields, stage });
      return el.querySelector('[aria-current="step"], .startup-other-step')!;
    };
    const row = (label: string) => [...el.querySelectorAll(".startup-plan li")]
      .find(item => item.querySelector(".startup-step-label")?.textContent === label);
    const meter = () => el.querySelector<HTMLProgressElement>(".startup-plan progress");
    const quit = el.querySelector<HTMLButtonElement>(".startup-progress button")!;
    quit.focus();
    const unplaced = (detail: Element, label: string) => {
      expect(el.querySelector('li[aria-current="step"]')).toBeNull();
      expect(detail.querySelector('[role="status"]')?.textContent).toBe(label);
    };
    const check = { interruption: "restart_read_only_check", work: { unit: "cache_misses", done: 1840 } };
    expect(await show("configuration", { interruption: "retry" })).toBe(row(model.t.value("startup.plan.preparing")));
    expect(await show("database", { interruption: "retry" })).toBe(row(model.t.value("startup.plan.opening")));
    expect(quit.ownerDocument.activeElement).toBe(quit);
    const first = await show("database_quick_check", check);
    unplaced(first, model.t.value("startup.plan.checking"));
    expect(first.querySelector("data")?.value).toBe("1840");
    expect(first.querySelector("time")?.dateTime).toBe("PT2S");
    expect(meter()).toBeNull();
    const advancing = await show("database_quick_check", { ...check, last_progress_at_ms: now - 1000, work: { ...check.work, done: 1860 }, estimate_source: "last_check", estimated_remaining_ms: 24000 });
    expect(advancing.querySelector("data")?.value).toBe("1860");
    expect(advancing.querySelector("time")?.dateTime).toBe("PT1S");
    expect(advancing.querySelector('time[datetime="PT24S"]')).not.toBeNull();
    expect(meter()).toBeNull();
    await show("database_quick_check", { ...check, estimated_fraction_done: .46, estimate_source: "last_check" });
    expect(meter()?.value).toBe(.46);
    unplaced(await show("database_pragmas", { interruption: "reapply_pragmas" }), model.t.value("startup.plan.pragmas"));
    const migration = await show("database_migration", { interruption: "resume_committed_migrations", migration: { version: 85, current: 2, total: 4 }, estimated_fraction_done: .25, previous_migration_ms: 19000 });
    expect(migration).toBe(row(model.t.value("startup.plan.updating")));
    expect(migration.querySelector(".startup-step-state")?.textContent).toBe(model.t.value("startup.plan.current"));
    expect(migration.querySelector("data")?.value).toBe("1");
    expect(meter()?.value).toBe(.25);
    expect(meter()?.getAttribute("aria-label")).toBe(model.t.value("startup.plan.migrationMeter"));
    unplaced(await show("database_validate", { interruption: "retry" }), model.t.value("startup.plan.validating"));
    unplaced(await show("database_quick_check", check), model.t.value("startup.plan.checking"));
    expect(await show("database_foreign_keys", check)).toBe(row(model.t.value("startup.plan.after")));
    const settlement = await show("interrupted_work", { interruption: "roll_back_settlement", settlement: { unit: "staged_capture_threads", done: 6, total: 10 }, estimated_fraction_done: .6, estimated_remaining_ms: 12000 });
    expect(settlement).toBe(row(model.t.value("startup.plan.settling")));
    expect(settlement.querySelector("data")?.value).toBe("6");
    expect(settlement.querySelector('time[datetime="PT12S"]')?.textContent).toBe(model.t.value("startup.plan.captureEta", { seconds: 12 }));
    expect(meter()?.value).toBe(.6);
    expect(meter()?.getAttribute("aria-label")).toBe(model.t.value("startup.plan.captureMeter"));
    expect(await show("endpoint", { interruption: "retry" })).toBe(row(model.t.value("startup.plan.services")));
    const other = await show("future_internal_stage", { interruption: "future_interruption" });
    expect(other.querySelector('[role="status"]')?.textContent).toBe(model.t.value("startup.plan.other"));
    expect(el.textContent).not.toContain("future_internal_stage");
    expect(meter()).toBeNull();
    await push("future_legacy_stage", null);
    expect(el.querySelector(".startup-plan")).toBeNull();
    expect(quit.ownerDocument.activeElement).toBe(quit);
  } finally { clock.mockRestore(); model.dispose(); data.stop(); }
});

it("starts rescue from startup, keeps one panel at Ready, and returns on Close even when export fails", async () => {
  const { model, data, t } = await fixtureModel({ route: "inbox", lang: "en" });
  const launcher = { instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null };
  const desktop = { t: "hello", bridge_version: "0.9.0", desktop: true, core_management: true } as const;
  const closed = { starting: false, closing: false, session: null, thread: null, problem: null, totals: null, seed_problem: null };
  const button = (el: ParentNode, label: string) => [...el.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    t.push({ ...desktop, owner: { state: "unreachable" } });
    t.push({ t: "launcher_state", state: { ...launcher, phase: "starting" } });
    t.push({ t: "rescue_state", state: closed });
    const el = draw(model);
    act(() => el.querySelector<HTMLElement>(".help-chat summary")!.click());
    const rescueCall = () => t.calls("rescue.action").at(-1);
    expect(rescueCall()).toMatchObject({ args: { action: "open" } });
    const admit = () => {
      const call = rescueCall();
      if (call?.t !== "call") throw new Error("expected rescue action");
      t.push({ t: "result", id: call.id, response: { protocol_version: 0, operation_id: "gateway", ok: true, result: { accepted: true } } });
    };
    await act(async () => t.push({ t: "result", id: rescueCall()!.id, error: { code: "busy", message: "Rescue action refused" } }));
    await waitForCondition("Rescue refusal is displayed", () => el.querySelector('[role="alert"]')?.textContent?.includes("Rescue action refused"));
    act(() => el.querySelector<HTMLElement>(".help-chat summary")!.click());
    await act(async () => admit());
    await act(async () => t.push({ t: "rescue_state", state: { ...closed, starting: true } }));
    const panel = el.querySelector(".help-chat");
    await act(async () => t.push({ ...desktop, owner: connected }));
    expect(el.querySelector(".help-chat")).toBe(panel);
    expect(panel?.textContent).toContain("Core is ready.");
    const session = "1700000000.000000000";
    await act(async () => t.push({ t: "rescue_state", state: { ...closed, session } }));
    act(() => button(el, "Close")!.click());
    expect(rescueCall()).toMatchObject({ args: { action: "close", session } });
    await act(async () => admit());
    await act(async () => t.push({ t: "rescue_state", state: { ...closed, session, closing: true } }));
    expect(el.querySelector(".help-chat")).toBeNull();
    expect(el.querySelector(".shell")).not.toBeNull();
    await act(async () => t.push({ t: "rescue_state", state: { ...closed, problem: "Cannot write Thread export" } }));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Cannot write Thread export");
    act(() => button(el, "Dismiss")!.click());
    expect(el.querySelector('[role="alert"]')?.textContent ?? "").not.toContain("Cannot write Thread export");
    expect(t.sent.filter(frame => frame.t === "call" && frame.command === "rescue.action" && (frame.args as { action: string }).action === "close")).toHaveLength(1);
  } finally { model.dispose(); data.stop(); }
});


it("shows the same saved first rescue row in two views without either sending it", async () => {
  const { model, data } = await fixtureModel({ lang: "en" });
  const startupRecord = JSON.stringify({ version: 1, stage: "database", interruption: "reopen_database" });
  const views = [new FakeTransport(), new FakeTransport()].map(transport => ({ transport, el: document.createElement("div") }));
  try {
    for (const { transport, el } of views) {
      document.body.appendChild(el);
      act(() => render(<RescueConversation main={model} session="rescue" thread="lead" transport={transport} />, el));
      const db = fixtureDb();
      db.history.lead = [{ node_id: "seed", kind: "user", excerpt: startupRecord, provenance: { sender: { kind: "human" } } }];
      await act(async () => {
        transport.open();
        transport.push({ t: "hello", bridge_version: "0.9.1", owner: { state: "connected", info: { protocol_version: 85, instance_id: "i1", capabilities: ["history.window"] } } });
        await settle(transport, db);
      });
    }
    await waitForCondition("each Rescue view shows the saved startup record", () => views.every(({ el }) => el.textContent?.includes(startupRecord)));
    for (const { transport } of views) expect(transport.calls("message.send")).toHaveLength(0);
  } finally {
    for (const { el } of views) { act(() => render(null, el)); el.remove(); }
    model.dispose(); data.stop();
  }
});

it.each(["watch first", "outcome first"])("publishes remaining storage without a reread and returns focus: %s", async (order) => {
  const { model, data, t } = await fixtureModel({ lang: "en" });
  const first = document.createElement("div");
  const second = document.createElement("div");
  document.body.append(first, second);
  const total = (sizes: number[]) => ({ count: sizes.length, bytes: sizes.reduce((sum, size) => sum + size, 0) });
  const empty = total([]);
  const guides = total([128, 128]);
  const remaining = total([40]);
  const initial = total([remaining.bytes, 56]);
  const watch = (rescue: typeof empty) => t.push({ t: "rescue_state", state: {
    starting: false, closing: false, session: null, thread: null, problem: null, seed_problem: null,
    totals: { reports: empty, rescue, logs: empty, guides },
  } });
  const button = (root: ParentNode, label: string) => [...root.querySelectorAll("button")]
    .find(b => buttonAccessibleName(b) === label);
  const calls = () => t.calls("bridge.studio_storage");
  const dialog = () => first.querySelector('[role="alertdialog"]');
  try {
    act(() => {
      render(<OverlayHost><StudioStorage model={model} /></OverlayHost>, first);
      render(<OverlayHost><StudioStorage model={model} /></OverlayHost>, second);
    });
    const text = model.t.value;
    const label = (group: string) => text("studioStorage.deleteGroup", { group });
    const rescueDelete = label(text("studioStorage.rescue"));
    const guideDelete = label(text("studioStorage.guides"));
    const amount = ({ count, bytes }: typeof empty) => text("studioStorage.amount", { count, size: formatBytes(bytes) });
    const name = () => document.getElementById(dialog()!.getAttribute("aria-labelledby")!)?.textContent;
    const lists = calls().map(call => call.id);
    for (const call of calls()) await act(async () => t.ok(call.id, { accepted: true }));
    await act(async () => watch(initial));
    for (const view of [first, second]) {
      expect(view.textContent).toContain(amount(guides));
      expect(button(view, guideDelete)).toBeUndefined();
    }
    const deletes: number[] = [];
    const submit = (action: string) => {
      act(() => button(dialog()!, action)!.click());
      const latest = calls().at(-1)!;
      expect(latest.args).toEqual({ action: "delete", group: "rescue" });
      deletes.push(latest.id);
      return latest.id;
    };
    const opener = button(first, rescueDelete)!;
    act(() => opener.click());
    expect(document.activeElement).toBe(button(dialog()!, text("core.cancel")));
    const remove = submit(text("studioStorage.delete"));
    await act(async () => watch(remaining));
    await act(async () => t.push({ t: "result", id: remove, error: { code: "inventory_partially_removed", message: "fixture" } }));
    expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull();
    const partialName = name();
    expect(partialName).toBeTruthy();
    for (const view of [first, second]) {
      expect(view.textContent).toContain(amount(remaining));
      expect(view.textContent).not.toContain(amount(initial));
    }
    const retry = submit(text("studioStorage.retry"));
    await act(async () => t.push({ t: "result", id: retry, error: { code: "inventory_failed", message: "fixture" } }));
    expect(name()).toBeTruthy();
    expect(name()).not.toBe(partialName);
    const final = submit(text("studioStorage.retry"));
    expect(second.textContent).toContain(amount(remaining));
    const focusReturns: EventTarget[] = [];
    first.addEventListener("focusin", event => {
      if (event.target && !dialog()?.contains(event.target as Node)) focusReturns.push(event.target);
    });
    if (order === "watch first") await act(async () => watch(empty));
    await act(async () => t.ok(final, { accepted: true }));
    if (order === "outcome first") {
      expect(document.activeElement).toBe(button(first, rescueDelete));
      await act(async () => watch(empty));
    }
    expect(dialog()).toBeNull();
    expect(button(first, rescueDelete)).toBe(opener);
    expect(document.activeElement).toBe(opener);
    expect(focusReturns).toEqual([opener]);
    const reason = document.getElementById(opener.getAttribute("aria-describedby")!);
    expect(reason?.textContent).toBe(text("studioStorage.empty"));
    for (const view of [first, second]) {
      const unavailable = button(view, rescueDelete)!;
      expect(unavailable.getAttribute("aria-disabled")).toBe("true");
      act(() => unavailable.click());
    }
    expect(dialog()).toBeNull();
    expect(calls().map(call => call.id)).toEqual([...lists, ...deletes]);
  } finally {
    act(() => { render(null, first); render(null, second); });
    first.remove(); second.remove(); model.dispose(); data.stop();
  }
});

it("returns Storage focus to the heading when Delete is no longer a valid return target", async () => {
  const { model, data, t } = await fixtureModel({ lang: "en" });
  const el = document.createElement("div");
  document.body.append(el);
  const text = model.t.value;
  const button = (root: ParentNode, name: string) => [...root.querySelectorAll("button")]
    .find(node => buttonAccessibleName(node) === name)!;
  try {
    act(() => render(<OverlayHost><StudioStorage model={model} /></OverlayHost>, el));
    await act(async () => t.push({ t: "rescue_state", state: {
      starting: false, closing: false, session: null, thread: null, problem: null, seed_problem: null,
      totals: { reports: null, rescue: { count: 1, bytes: 40 }, logs: null, guides: null },
    } }));
    const opener = button(el, text("studioStorage.deleteGroup", { group: text("studioStorage.rescue") }));
    act(() => opener.click());
    const dialog = el.querySelector('[role="alertdialog"]')!;
    const cancel = button(dialog, text("core.cancel"));
    expect(document.activeElement).toBe(cancel);
    const heading = [...el.querySelectorAll("h3")].find(node => node.textContent === text("studioStorage.title"))!;
    const focusReturns: EventTarget[] = [];
    el.addEventListener("focusin", event => {
      if (event.target && !dialog.contains(event.target as Node)) focusReturns.push(event.target);
    });
    await act(async () => t.drop());
    expect(el.querySelector('[role="alertdialog"]')).toBeNull();
    const unavailable = button(el, text("studioStorage.deleteGroup", { group: text("studioStorage.rescue") }));
    expect(unavailable.isConnected).toBe(true);
    expect(unavailable.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(unavailable.getAttribute("aria-describedby")!)?.textContent).toBe(text("studioStorage.deleteUnavailable"));
    expect(document.activeElement).toBe(heading);
    expect(focusReturns).toEqual([heading]);
  } finally {
    act(() => render(null, el));
    el.remove(); model.dispose(); data.stop();
  }
});

it.each([
  { kind: "refused", reason: "message exceeds configured input limit" },
  { kind: "unconfirmed", reason: "Connection ended before reply" },
] as const)("shows startup send explanation and keeps normal chat usable: $kind", async ({ kind, reason }) => {
  const { model, data, t } = await fixtureModel({ lang: "en" });
  const transport = new FakeTransport();
  const el = document.createElement("div");
  document.body.appendChild(el);
  try {
    function MountedRescue() {
      const state = data.rescue.value;
      return state && <RescueChat model={model} mainReady={false} transport={transport} state={state} />;
    }
    act(() => render(<MountedRescue />, el));
    await act(async () => t.push({ t: "rescue_state", state: { starting: false, closing: false, session: "rescue", thread: "lead", problem: null, totals: null, seed_problem: { kind, reason } } }));
    await act(async () => {
      transport.open();
      transport.push({ t: "hello", bridge_version: "0.9.1", owner: { state: "connected", info: { protocol_version: 85, instance_id: "i1", capabilities: ["history.window"] } } });
      await settle(transport, fixtureDb());
    });
    expect(el.querySelector('[role="status"]')?.textContent).toContain(reason);
    expect(transport.calls("message.send")).toHaveLength(0);
    const box = el.querySelector("textarea")!;
    act(() => { box.value = "My own question"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => el.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click());
    const sends = transport.calls("message.send");
    expect(sends).toHaveLength(1);
    expect(sends[0]?.args).toMatchObject({ thread_id: "lead", text: "My own question" });
  } finally { act(() => render(null, el)); el.remove(); model.dispose(); data.stop(); }
});
