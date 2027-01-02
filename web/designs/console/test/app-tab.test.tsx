// @vitest-environment happy-dom
// Studio #734 cut 4: an App is a tab of the conversation area, beside its Thread, with one frame for its whole life.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { HistoryEntries } from "../../../app/history-entries";
import { render } from "../../../test/mounted-render";
import { domPublication } from "../../../test-support/dom-publication";
import { details, summary } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { parseRoute, type DesignContext, type Prefs } from "../../../ui-core/src";
import { appDocument } from "../../../ui-core/src/arrangement";
import { DESIGNS } from "../../registry";
import { altChord } from "../../../test/native-key-modifiers";
import { App } from "../screens/App";

it("opens an App by its address as a tab beside its Thread, shows it through a split and another view, and closes it with its tab", async () => {
  const writes: string[] = [];
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], ownerResponds: () => true,
    onNavigate: hash => writes.push(hash), configure(db) {
      db.threads = { lead: summary("lead", { title: "Attendance" }) };
      db.details.lead = details("lead", { title: "Attendance" });
    } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const doc = root.ownerDocument;
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(doc.body, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const click = (node: HTMLElement) => node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  const frame = () => root.querySelector<HTMLIFrameElement>(".app-frames iframe");
  const shown = () => !!frame() && !frame()!.matches(".off");
  const tab = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].some(tab => tab.textContent?.trim() === name);
  const panes = () => root.querySelectorAll(".conversation-columns > .convo").length;
  const current = () => root.querySelector('nav a[aria-current="page"]')?.textContent?.trim();
  const item = (label: string) => [...doc.querySelectorAll<HTMLElement>("[role=menuitem]")].find(row => row.textContent?.trim() === label);
  const rowMenu = (name: string) => [...doc.querySelectorAll<HTMLElement>(".document-tab-list-row")].find(row => row.textContent?.includes(name))?.querySelector<HTMLElement>("button[aria-haspopup=menu]");
  try {
    f.model.setConversationSize({ width: 1200, height: 800 });
    await when(() => !!root.querySelector("[data-conversation-composer]"), () => render(<App context={context} />, root));

    await when(shown, () => f.model.applyRoute(parseRoute("#/apps/board?")));
    expect(tab("Attendance") && tab("Board")).toBe(true);
    expect(current()).toBe("Conversation");
    // A pane that shows an App asks for no Thread under the App's key.
    expect(f.t.calls("thread.get").some(call => String((call.args as { thread_id: string }).thread_id).startsWith("app:"))).toBe(false);

    // The shown document, of either kind, has no row to open it in a tab; one in the background has.
    const openMenu = async (name: string) => {
      if (!rowMenu(name)) await when(() => !!rowMenu(name), () => click(root.querySelector<HTMLElement>(".document-tab-list")!));
      await when(() => rowMenu(name)!.getAttribute("aria-expanded") === "true" && !!item("Close tab"), () => click(rowMenu(name)!));
    };
    const closeMenu = (name: string) => when(() => !item("Close tab"), () => click(rowMenu(name)!));
    const offers = async (name: string) => { await openMenu(name); const offered = !!item("Open in a tab"); await closeMenu(name); return offered; };
    expect(await offers("Attendance")).toBe(true);
    expect(await offers("Board")).toBe(false);
    await when(() => !shown(), () => f.model.applyRoute(parseRoute("#/conversation/lead")));
    expect(await offers("Board")).toBe(true);
    expect(await offers("Attendance")).toBe(false);
    await when(shown, () => f.model.applyRoute(parseRoute("#/apps/board?")));

    await openMenu("Board");
    // The Thread keeps its own composer in its pane.
    await when(() => panes() === 2 && !!root.querySelector("[data-conversation-composer]"), () => click(item("Open to the right")!));
    expect(shown()).toBe(true);

    const pressAlt = (digit: number) => {
      const e = altChord({ key: String(digit), code: `Digit${digit}`, bubbles: true, cancelable: true });
      act(() => { doc.body.dispatchEvent(e); });
      return e.defaultPrevented;
    };
    (doc.activeElement as HTMLElement)?.blur();
    expect(pressAlt(9)).toBe(false);
    frame()!.focus();
    expect(doc.activeElement).toBe(frame());
    expect(pressAlt(3)).toBe(false);
    frame()!.blur();
    await when(() => !shown() && current() === "Inbox", () => { expect(pressAlt(3)).toBe(true); });
    await when(shown, () => f.model.applyRoute(parseRoute("#/apps/board?")));

    await when(() => !frame() && !tab("Board"), () => click(root.querySelector<HTMLElement>('button[aria-label="Close Board"]')!));
    expect(writes.at(-1)).toBe("#/conversation/lead");
  } finally {
    act(() => render(null, root));
    root.remove();
    f.model.dispose();
  }
});

it("says in its pane why an address was refused, asks the same again on Retry, and offers Open once another App has the launch", async () => {
  let refuse = true;
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], ownerResponds: () => true, configure(db) {
    db.threads = { lead: summary("lead", { title: "Attendance" }) };
    db.details.lead = details("lead", { title: "Attendance" });
    const plain = db.answer.bind(db);
    db.answer = call => call.command === "apps.open" && refuse ? { ok: false, code: "temporary_failure" } : plain(call);
  } });
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(root.ownerDocument.body, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const button = (label: string) => [...root.querySelectorAll<HTMLElement>(".convo .notice button")].find(b => b.textContent?.trim() === label);
  try {
    f.model.setConversationSize({ width: 1200, height: 800 });
    await when(() => !!root.querySelector("[data-conversation-composer]"), () => render(<App context={context} />, root));
    await when(() => !!button("Retry") && !!button("Close tab"), () => f.model.applyRoute(parseRoute("#/apps/board?note=one")));
    expect(root.ownerDocument.querySelector("dialog[open]")).toBeNull();
    const asked = f.t.calls("apps.open").length;
    await when(() => f.t.calls("apps.open").length > asked && !!button("Retry"), () => button("Retry")!.click());
    // Another App started in the next pane takes the one launch: the refused pane offers Open, which asks again.
    act(() => { f.model.conversationTabAct({ kind: "right", id: "lead" }); });
    refuse = false;
    await when(() => !!root.querySelector(".app-frames iframe:not(.off)") && !!button("Open"), () => f.model.applyRoute(parseRoute("#/apps/second?")));
    expect(button("Close tab")).toBeTruthy();
    await when(() => root.querySelectorAll(".app-frames iframe:not(.off)").length === 2, () => button("Open")!.click());
  } finally {
    act(() => render(null, root));
    root.remove();
    f.model.dispose();
  }
});

const boardLink = (call: { args?: unknown }) => (call.args as { folder?: string } | undefined)?.folder === "repo-board";
const boardSpec = (call: { args?: unknown }) => (call.args as { name?: string } | undefined)?.name === "board";
const boardValidation = (call: { args?: unknown }) => {
  const args = call.args as { name?: string; folder_key?: string; focus_only?: boolean } | undefined;
  return args?.name === "board" && args.folder_key === "board-folder" && args.focus_only === true;
};

async function mountedBoard() {
  let holdSpec = false;
  const previousUrl = location.href, previousState = history.state;
  const entries = new HistoryEntries(history, hash => location.replace(hash));
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"],
    onNavigate: (hash, route, mode) => entries.write(route, hash, mode),
    ownerResponds: call => !(call.command === "apps.link.resolve" && boardLink(call))
      && !(call.command === "apps.open" && boardValidation(call))
      && !(call.command === "apps.launch.spec" && holdSpec && boardSpec(call)),
    configure(db) {
      db.threads = { lead: summary("lead", { title: "Attendance" }), next: summary("next", { title: "Next Thread" }) };
      db.details.lead = details("lead", { title: "Attendance" });
      db.details.next = details("next", { title: "Next Thread" });
      db.history.lead = [{ node_id: "link", kind: "assistant_response", selection: { ordinal: 0 },
        items: [{ kind: "text", item_identity: "app-link", text: "[Open this board](shellboy-app:repo-board)", text_complete: true }] }];
    } });
  const applyLocation = () => { entries.arrive(); f.model.applyRoute(parseRoute(location.hash, entries.state)); };
  window.addEventListener("hashchange", applyLocation);
  const host = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => false };
  const when = async (visible: () => boolean, action: () => void) => {
    const shown = domPublication(host, visible);
    try { act(action); await shown.promise; } finally { shown.dispose(); }
  };
  f.model.setConversationSize({ width: 1200, height: 800 });
  const frame = () => host.querySelector<HTMLIFrameElement>('iframe[title="Board"]');
  const shown = () => {
    const content = frame();
    return !!content?.id && host.querySelector(`[role="tabpanel"][aria-owns="${content.id}"]`)?.checkVisibility() === true;
  };
  const tab = (name: string) => [...host.querySelectorAll('[role="tab"]')].find(tab => tab.textContent?.trim() === name);
  const link = () => [...host.querySelectorAll("button")].find(button => button.textContent?.includes("Open this board") && button.checkVisibility());
  return { ...f, host, when, frame, shown, tab, link, holdSpec: () => { holdSpec = true; },
    render: () => render(<App context={context} />, host),
    end() {
      window.removeEventListener("hashchange", applyLocation);
      history.replaceState(previousState, "", previousUrl);
      act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop();
    } };
}

it("keeps navigation working when a delayed App link moves the current singleton pane", async () => {
  const p = await mountedBoard();
  try {
    await p.when(() => !!p.link(), p.render);
    await p.when(p.shown, () => p.model.navigate(parseRoute("#/apps/board?")));
    await p.when(() => !!p.link() && p.shown(), () => p.model.conversationTabAct({ kind: "right", id: appDocument("board", "") }));
    // Start in the Thread, then enter the App while its folder validation is held.
    act(() => p.link()!.focus());
    const resolved = p.t.request("apps.link.resolve", boardLink);
    act(() => p.link()!.click());
    const lookup = await resolved;
    const validating = p.t.request("apps.open", boardValidation);
    act(() => p.t.ok(lookup.id, { name: "board", folder_key: "board-folder" }));
    const validation = await validating;
    act(() => { p.frame()!.focus(); window.dispatchEvent(new Event("blur")); });
    await p.when(() => !p.link() && p.shown(), () => p.t.ok(validation.id, { name: "board", folder_key: "board-folder" }));
    const next = p.host.querySelector<HTMLAnchorElement>('a[href="#/conversation/next"]')!;
    expect(next).not.toBeNull();
    await p.when(() => p.host.querySelector('.conversation-header h1')?.textContent?.trim() === "Next Thread", () => next.click());
  } finally { p.end(); }
});

it("replaces a bare App address request with the already open document", async () => {
  const p = await mountedBoard();
  try {
    await p.when(() => !!p.link(), p.render);
    await p.when(p.shown, () => p.model.navigate(parseRoute("#/apps/board?")));
    p.holdSpec();
    const requested = p.t.request("apps.launch.spec", boardSpec);
    await p.when(() => p.tab("board")?.getAttribute("aria-selected") === "true", () => p.model.applyRoute(parseRoute("#/apps/board")));
    const spec = await requested;
    expect(p.tab("board")).toBeDefined();
    await p.when(() => p.tab("Board")?.getAttribute("aria-selected") === "true" && p.shown(),
      () => p.t.ok(spec.id, { name: "board", title: "Board", params: [] }));
    expect(p.tab("board")).toBeUndefined();
  } finally { p.end(); }
});

it("shows and dismisses Reload refusal and uncertain Send independently", async () => {
  const { model, data, t } = await fixtureModel({ route: "apps", ownerResponds: () => true, operationEpoch: "i1.0", announceMutations: false, configure(db) { db.details.lead = details("lead", { title: "Lead" }); } });
  const host = document.body.appendChild(document.createElement("div"));
  const text = model.t.peek();
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const notice = (words: string) => [...host.querySelectorAll<HTMLElement>("[role=alert]")].find(el => el.textContent?.includes(words));
  const when = async (published: () => boolean, action: () => void) => {
    const seen = domPublication(document.body, published);
    try { act(action); await seen.promise; } finally { seen.dispose(); }
  };
  const item = (words: string) => [...document.querySelectorAll<HTMLElement>('[role=menuitem]')].find(el => el.textContent?.trim() === words);
  const click = (el: HTMLElement) => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); };
  const button = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(el => el.getAttribute("aria-label") === label);
  const openMenu = async (words: string) => {
    const label = text("convo.openTabs");
    const menu = () => [...document.querySelectorAll('[role="dialog"]')].find(el => el.getAttribute("aria-label") === label);
    if (!menu()) await when(() => !!menu(), () => click(button(host, label)!));
    await when(() => !!item(words), () => click(button(menu()!, text("thread.rowMenu"))!));
  };
  try {
    model.setConversationSize({ width: 1200, height: 800 });
    await when(() => !!host.querySelector('iframe'), () => {
      model.applyRoute(parseRoute("#/apps/board?")); render(<App context={context} />, host);
    });
    act(() => model.apps.report("board", { kind: "script", message: "Board fixture failure", where: undefined }));
    const reload = text("apps.reloadTab");
    await openMenu(reload);
    const reloading = t.request("apps.open", c => (c.args as { name: string }).name === "board");
    act(() => click(item(reload)!));
    const reloadCall = await reloading;
    const reloadWords = text("refusal.action.app.open");
    await when(() => !!notice(reloadWords), () => t.ownerError(reloadCall.id, "temporary_failure"));
    const send = text("apps.sendErrors");
    await openMenu(send);
    const sent = t.request("message.send", c => {
      const args = c.args as { thread_id: string; text: string };
      return args.thread_id === "lead" && args.text.includes("artifact board") && args.text.includes("Board fixture failure");
    });
    act(() => click(item(send)!));
    const call = await sent;
    const warning = text("refusal.kind.unconfirmed");
    const visible = domPublication(host, () => !!notice(warning));
    try {
      await act(async () => { t.announce(call.id, "app-report"); t.drop(); });
      await visible.promise;
    } finally { visible.dispose(); }
    expect(notice(reloadWords)).toBeTruthy();
    act(() => notice(reloadWords)!.querySelector("button")!.click());
    expect(notice(reloadWords)).toBeUndefined();
    expect(notice(warning)).toBeTruthy();
    act(() => notice(warning)!.querySelector("button")!.click());
    expect(notice(warning)).toBeUndefined();
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});
