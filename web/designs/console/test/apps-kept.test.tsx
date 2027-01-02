// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { pendingReply, type CallFrame } from "../../../data/test/harness";
import { translator, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { signOut } from "../../../app/team-session";
import { domPublication } from "../../../test-support/dom-publication";

// The owner-wide Apps page over a loss, a restart, a refused read and a move (Studio #679): the accepted catalogue
// and the open detail stay; nothing opens from them until the current instance has confirmed them.
const tr = translator("en");
const held = new Set(["apps.list", "apps.launch.spec", "apps.open"]);
const connected = (instance_id: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id, operation_epoch: `epoch-${instance_id}`, capabilities: ["history.window", "events.named_request_fence"] } });
const board = { name: "board", title: "Board", thread: "lead" }, second = { name: "second", title: "Second", thread: "lead" };
const spec = { name: "board", title: "Board", params: [{ name: "note", label: "Note", kind: "text", required: true }] };

let host: HTMLElement | undefined;
let dispose: (() => void) | undefined;
afterEach(() => { if (host) act(() => render(null, host!)); host?.remove(); host = undefined; dispose?.(); dispose = undefined; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function page(route: { appName?: string; appQuery?: string; appRouteInvalid?: true } = {}, ownerMark?: string, questions: readonly string[] = []) {
  const f = await fixtureModel({ route: "inbox", ...(ownerMark && { ownerMark, dataDir: "/data" }), ownerResponds: call => !held.has(call.command),
    ...(questions.length && { realPending: true, configure: db => {
      db.replies = questions.map((text, i) => pendingReply(`q${i + 1}`, "lead", { kind: "name", name: "human" }, text));
      for (const ask of db.replies) db.bodies[ask.message_id] = ask.excerpt;
    } }) });
  dispose = () => f.model.dispose();
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs() {}, submitToken: async () => true,
    teamSession: { confirmed: signal(true), signOut: () => signOut(() => f.model.apps.end()) } };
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
  act(() => f.model.applyRoute({ view: route.appName === undefined ? "apps" : "conversation", ...route }));
  // A card asks in place, with the list behind its sheet.
  const pick = async () => { await shown(() => cards()[0] === "Board"); act(() => el.querySelector<HTMLAnchorElement>(".app-card-title")!.click()); };
  return { ...f, el, shown, ask, answer, cards, button, sheet, open, list, detail, pick };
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
  expect(p.t.calls("apps.launch.spec")).toEqual([]);

  // A new instance of the same data directory: the kept cut is asked once and stays blocked until it answers.
  const confirming = p.ask("apps.list");
  act(() => { p.t.open(); p.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: connected("i2") }); });
  const read = await confirming;
  expect(p.cards()).toEqual(["Board (blocked)", "Second (blocked)"]);
  await p.answer(read, { apps: [board] });
  await p.shown(() => p.cards().join() === "Board");
  act(() => p.el.querySelector<HTMLAnchorElement>(".app-card-title")!.click());
  expect(p.t.calls("apps.launch.spec").map(call => call.args)).toEqual([{ name: "board" }]);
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
  const p = await page();
  await p.answer(p.list, { apps: [board, second] });
  await p.pick();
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
  const p = await page();
  await p.answer(p.list, { apps: [board] });
  await p.pick();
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
  const p = await page();
  await p.answer(p.list, { apps: [board] });
  await p.pick();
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

const boardAt = (session: string) => ({ name: "board", title: "Board", url: `/a/${session}/index.html`, session, thread: "lead", params: { note: "Release notes" }, labels: ["Release notes"] });

/** The App of the route is open; `say` posts from its page as the App does and gives the reply its page gets. */
async function openBoard(ownerMark?: string, questions?: readonly string[]) {
  const p = await page({ appName: "board", appQuery: "note=Release%20notes" }, ownerMark, questions);
  await p.shown(() => p.t.calls("apps.open").length === 1);
  await p.answer(p.t.calls("apps.open")[0]!, boardAt("first"));
  await p.shown(() => !!p.el.querySelector("iframe"));
  const frame = () => p.el.querySelector("iframe");
  const first = frame()!, waiting = new Map<number, (reply: unknown) => void>();
  // The test page loads no frames, so the App's window is this one.
  const app = { postMessage(data: { type: string; id: number }) { if (data.type === "reply") waiting.get(data.id)?.(data); } } as unknown as Window;
  Object.defineProperty(first, "contentWindow", { value: app });
  const say = (id: number, op: string, args: object = {}) => new Promise(resolve => {
    waiting.set(id, resolve);
    window.dispatchEvent(new MessageEvent("message", { origin: "null", source: app, data: { shellboy: true, type: "call", id, op, args } }));
  });
  const hello = (over: { data_dir?: string; instance?: string }) => act(() => p.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1",
    data_dir: over.data_dir ?? "/temp/owner-a", owner: connected(over.instance ?? "i1") }));
  // The App's tab menu, as a person opens it: the list of open tabs, then the App's row menu.
  const click = (node: HTMLElement) => act(() => { node.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
  const doc = p.el.ownerDocument;
  const rowMenu = () => doc.querySelector<HTMLButtonElement>(".document-tab-list-row button[aria-haspopup=menu]");
  const item = () => [...doc.querySelectorAll<HTMLElement>("[role=menuitem]")].find(item => [tr("apps.reloadTab"), tr("apps.reopenTab")].includes(item.textContent!.trim()));
  const entry = async () => {
    if (!rowMenu()) click(p.el.querySelector<HTMLButtonElement>(".document-tab-list")!);
    await p.shown(() => !!rowMenu());
    if (!item()) click(rowMenu()!);
    // The menu opens in the page's layer, outside the App's root.
    const seen = domPublication(doc.body, () => !!item());
    try { await seen.promise; } finally { seen.dispose(); }
    return item()!;
  };
  const action = async () => { const label = (await entry()).textContent!.trim(); click(rowMenu()!); return label; };
  const reload = async () => click(await entry());
  /** The menu is closed until the person opens it, so a wait reads the App's launch, and `action` reads the menu. */
  const ended = (yes: boolean) => p.shown(() => (typeof p.model.apps.tabs.value[0]?.launch === "string") === yes);
  /** What Studio says of the launch on the next connection; a refusal is no word on it. */
  const judged = (verdict: "stands" | "ended" | "refused") => {
    const { answer } = p.db;
    p.db.answer = call => call.command !== "apps.launches" ? answer(call)
      : verdict === "refused" ? { ok: false, code: "busy" } : { ok: true, result: { standing: verdict === "stands" ? ["first"] : [] } };
  };
  return { ...p, frame, first, say, hello, action, reload, judged, ended };
}

it.each([["while a call waits", true], ["while none does", false]])("keeps an open App's page over a lost connection %s, and its calls work again", async (_, waits) => {
  const p = await openBoard();
  const asked = waits && p.ask("apps.call"), held = waits && p.say(1, "data.read");
  if (asked) await asked;
  act(() => p.t.drop());
  if (held) expect(await held).toMatchObject({ id: 1, ok: false });
  expect(p.frame()).toBe(p.first);
  expect(await p.say(2, "data.read")).toMatchObject({ id: 2, ok: false });

  act(() => p.t.open());
  p.hello({});
  expect(p.frame()).toBe(p.first);
  const next = p.ask("apps.call"), reply = p.say(3, "data.read");
  await p.answer(next, { ok: true, result: { text: "saved" } });
  expect(await reply).toMatchObject({ id: 3, ok: true, result: { text: "saved" } });
  expect(await p.action()).toBe(tr("apps.reloadTab"));
});

it("initializes the same App page when its first app.info answer is lost", async () => {
  const p = await openBoard();
  const info = ({ args }: CallFrame) => {
    const read = args as { name?: string; session?: string; op?: string };
    return read.name === "board" && read.session === "first" && read.op === "app.info";
  };
  const confirmsBoard = ({ args }: CallFrame) => {
    const sessions = (args as { sessions?: string[] }).sessions;
    return sessions?.length === 1 && sessions[0] === "first";
  };
  const firstRead = p.ask("apps.call", info), ready = p.say(1, "app.info");
  await firstRead;
  const reconnect = () => {
    const confirmation = p.ask("apps.launches", confirmsBoard);
    act(() => { p.t.drop(); p.t.open(); });
    p.hello({});
    return confirmation;
  };
  const refused = await reconnect();
  act(() => p.t.ownerError(refused.id, "busy", "Cannot confirm Board"));
  expect(await p.action()).toBe(tr("apps.reopenTab"));
  const retry = p.ask("apps.call", info);
  await p.answer(reconnect(), { standing: ["first"] });
  const outcome = await Promise.race([retry.then(read => ({ read })), ready.then(reply => ({ reply }))]);
  expect(outcome, JSON.stringify(outcome)).toHaveProperty("read");
  if (!("read" in outcome)) return;
  await p.answer(outcome.read, { ok: true, result: board });
  expect(await ready).toMatchObject({ ok: true, result: { ...board, params: { note: "Release notes" } } });
});

it("takes the person from the App in use to a question in their Inbox, and no App that is not in use", async () => {
  const p = await openBoard(undefined, ["Which day?", "Which picture?"]), refused = { ok: false, error: { code: "not_in_use" } };
  const asked = () => p.el.querySelector(".inbox .qdetail .question-card-text")?.textContent;
  const use = (inUse: boolean) => {
    vi.spyOn(document, "hasFocus").mockReturnValue(inUse);
    vi.spyOn(document, "activeElement", "get").mockReturnValue(inUse ? p.first : document.body);
  };
  use(false);
  expect(await p.say(1, "inbox.open", { message: "q1" })).toMatchObject(refused);
  expect(asked()).toBeUndefined();

  use(true);
  expect(await p.say(2, "inbox.open", {})).toMatchObject({ ok: false, error: { code: "invalid_args" } });
  expect(await p.say(3, "inbox.open", { message: "q1" })).toMatchObject({ ok: true });
  const question = domPublication(document.body, () => asked() === "Which day?");
  try { await question.promise; } finally { question.dispose(); }

  // The App is kept behind the Inbox; not shown, it takes the person nowhere.
  expect(await p.say(4, "inbox.open", { message: "q2" })).toMatchObject(refused);
  await act(async () => {});
  expect(asked()).toBe("Which day?");
});

it("hides the page behind the sign-in screen without moving it, and shows the same page once the same Core is back", async () => {
  const p = await openBoard();
  act(() => { p.t.drop(); p.t.refuse("token"); });
  expect(p.el.querySelector(".auth-view input[type=password]")).not.toBeNull();
  expect(p.frame()).toBe(p.first);
  expect(p.first.matches(".off")).toBe(true);
  expect(await p.say(1, "data.read")).toMatchObject({ id: 1, ok: false });
  expect(p.t.calls("apps.call")).toEqual([]);

  act(() => p.t.open());
  p.hello({});
  expect(p.el.querySelector(".auth-view")).toBeNull();
  expect(p.frame()).toBe(p.first);
  expect(p.first.closest(".off")).toBeNull();
  expect(await p.action()).toBe(tr("apps.reloadTab"));
});

it("ends every open App when the person signs out, before the page is left", async () => {
  const p = await openBoard();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 204 }));
  const left = new Promise<void>(resolve => { vi.spyOn(window.location, "assign").mockImplementation(() => resolve()); });
  act(() => p.el.querySelector<HTMLButtonElement>("[data-settings-toggle]")!.click());
  act(() => p.button(tr("team.signOut"))!.click());
  await left;
  await p.shown(() => p.frame() === null);
  expect(p.model.apps.tabs.value).toEqual([]);
});

it("offers Reopen beside the kept page when Studio refused to confirm the launch, until a later connection confirms it", async () => {
  const p = await openBoard();
  p.judged("refused");
  act(() => { p.t.drop(); p.t.open(); });
  p.hello({});
  await p.ended(true); expect(await p.action()).toBe(tr("apps.reopenTab"));
  expect(p.frame()).toBe(p.first);
  p.judged("stands");
  act(() => { p.t.drop(); p.t.open(); });
  p.hello({});
  await p.ended(false); expect(await p.action()).toBe(tr("apps.reloadTab"));
  expect(p.frame()).toBe(p.first);
});

it.each([["before", true], ["after", false]])("restores an unconfirmed launch from the current connection's check when the earlier one is answered %s it", async (_, earlyFirst) => {
  const p = await openBoard();
  p.judged("refused");
  act(() => { p.t.drop(); p.t.open(); });
  p.hello({});
  await p.ended(true); expect(await p.action()).toBe(tr("apps.reopenTab"));
  held.add("apps.launches");
  try {
    const back = async () => { const asked = p.ask("apps.launches"); act(() => { p.t.drop(); p.t.open(); }); p.hello({}); return (await asked).id; };
    const early = await back(), current = await back();
    const stale = () => act(() => p.t.ok(early, { standing: [] }));
    if (earlyFirst) stale();
    act(() => p.t.ok(current, { standing: ["first"] }));
    await p.ended(false); expect(await p.action()).toBe(tr("apps.reloadTab"));
    if (!earlyFirst) stale();
    const asked = p.ask("apps.call"), reply = p.say(1, "data.read");
    await p.answer(asked, { ok: true, result: {} });
    expect(await reply).toMatchObject({ ok: true });
    expect(await p.action()).toBe(tr("apps.reloadTab"));
    expect(p.frame()).toBe(p.first);
  } finally { held.delete("apps.launches"); }
});

it("keeps an ended launch ended when a check asked before its end still calls it valid", async () => {
  const p = await openBoard();
  held.add("apps.launches");
  try {
    const checking = p.ask("apps.launches");
    act(() => { p.t.drop(); p.t.open(); });
    p.hello({});
    const { id } = await checking, asked = p.ask("apps.call"), reply = p.say(1, "data.read");
    await p.answer(asked, { ok: false, error: { code: "app_ended", message: "ended" } });
    await reply;
    act(() => p.t.ok(id, { standing: ["first"] }));
    expect(await p.say(2, "data.read")).toMatchObject({ ok: false, error: { code: "app_ended" } });
    expect(await p.action()).toBe(tr("apps.reopenTab"));
  } finally { held.delete("apps.launches"); }
});

it.each([["Core restarted", { instance: "i2" }], ["Studio ended the launch and the same Core returned", {}]])("keeps the page after %s, until the person reopens it", async (_, returned) => {
  const p = await openBoard();
  p.judged("ended");
  act(() => { p.t.drop(); p.t.open(); });
  p.hello(returned);
  await p.ended(true); expect(await p.action()).toBe(tr("apps.reopenTab"));
  expect(p.frame()).toBe(p.first);
  expect(await p.say(1, "data.read")).toMatchObject({ ok: false, error: { code: "app_ended" } });

  const refused = p.ask("apps.open");
  await p.reload();
  const { id } = await refused;
  act(() => p.t.ownerError(id, "owner_failed", "App unavailable"));
  await p.shown(() => !!p.el.querySelector(".convo .notice")?.textContent?.includes("Couldn't open the app."));
  expect(p.frame()).toBe(p.first);

  const accepted = p.ask("apps.open");
  await p.reload();
  await p.answer(accepted, boardAt("second"));
  await p.shown(() => p.frame()?.getAttribute("src") === "/a/second/index.html");
  expect(await p.action()).toBe(tr("apps.reloadTab"));
});

it("offers Reopen when Studio refuses a call because it no longer serves the launch", async () => {
  const p = await openBoard();
  const asked = p.ask("apps.call"), reply = p.say(1, "data.read");
  await p.answer(asked, { ok: false, error: { code: "app_ended", message: "ended" } });
  expect(await reply).toMatchObject({ ok: false, error: { code: "app_ended" } });
  await p.ended(true); expect(await p.action()).toBe(tr("apps.reopenTab"));
  expect(p.frame()).toBe(p.first);
});

it("drops the old answer to a call that a restarted Core overtook", async () => {
  const p = await openBoard();
  const asked = p.ask("apps.call"), reply = p.say(1, "data.read"), { id } = await asked;
  act(() => p.t.push({ t: "owner", event: "restarted", owner: connected("i2") }));
  act(() => p.t.ok(id, { ok: true, result: { text: "old" } }));
  expect(await reply).toMatchObject({ ok: false });
  expect(p.frame()).toBe(p.first);
});

it("ends every open App with its data directory", async () => {
  const p = await openBoard();
  act(() => p.model.applyRoute({ view: "settings" }));
  expect(p.frame()).toBe(p.first);
  act(() => { p.t.drop(); p.t.open(); });
  p.hello({ data_dir: "/temp/owner-b", instance: "i2" });
  expect(p.frame()).toBeNull();
});

it.each([true, false])("ends the previous App on a same-path team hello (unreachable: %s)", async offline => {
  const p = await openBoard("a".repeat(64));
  const oldFrame = () => p.el.querySelector('iframe[src="/a/first/index.html"]');
  expect(oldFrame()).not.toBeNull();
  const second = connected("i2");
  const open = p.ask("apps.open", call => (call.args as { name: string }).name === "board");
  act(() => {
    p.t.drop(); p.t.open();
    p.t.push({ t: "hello", enrolled_owner: null, bridge_version: "test", data_dir: "/data", owner_mark: "b".repeat(64),
      owner: offline ? { state: "unreachable" } : second });
  });
  await p.shown(() => !oldFrame());
  expect(p.frame()).toBeNull();
  if (offline) act(() => p.t.push({ t: "owner", event: "connected", owner: second }));
  await p.answer(open, boardAt("second"));
  await p.shown(() => !!p.el.querySelector('iframe[src="/a/second/index.html"]'));
});

it("shows nothing for an open the person has left, and ends the session it made", async () => {
  const p = await page({ appName: "board", appQuery: "note=Release%20notes" });
  await p.shown(() => p.t.calls("apps.open").length === 1);
  const { id } = p.t.calls("apps.open")[0]!;
  act(() => p.model.applyRoute({ view: "settings" }));
  const ended = p.ask("apps.call");
  act(() => p.t.ok(id, boardAt("late")));
  expect((await ended).args).toEqual({ name: "board", op: "file.retire", args: {}, session: "late" });
  expect(p.el.querySelector("iframe")).toBeNull();
});

it("starts the open detail over for another data directory: its draft goes before the App is asked again", async () => {
  const p = await page();
  await p.answer(p.list, { apps: [board] });
  await p.pick();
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
  await p.answer(p.t.calls("apps.open")[0]!, { name: "board", title: "Board", url: "/a/first/index.html", session: "first", thread: "lead", params: {}, labels: [] });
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
