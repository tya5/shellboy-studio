// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import type { CallFrame } from "../../../data/test/harness";
import { translator, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

// The owner-wide Apps page over a loss, a restart, a refused read and a move (Studio #679): the accepted catalogue
// and the open detail stay; nothing opens from them until the current instance has confirmed them.
const tr = translator("en");
const held = new Set(["apps.list", "apps.launch.spec", "apps.open"]);
const connected = (instance_id: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id, operation_epoch: `epoch-${instance_id}`, capabilities: ["history.window", "events.named_request_fence"] } });
const board = { name: "board", title: "Board", thread: "lead" }, second = { name: "second", title: "Second", thread: "lead" };
const spec = { name: "board", title: "Board", params: [{ name: "note", label: "Note", kind: "text", required: true }] };

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;
afterEach(() => { if (host) act(() => render(null, host!)); host?.remove(); host = undefined; dispose?.(); dispose = undefined; });

async function page(route: { appName?: string; appQuery?: string; appRouteInvalid?: true } = {}) {
  const f = await fixtureModel({ route: "inbox", ownerResponds: call => !held.has(call.command) });
  dispose = () => f.model.dispose();
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true };
  const el = host = document.body.appendChild(document.createElement("div"));
  act(() => render(<App context={context} />, el));
  /** Settles when the page itself shows it. */
  const shown = (test: () => boolean) => new Promise<void>(resolve => {
    if (test()) return resolve();
    const seen = new MutationObserver(() => { if (test()) { seen.disconnect(); resolve(); } });
    seen.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  const ask = (command: string, match: (call: CallFrame) => boolean = () => true) => f.t.request(command, match);
  const cards = () => [...el.querySelectorAll<HTMLAnchorElement>(".app-card-title")].map(card => `${card.textContent}${card.getAttribute("aria-disabled") === "true" ? " (blocked)" : ""}`);
  const button = (label: string) => [...el.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === label);
  const sheet = () => el.ownerDocument.querySelector<HTMLDialogElement>("dialog[open]");
  const open = () => [...sheet()?.querySelectorAll<HTMLButtonElement>("button") ?? []].find(b => b.textContent?.trim() === tr("apps.open"));
  const answer = async (call: CallFrame | Promise<CallFrame>, result: unknown) => { const { id } = await call; act(() => f.t.ok(id, result)); };
  const list = ask("apps.list");
  const detail = ask("apps.launch.spec");
  act(() => f.model.applyRoute({ view: "apps", ...route }));
  return { ...f, el, shown, ask, answer, cards, button, sheet, open, list, detail };
}

it("keeps the catalogue over a loss and a restart, opens nothing from it until the new instance's page, and drops an App that is gone", async () => {
  const p = await page();
  await p.answer(p.list, { apps: [board, second] });
  await p.shown(() => p.cards().length === 2);
  expect(p.cards()).toEqual(["Board", "Second"]);

  // A loss is the status bar's: the cards stay, without a failure, and nothing opens from them.
  act(() => p.t.drop());
  await p.shown(() => p.cards()[0] === "Board (blocked)");
  expect(p.cards()).toEqual(["Board (blocked)", "Second (blocked)"]);
  expect(p.el.querySelector(".notice")).toBeNull();
  act(() => p.el.querySelector<HTMLAnchorElement>(".app-card-title")!.click());
  expect(p.model.route.value.appName).toBeUndefined();

  // A new instance of the same data directory: the kept cut is asked once and stays blocked until it answers.
  const confirming = p.ask("apps.list");
  act(() => { p.t.open(); p.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: connected("i2") }); });
  const read = await confirming;
  expect(p.cards()).toEqual(["Board (blocked)", "Second (blocked)"]);
  await p.answer(read, { apps: [board] });
  await p.shown(() => p.cards().join() === "Board");
  act(() => p.el.querySelector<HTMLAnchorElement>(".app-card-title")!.click());
  expect(p.model.route.value.appName).toBe("board");
});

it("shows a refused confirming read as the section's failure with its Retry, over the kept cards", async () => {
  const p = await page();
  await p.answer(p.list, { apps: [board, second] });
  await p.shown(() => p.cards().length === 2);
  const confirming = p.ask("apps.list");
  act(() => p.t.push({ t: "owner", event: "restarted", owner: connected("i2") }));
  const refused = await confirming;
  act(() => p.t.ownerError(refused.id, "owner_failed", "Catalogue unavailable"));
  await p.shown(() => !!p.el.querySelector(".notice"));
  expect(p.el.querySelector(".notice")!.textContent).toContain(tr("section.namedStale", { subject: tr("view.apps") }));
  expect(p.cards()).toEqual(["Board (blocked)", "Second (blocked)"]);
  const retry = p.button(tr("action.retry"))!;
  expect(retry.classList.contains("btn-retry")).toBe(true);
  const again = p.ask("apps.list");
  act(() => retry.click());
  await p.answer(again, { apps: [second] });
  await p.shown(() => p.cards().join() === "Second");
  expect(p.el.querySelector(".notice")).toBeNull();
});

it("drops the catalogue for another data directory before anything is asked", async () => {
  const p = await page();
  await p.answer(p.list, { apps: [board, second] });
  await p.shown(() => p.cards().length === 2);
  act(() => p.t.drop());
  const elsewhere = p.ask("apps.list");
  act(() => { p.t.open(); p.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-b", owner: connected("i2") }); });
  const read = await elsewhere;
  expect(p.cards()).toEqual([]);
  await p.answer(read, { apps: [{ name: "other", title: "Other", thread: "lead" }] });
  await p.shown(() => p.cards().join() === "Other");
});

it("keeps the open detail and its draft over a restart, refuses Open until the new instance has read it, and shows an App gone after the restart", async () => {
  const p = await page({ appName: "board" });
  await p.answer(p.list, { apps: [board, second] });
  await p.answer(p.detail, spec);
  await p.shown(() => !!p.open());
  const field = p.sheet()!.querySelector("input")!;
  act(() => { field.value = "Release notes"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(p.open()!.getAttribute("aria-disabled")).toBeNull();

  act(() => p.t.drop());
  await p.shown(() => p.open()?.getAttribute("aria-disabled") === "true");
  expect(p.sheet()!.querySelector("input")!.value).toBe("Release notes");
  act(() => { p.sheet()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

  const confirming = p.ask("apps.launch.spec"), listed = p.ask("apps.list");
  act(() => { p.t.open(); p.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: connected("i2") }); });
  const read = await confirming;
  expect(p.sheet()!.querySelector("input")!.value).toBe("Release notes");
  expect(p.open()!.getAttribute("aria-disabled")).toBe("true");
  act(() => { p.sheet()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(p.t.calls("apps.open")).toEqual([]);

  // The App is gone after the restart: the owner's refusal shows in the detail, Open stays blocked, and its card goes.
  act(() => p.t.ownerError(read.id, "unknown_app", "No app named board"));
  await p.answer(listed, { apps: [second] });
  await p.shown(() => !!p.sheet()?.textContent?.includes("Couldn't read this.") && p.cards().join() === "Second");
  expect(p.open()!.disabled).toBe(true);
  act(() => { p.sheet()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(p.t.calls("apps.open")).toEqual([]);
});

it("opens the kept detail's draft once the new instance has read the App again", async () => {
  const p = await page({ appName: "board" });
  await p.answer(p.list, { apps: [board] });
  await p.answer(p.detail, spec);
  await p.shown(() => !!p.open());
  const field = p.sheet()!.querySelector("input")!;
  act(() => { field.value = "Release notes"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const confirming = p.ask("apps.launch.spec");
  act(() => p.t.push({ t: "owner", event: "restarted", owner: connected("i2") }));
  await p.answer(confirming, spec);
  await p.shown(() => p.open()?.getAttribute("aria-disabled") === null);
  const opened = p.ask("apps.open");
  act(() => { p.sheet()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect((await opened).args).toMatchObject({ name: "board", params: { note: "Release notes" } });
});

it("reads a refused detail again from its own Retry, with the refusal and the draft in place, and gives a refused Open none", async () => {
  const p = await page({ appName: "board" });
  await p.answer(p.list, { apps: [board] });
  await p.answer(p.detail, spec);
  await p.shown(() => !!p.open());
  const field = p.sheet()!.querySelector("input")!;
  act(() => { field.value = "Release notes"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  const outcome = () => p.sheet()!.querySelector('[data-sheet-outcome="refused"]');
  const retry = () => [...outcome()?.querySelectorAll<HTMLButtonElement>("button") ?? []].find(b => b.querySelector("[data-icon-label]")?.textContent === tr("action.retry"));
  const confirming = p.ask("apps.launch.spec");
  act(() => p.t.push({ t: "owner", event: "restarted", owner: connected("i2") }));
  const refused = await confirming;
  act(() => p.t.ownerError(refused.id, "owner_failed", "App unavailable"));
  await p.shown(() => !!retry());
  expect(outcome()!.textContent).toContain("Couldn't read this.");

  // While it runs, nothing leaves the sheet: the refusal, its Retry (running) and the draft stay, and Open waits.
  const again = p.ask("apps.launch.spec"), notice = outcome(), pressed = retry()!;
  act(() => pressed.click());
  const read = await again;
  expect(outcome()).toBe(notice);
  expect(outcome()!.textContent).toContain("Couldn't read this.");
  expect(retry()).toBe(pressed);
  expect(pressed.getAttribute("aria-disabled")).toBe("true");
  expect(p.open()!.getAttribute("aria-disabled")).toBe("true");
  await p.answer(read, spec);
  await p.shown(() => !outcome());
  expect(p.sheet()!.querySelector("input")!.value).toBe("Release notes");
  expect(p.open()!.getAttribute("aria-disabled")).toBeNull();

  // The Open's own refusal is no read: no Retry, and the person presses Open again.
  const opened = p.ask("apps.open");
  act(() => { p.sheet()!.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  const { id } = await opened;
  act(() => p.t.ownerError(id, "owner_failed", "Open refused"));
  await p.shown(() => !!outcome()?.textContent?.includes("Couldn't open the app."));
  expect(outcome()!.querySelector("button")).toBeNull();
  expect(p.open()!.getAttribute("aria-disabled")).toBeNull();
});

it.each([["the same instance announced again", "i1"], ["a restarted Core", "i2"]])("opens the route's App again for %s, and shows no launch sheet over it", async (_, instance) => {
  const p = await page({ appName: "board", appQuery: "note=Release%20notes" });
  const opened = (session: string) => ({ name: "board", title: "Board", url: `/a/${session}/index.html`, thread: "lead", params: { note: "Release notes" }, labels: ["Release notes"] });
  const frame = () => p.el.querySelector("iframe")?.getAttribute("src");
  await p.shown(() => p.t.calls("apps.open").length === 1);
  await p.answer(p.t.calls("apps.open")[0]!, opened("first"));
  await p.shown(() => frame() === "/a/first/index.html");
  const again = p.ask("apps.open");
  act(() => p.t.push({ t: "owner", event: instance === "i1" ? "connected" : "restarted", owner: connected(instance) }));
  await p.answer(again, opened("second"));
  await p.shown(() => frame() === "/a/second/index.html");
  expect(p.sheet()).toBeNull();
  // The App the route opens directly needs no spec, so no spec read can be refused over it.
  expect(p.t.calls("apps.launch.spec")).toEqual([]);
});

it("names an open App by the words of the chosen values, and keeps the value in its address", async () => {
  const p = await page();
  const opening = p.ask("apps.open", call => {
    const args = call.args as { name?: string; params?: Record<string, string> };
    return args.name === "board" && args.params?.view === "board";
  });
  act(() => p.model.applyRoute({ view: "apps", appName: "board", appQuery: "view=board" }));
  await p.answer(opening, { name: "board", title: "Key shelf", url: "/a/first/index.html", thread: "lead", params: { view: "board" }, labels: ["Whole board"] });
  const link = () => p.el.querySelector('a[href="#/apps/board?view=board"]')?.textContent;
  await p.shown(() => p.el.querySelector(".apps-toolbar strong")?.textContent === "Key shelf: Whole board" && !!link()?.includes("Key shelf: Whole board"));
});

it("starts the open detail over for another data directory: its draft goes before the App is asked again", async () => {
  const p = await page({ appName: "board" });
  await p.answer(p.list, { apps: [board] });
  await p.answer(p.detail, spec);
  await p.shown(() => !!p.open());
  const field = p.sheet()!.querySelector("input")!;
  act(() => { field.value = "Release notes"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  act(() => p.t.drop());
  const elsewhere = p.ask("apps.launch.spec");
  act(() => { p.t.open(); p.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-b", owner: connected("i2") }); });
  const read = await elsewhere;
  expect(p.sheet()).toBeNull();
  await p.answer(read, spec);
  await p.shown(() => !!p.open());
  expect(p.sheet()!.querySelector("input")!.value).toBe("");
});

it("leaves an open App alone when the person comes back to it, though its spec can no longer be read", async () => {
  const p = await page({ appName: "board" });
  await p.answer(p.detail, { ...spec, params: [] });
  await p.shown(() => p.t.calls("apps.open").length === 1);
  await p.answer(p.t.calls("apps.open")[0]!, { name: "board", title: "Board", url: "/a/first/index.html", thread: "lead", params: {}, labels: [] });
  await p.shown(() => !!p.el.querySelector("iframe"));
  const frame = p.el.querySelector("iframe"), route = p.model.route.value;
  // From here on, any spec read is refused.
  p.t.onOwnerCall = call => { if (call.command === "apps.launch.spec") p.t.ownerError(call.id, "unknown_app", "No app named board"); };
  act(() => p.model.applyRoute({ view: "settings" }));
  await act(async () => { p.model.applyRoute(route); });
  expect(p.el.querySelector("iframe")).toBe(frame);
  expect(p.sheet()).toBeNull();
  expect([p.t.calls("apps.launch.spec").length, p.t.calls("apps.open").length]).toEqual([1, 1]);
});

it("shows a bad bookmark's refusal together with the form it asks the person to fill in", async () => {
  const p = await page({ appName: "board", appRouteInvalid: true });
  const detail = await p.detail;
  expect(p.sheet()).toBeNull();
  await p.answer(detail, spec);
  await p.shown(() => !!p.sheet());
  expect(p.sheet()!.textContent).toContain("This bookmark could not be read.");
  expect(p.open()).toBeDefined();
});
