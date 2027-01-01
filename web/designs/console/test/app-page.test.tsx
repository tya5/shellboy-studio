// @vitest-environment happy-dom
// Studio #734 cut 5: on the phone an App is a page of its own, with Back and one menu.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { HistoryEntries } from "../../../app/history-entries";
import { render } from "../../../test/mounted-render";
import { BrowserHistory } from "../../../test-support/browser-history";
import { domPublication } from "../../../test-support/dom-publication";
import { details, summary } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { parseRoute, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

/** The page on a phone, at the Thread "Attendance", over one tab's history. */
async function phone(refuses = false) {
  const browser: BrowserHistory = new BrowserHistory("#/conversation/lead", () => act(() => { entries.arrive(); f.model.applyRoute(parseRoute(browser.hash)); }));
  browser.refuses = refuses;
  const entries = new HistoryEntries(browser, hash => browser.replace(hash));
  entries.arrive(true);
  const f = await fixtureModel({ route: "conversation", threadId: "lead", capabilities: ["history.window"], ownerResponds: () => true,
    onNavigate: (hash, route, mode) => entries.write(route, hash, mode), back: () => entries.back(), configure(db) {
      db.threads = { lead: summary("lead", { title: "Attendance" }) };
      db.details.lead = details("lead", { title: "Attendance" });
      const plain = db.answer.bind(db);
      db.answer = call => call.command === "apps.list" ? { ok: true, result: { apps: [{ name: "board", title: "Board" }] } } : plain(call);
    } });
  let narrow = true;
  const changes = new Set<() => void>();
  vi.stubGlobal("matchMedia", (media: string) => ({ get matches() { return narrow; }, media,
    addEventListener: (_: string, change: () => void) => changes.add(change), removeEventListener: (_: string, change: () => void) => changes.delete(change) }));
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = ".shell{--thread-sidebar-mode:drawer} .off{display:none}";
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", panelCollapsed: false, weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(document.body, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const width = (phone: boolean) => { narrow = phone; for (const change of changes) change(); };
  const named = (label: string, scope = "button, a, [role=menuitem]") => [...document.querySelectorAll<HTMLElement>(scope)]
    .find(node => (node.getAttribute("aria-label") ?? node.textContent)?.trim() === label);
  const frame = () => document.querySelector<HTMLElement>(".app-frames iframe");
  const page = () => !!named("Back") && !!document.querySelector(".app-frames iframe:not(.off)");
  const region = () => document.querySelector("section.view")?.getAttribute("aria-label");
  const thread = () => document.querySelector("header.top h1")?.textContent === "Attendance";
  const focused = () => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent)?.trim();
  const card = () => document.querySelector<HTMLElement>(".apps-host:not(.off) .grid a");
  const press = (node: HTMLElement) => { node.focus(); node.click(); };
  const back = () => { named("Back")!.click(); browser.deliver(); };
  const menu = () => when(() => !!named("Open tabs", "[role=menuitem]"), () => press(document.querySelector<HTMLElement>("header.top button[aria-haspopup=menu]")!));
  const list = async (name: string) => {
    await menu();
    await when(() => !!named(name, ".document-tab-option-label"), () => named("Open tabs", "[role=menuitem]")!.click());
  };
  const choose = async (name: string, shown: () => boolean) => {
    await list(name);
    await when(shown, () => press(named(name, ".document-tab-option-label")!.closest("button")!));
  };
  const close = () => {
    act(() => render(null, root));
    root.remove(); style.remove();
    vi.unstubAllGlobals();
    f.model.dispose();
  };
  await when(thread, () => render(<App context={context} />, root));
  return { f, browser, when, named, frame, page, region, thread, focused, card, press, back, menu, list, choose, width, close };
}

it("goes back from an App to the screen it was opened from, and reaches every open document from its menu", async () => {
  const { f, when, named, frame, page, thread, focused, card, press, back, menu, choose, close } = await phone();
  try {
    await when(() => !!card(), () => f.model.navigate({ view: "apps" }));
    await when(() => page() && focused() === "Back", () => press(card()!));
    expect(document.querySelector("[role=tablist]")).toBeNull();
    await when(() => !!card() && focused() === "Apps", back);

    await when(thread, () => f.model.navigate({ view: "conversation", threadId: "lead" }));
    await when(page, () => f.model.navigate(parseRoute("#/apps/board?")));
    await when(() => thread() && focused() === "Attendance", back);
    // From a Thread, a chosen App has that Thread behind it.
    await choose("Board", () => page() && focused() === "Back");
    // On the App's page a chosen document takes that page's place, so nothing stands twice in the way back.
    await choose("Attendance", () => thread() && focused() === "Attendance");
    await choose("Board", page);
    await when(() => thread() && focused() === "Attendance", back);

    await choose("Board", page);
    await menu();
    await when(() => thread() && !frame(), () => named("Close tab", "[role=menuitem]")!.click());
  } finally { close(); }
});

it("keeps an App's tab when its closed Thread is asked for again, by Back or from the Thread list", async () => {
  const { f, browser, when, named, page, thread, focused, back, list, press, close } = await phone();
  const closed = async (askAgain: () => Promise<void>) => {
    await list("Attendance");
    const row = named("Attendance", ".document-tab-option-label")!.closest(".document-tab-list-row")!;
    await when(() => !!named("Close tab", "[role=menuitem]"), () => press(row.querySelector<HTMLElement>("[aria-haspopup=menu]")!));
    await when(() => page() && focused() === "Back", () => named("Close tab", "[role=menuitem]")!.click());
    await askAgain();
    await list("Board");
    await when(() => page() && focused() === "Back", () => press(named("Board", ".document-tab-option-label")!.closest("button")!));
  };
  try {
    await when(page, () => f.model.navigate(parseRoute("#/apps/board?")));
    await closed(() => when(thread, back));
    await closed(async () => {
      await when(() => !!named("Open thread list"), () => browser.follow(named("Inbox", ".tabbar a")!.getAttribute("href")!));
      await when(() => !!named("Attendance", "dialog[open] a"), () => press(named("Open thread list")!));
      await when(thread, () => browser.follow(named("Attendance", "dialog[open] a")!.getAttribute("href")!));
    });
  } finally { close(); }
});

it("shows nothing of an App that was left before it opened", async () => {
  const { f, when, named, region, thread, back, list, close } = await phone();
  const reply = (name: string, title: string) => ({ name, title, url: `/a/${name}/index.html`, session: name, params: {}, labels: [] });
  const held = async (name: string) => {
    const opening = f.t.request("apps.open", call => (call.args as { name: string }).name === name);
    await when(() => !!named("Back"), () => f.model.navigate(parseRoute(`#/apps/${name}?`)));
    return (await opening).id;
  };
  const late = async (id: number) => {
    const ended = f.t.request("apps.call", call => (call.args as { op: string }).op === "file.retire");
    f.t.ok(id, reply("third", "Late App"));
    await ended;
    expect(document.querySelector("dialog[open]")).toBeNull();
    await list("Attendance");
    expect(named("Late App", ".document-tab-option-label")).toBeUndefined();
  };
  try {
    const first = await held("third");
    await when(thread, back);
    await late(first);
    expect(thread()).toBe(true);

    const destination = await held("second");
    await when(() => region() === "Seating", () => f.t.ok(destination, reply("second", "Seating")));
    const other = await held("third");
    await when(() => region() === "Seating", back);
    await late(other);
    expect(region()).toBe("Seating");
  } finally { close(); }
});

it("starts and goes back to the Apps page where the browser refuses to keep state", async () => {
  const { f, browser, when, named, page, card, close } = await phone(true);
  try {
    await when(page, () => f.model.navigate(parseRoute("#/apps/board?")));
    await when(() => !!card(), () => named("Back")!.click());
    browser.deliver();
    expect(browser.hash).toBe("#/apps");
    expect(document.querySelector("header.top h1")?.textContent).toBe("Apps");
  } finally { close(); }
});

it("ends the open menu and its list when the header changes between phone and desktop", async () => {
  const { f, when, page, named, thread, back, menu, list, width, close } = await phone();
  const listed = () => !!named("Attendance", ".document-tab-option-label");
  try {
    await when(page, () => f.model.navigate(parseRoute("#/apps/board?")));
    await when(thread, back);
    await list("Attendance");
    await when(() => !listed(), () => width(false));
    act(() => width(true));
    expect(listed()).toBe(false);
    await menu();
    await when(() => !document.querySelector("[role=menuitem]"), () => width(false));
    act(() => width(true));
    expect(document.querySelector("[role=menuitem]")).toBeNull();
  } finally { close(); }
});

it("shows an App's errors beside the page's menu, which they open, and goes with the last one", async () => {
  const { f, when, named, page, focused, press, close } = await phone();
  const sign = (n: number) => named(`Errors in this app: ${n}`, "header.top button");
  const headerMenus = () => [...document.querySelectorAll("header.top button[aria-haspopup=menu]")].map(button => button.textContent);
  const report = (n: number) => { for (let i = 0; i < n; i++) f.model.apps.report("board", { kind: "script", message: "The packing list did not load", where: "app.js:3" }, ""); };
  const opened = () => !!named("Clear errors", "[role=menuitem]");
  try {
    await when(page, () => f.model.navigate(parseRoute("#/apps/board?")));
    expect(headerMenus()).toEqual([""]);
    await when(() => !!sign(1), () => report(1));
    expect(headerMenus()).toEqual(["1", ""]);
    await when(() => !!sign(12), () => report(11));
    expect(headerMenus()).toEqual(["12", ""]);

    const overflow = named("Thread row menu", "header.top button")!;
    await when(opened, () => press(sign(12)!));
    expect(document.querySelector("[role=menu]")?.textContent).toContain("The packing list did not load");
    await when(() => !opened() && document.activeElement === overflow, () => document.querySelector("[role=menu]")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));

    act(() => sign(12)!.focus());
    await when(() => !sign(12) && headerMenus().length === 1, () => f.model.apps.dismissErrors("board", ""));
    expect(document.activeElement).toBe(overflow);
    expect(focused()).toBe("Thread row menu");
  } finally { close(); }
});
