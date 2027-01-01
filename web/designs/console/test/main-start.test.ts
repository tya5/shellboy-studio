// @vitest-environment happy-dom
// The page entry itself: what opens when Studio starts (Studio issue 764).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeOwnerDb, FakeTransport, details, respondAsOwner, summary } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import type { OwnerState } from "../../../data/src/protocol";
import type { StartSelection } from "../../../ui-core/src/start-selection";

type Reply = (response: Response) => void;
const connected = (instance: string): OwnerState => ({ state: "connected", info: { protocol_version: 5, instance_id: instance, operation_epoch: instance,
  capabilities: ["history.window", "events.named_request_fence"] } });
const standard = { kind: "standard", revision: "standard" };
const kept = (artifact_id: string, title: string) => ({ kind: "kept", revision: "a".repeat(64), record: { version: 1, artifact_id, title } });

let transport: FakeTransport;
let db: FakeOwnerDb;
/** Answers for one App command before the plain ones; undefined leaves it to them. */
let refuse: ((command: string) => { ok: false; code: string } | undefined) | undefined;
let params: unknown[];
let mode: object;
/** The first read of the sign-in mode has no answer. */
let modeUnread: boolean;
let choices: { directory: string | null; reply: Reply }[];
let arrived: (() => void) | undefined;
const undo: (() => void)[] = [];

/** The page's next request for one directory's start choice. */
async function choiceRequest(directory: string) {
  for (;;) {
    const index = choices.findIndex(choice => choice.directory === directory);
    if (index >= 0) return choices.splice(index, 1)[0]!;
    await new Promise<void>(resolve => { arrived = resolve; });
  }
}
const shown = async (predicate: () => boolean) => {
  const publication = domPublication(document, predicate);
  try { await publication.promise; } finally { publication.dispose(); }
};
const says = (text: string) => document.body.textContent!.includes(text);
const hello = (directory: string, owner: OwnerState) => transport.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: directory, owner });
const reconnect = (directory: string, owner: OwnerState) => { transport.drop(); transport.open(); hello(directory, owner); };

async function openPage(hash = "") {
  history.replaceState(null, "", `/${hash}`);
  const start = transport.start.bind(transport);
  const started = new Promise<void>(resolve => { transport.start = handlers => { start(handlers); resolve(); }; });
  await import("../../../app/main");
  await started;
  transport.open();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { queueMicrotask(() => run(0)); return 1; });
  document.body.innerHTML = '<div id="root"></div>';
  localStorage.clear();
  sessionStorage.clear();
  db = new FakeOwnerDb();
  db.threads = { t: summary("t", { title: "Release 2.4" }) };
  db.details.t = details("t", { title: "Release 2.4" });
  refuse = undefined;
  params = [];
  mode = { authentication_required: true };
  modeUnread = false;
  const plain = db.answer.bind(db);
  db.answer = call => refuse?.(call.command) ?? (call.command === "apps.launch.spec" ? { ok: true, result: { name: "today", title: "Today, renamed", params } }
    : call.command === "apps.open" ? { ok: true, result: { name: "today", title: "Today, renamed", params: {}, labels: [], url: "about:blank#app", session: "s1" } } : plain(call));
  transport = new FakeTransport();
  respondAsOwner(transport, db);
  vi.doMock("../../../data/src/transport", async original => ({ ...await original<object>(), WebSocketTransport: function () { return transport; } }));
  choices = [];
  vi.stubGlobal("fetch", (path: string) => {
    if (path === "/auth-mode") {
      const answer = modeUnread ? new Response(null, { status: 503 }) : Response.json(mode);
      modeUnread = false;
      return Promise.resolve(answer);
    }
    const url = new URL(path, "http://studio.test");
    if (url.pathname !== "/start-selection") return Promise.resolve(new Response(null, { status: 404 }));
    return new Promise<Response>(reply => {
      choices.push({ directory: url.searchParams.get("directory"), reply });
      queueMicrotask(() => arrived?.());
    });
  });
  const listen = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    listen(type, listener, options);
    undo.push(() => window.removeEventListener(type, listener, options));
  });
});
afterEach(() => {
  for (const remove of undo.splice(0)) remove();
  transport.stop();
  document.body.replaceChildren();
  vi.doUnmock("../../../data/src/transport");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The page is as narrow as a phone. */
const phone = () => {
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: true, media, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  document.body.appendChild(document.createElement("style")).textContent = ".shell{--thread-sidebar-mode:drawer}";
};
const answer = async (choice: unknown, directory = "/data/a") => (await choiceRequest(directory)).reply(Response.json(choice));
const tabs = () => [...document.querySelectorAll('[role="tab"]')].map(tab => tab.textContent?.trim());
const selected = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim();
const title = () => document.querySelector("header.top h1")?.textContent?.trim();
const frame = () => document.querySelector(".app-frames iframe:not(.off)");
/** The page's own start choice, from its first read on. */
async function startOwner() {
  const { StartSelection } = await import("../../../ui-core/src/start-selection");
  const read = vi.spyOn(StartSelection.prototype, "read");
  return () => read.mock.contexts[0] as StartSelection;
}
const reaches = <T,>(fact: { subscribe(fn: (value: T) => void): () => void }, wanted: (value: T) => boolean) => new Promise<void>(resolve => {
  const stop = fact.subscribe(value => { if (wanted(value)) { resolve(); queueMicrotask(() => stop()); } });
});
const opened = (command: string) => transport.sent.filter(sent => sent.t === "call" && sent.command === command).length;
const back = async (predicate: () => boolean) => { history.back(); await shown(predicate); };

it("opens the chosen App once, with the conversation as the tab beside it and the screen before it", async () => {
  await openPage();
  hello("/data/a", connected("a"));
  await answer(kept("today", "Today"));
  await shown(() => !!frame());
  expect(tabs()).toEqual(["Release 2.4", "Today, renamed"]);
  expect(selected()).toBe("Today, renamed");
  expect(location.hash).toBe("#/apps/today?");
  await back(() => selected() === "Release 2.4");
  expect(location.hash).toBe("#/conversation/t");
  // The intent ended with the App: a new connection opens nothing again.
  reconnect("/data/a", connected("a-again"));
  await answer(kept("today", "Today"));
  await shown(() => says("Connected"));
  expect(location.hash).toBe("#/conversation/t");
  expect(opened("apps.open")).toBe(1);
});

it.each([["a desktop", false], ["a phone", true]])("goes back to the page of no Thread on %s, and forward to the App", async (_, narrow) => {
  if (narrow) phone();
  db.threads = {};
  await openPage();
  hello("/data/a", connected("a"));
  await answer(kept("today", "Today"));
  await shown(() => !!frame());
  if (!narrow) expect(tabs()).toEqual(["Today, renamed"]);
  document.querySelector<HTMLElement>("[data-page-back]")?.focus();
  await back(() => !frame() && says("New thread"));
  expect(location.hash).toBe("#/conversation");
  expect(document.activeElement).toBe(document.body);
  expect(tabs()).toEqual([]);
  history.forward();
  await shown(() => !!frame());
  expect(opened("apps.open")).toBe(1);
});

it.each([["a gateway", false], ["OIDC", true]])("offers no choice on a page that a Team front serves with %s", async (_, team_oidc) => {
  mode = { authentication_required: true, team: true, team_oidc };
  await openPage();
  hello("/data/a", connected("a"));
  await shown(() => title() === "Release 2.4");
  location.hash = "#/settings/general";
  await shown(() => says("Locations"));
  expect(says("Startup")).toBe(false);
  expect(choices).toEqual([]);
});

it("offers no choice while the sign-in mode is unknown, nor once it turns out to be a Team's", async () => {
  modeUnread = true;
  mode = { authentication_required: true, team: true, team_oidc: false };
  await openPage();
  hello("/data/a", connected("a"));
  await shown(() => title() === "Release 2.4");
  location.hash = "#/settings/general";
  await shown(() => says("Locations"));
  expect(says("Startup")).toBe(false);
  expect(choices).toEqual([]);
});

it("starts with the conversation when the sign-in mode could not be read, and offers the choice once it is", async () => {
  modeUnread = true;
  await openPage();
  hello("/data/a", connected("a"));
  await answer(kept("today", "Today"));
  await shown(() => title() === "Release 2.4");
  location.hash = "#/settings/general";
  await shown(() => says("Startup") && says("Today"));
  expect(opened("apps.launch.spec")).toBe(0);
});

it("opens the chosen App on a phone without moving the focus, and Back still gives it to the conversation's title", async () => {
  phone();
  await openPage();
  hello("/data/a", connected("a"));
  await answer(kept("today", "Today"));
  const leave = () => document.querySelector<HTMLButtonElement>("[data-page-back]");
  await shown(() => !!frame() && !!leave());
  expect(document.activeElement).toBe(document.body);
  leave()!.focus();
  leave()!.click();
  await shown(() => document.activeElement?.matches("header.top h1") === true);
  expect(document.activeElement?.textContent).toContain("Release 2.4");
});

it.each([["no choice", () => Response.json(standard)], ["a broken record", () => Response.json({ kind: "broken", revision: "b".repeat(64), reason: "malformed" })],
  ["a failed read", () => new Response(null, { status: 503 })]] as const)("shows the conversation with %s", async (_, response) => {
  await openPage();
  hello("/data/a", connected("a"));
  (await choiceRequest("/data/a")).reply(response());
  await shown(() => !!document.querySelector("[data-conversation-composer]"));
  expect(opened("apps.launch.spec")).toBe(0);
  expect(says("Could not read the first screen")).toBe(false);
});

it("asks for the values a chosen App now needs, and opens nothing before they are given", async () => {
  params = [{ name: "month", label: "Month", kind: "text", required: true }];
  await openPage();
  hello("/data/a", connected("a"));
  await answer(kept("today", "Today"));
  const field = () => document.querySelector('dialog form[aria-label="Today, renamed"] input');
  await shown(() => !!field());
  expect(document.activeElement).toBe(field());
  expect(opened("apps.open")).toBe(0);
  expect(tabs()).toEqual(["Release 2.4", "Today"]);
});

it("names an App that cannot be read by its kept title, asks again on Retry, and does not start it after that", async () => {
  refuse = command => command === "apps.launch.spec" ? { ok: false, code: "unknown_app" } : undefined;
  await openPage();
  hello("/data/a", connected("a"));
  await answer(kept("today", "Today"));
  const retry = () => [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(button => button.textContent?.trim() === "Retry");
  await shown(() => !!retry());
  expect(document.querySelector("dialog h2")?.textContent).toBe("Today");
  // Nobody pressed anything: the sheet has the focus, not its close icon.
  expect(document.activeElement).toBe(document.querySelector("dialog[open]"));
  expect(tabs()).toEqual(["Release 2.4", "Today"]);
  refuse = undefined;
  retry()!.click();
  await shown(() => !!frame());
  expect(selected()).toBe("Today, renamed");
});

it("leaves the person where they went before the App could open", async () => {
  await openPage();
  hello("/data/a", { state: "unreachable" });
  await answer(kept("today", "Today"));
  location.hash = "#/inbox";
  await shown(() => document.querySelector('nav a[aria-current="page"]')?.textContent?.includes("Inbox") === true);
  // Coming back to the same address is a navigation too.
  await back(() => document.querySelector('nav a[aria-current="page"]')?.textContent?.includes("Conversation") === true);
  transport.push({ t: "owner", event: "connected", owner: connected("a") });
  // The answer was held before Core came: with the Thread of the connected Core on screen, the App had its chance.
  await shown(() => title() === "Release 2.4");
  expect(opened("apps.launch.spec")).toBe(0);
});

it("waits for Core, also when the same one leaves and comes back first", async () => {
  await openPage();
  hello("/data/a", { state: "unreachable" });
  await answer(kept("today", "Today"));
  reconnect("/data/a", { state: "unreachable" });
  await answer(kept("today", "Today"));
  expect(opened("apps.launch.spec")).toBe(0);
  transport.push({ t: "owner", event: "connected", owner: connected("a") });
  await shown(() => !!frame());
  expect(selected()).toBe("Today, renamed");
});

it("opens nothing from an earlier read while the one after a reconnect is out, nor when it fails, and Settings keeps the App", async () => {
  const start = await startOwner();
  await openPage();
  hello("/data/a", { state: "unreachable" });
  await answer(kept("today", "Today"));
  await reaches(start().choice, choice => choice?.kind === "kept");
  reconnect("/data/a", connected("a"));
  const again = await choiceRequest("/data/a");
  await shown(() => says("Connected") && says("Release 2.4"));
  expect(opened("apps.launch.spec")).toBe(0);
  again.reply(new Response(null, { status: 503 }));
  await reaches(start().newest, newest => newest === "failed");
  expect(start().starting.value).toBe(false);
  await shown(() => title() === "Release 2.4" && !!document.querySelector("[data-conversation-composer]"));
  expect(opened("apps.launch.spec")).toBe(0);
  location.hash = "#/settings/general";
  await shown(() => says("Startup") && says("Today"));
  expect(opened("apps.launch.spec")).toBe(0);
});

it("opens nothing from a choice of the directory before, nor of the one that took its place", async () => {
  await openPage();
  hello("/data/a", { state: "unreachable" });
  const first = await choiceRequest("/data/a");
  reconnect("/data/b", connected("b"));
  await answer(kept("tomorrow", "Tomorrow"), "/data/b");
  first.reply(Response.json(kept("today", "Today")));
  await shown(() => title() === "Release 2.4");
  expect(opened("apps.launch.spec")).toBe(0);
  // Its Settings name the choice of the directory in use, so that one's answer had arrived.
  location.hash = "#/settings/general";
  await shown(() => says("Tomorrow"));
  expect(opened("apps.launch.spec")).toBe(0);
});

it("does not ask what opens at startup for a page that came with an address", async () => {
  await openPage("#/inbox");
  hello("/data/a", connected("a"));
  await answer(kept("today", "Today"));
  await shown(() => says("Connected"));
  expect(location.hash).toBe("#/inbox");
  expect(opened("apps.launch.spec")).toBe(0);
});

it("knows no Home address any more", async () => {
  await openPage("#/home");
  hello("/data/a", connected("a"));
  await shown(() => !!document.querySelector("[data-conversation-composer]"));
});
