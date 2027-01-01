// @vitest-environment happy-dom
// Studio #756: at phone width a question opens alone, with Back to the list; the history entry holds which one.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { HistoryEntries } from "../../../app/history-entries";
import { render } from "../../../test/mounted-render";
import { BrowserHistory } from "../../../test-support/browser-history";
import { domPublication } from "../../../test-support/dom-publication";
import { pendingReply } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { parseRoute, sameEntry, type DesignContext, type Prefs } from "../../../ui-core/src";
import { createKeysClient } from "../../../app/keys-client";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";

const human = { kind: "name", name: "human" } as const, claude = { kind: "name", name: "claude" } as const;
const asks = (n: number) => Array.from({ length: n }, (_, i) => ({ ...pendingReply(`q${i + 1}`, "lead", human, `Question ${i + 1}.`), order_key: ["2026-12-13T01:00:00Z", String(i).padStart(3, "0")] }));

/** The Inbox of a tab that came from a conversation, or started at `start`; its questions, and one that asks claude. */
async function inbox({ start, state, width = "phone", hold = () => false, keys, paged, count = 12 }: { /** That list comes one row at a time. */ paged?: "claude" | "recipients"; /** Questions to the person. */ count?: number; start?: string; state?: unknown; width?: "phone" | "desktop"; hold?: (command: string, args: unknown) => boolean; keys?: ReturnType<typeof createKeysClient> } = {}) {
  const browser: BrowserHistory = new BrowserHistory(start ?? "#/conversation/lead", () => act(() => { entries.arrive(); f.model.applyRoute(parseRoute(browser.hash, browser.state)); }));
  if (state) browser.replaceState(state, "");
  const entries = new HistoryEntries(browser, hash => browser.replace(hash));
  entries.arrive(true);
  /** Studio's own next step back. */
  let stepped = () => {};
  const step = () => new Promise<void>(resolve => { stepped = resolve; });
  const f = await fixtureModel({ route: "conversation", threadId: "lead", realPending: true, capabilities: ["history.window"], keys, ownerResponds: call => !hold(call.command, call.args),
    onNavigate: (hash, route, mode) => { if (browser.hash !== hash || !sameEntry(parseRoute(browser.hash, browser.state), route)) entries.write(route, hash, mode); },
    back: () => { const went = entries.back(); stepped(); return went; }, configure(db) {
      db.replies = [...asks(count), pendingReply("c1", "lead", claude, "Review the outline."), pendingReply("c2", "lead", claude, "Confirm the appendix."), ...paged === "recipients" ? [pendingReply("b1", "lead", { kind: "name", name: "builder" }, "Order the paper.")] : []];
      for (const ask of db.replies) db.bodies[ask.message_id] = ask.excerpt;
      const plain = db.answer.bind(db);
      db.answer = call => {
        const short = paged === "claude" ? (call.args as { to?: string }).to === "claude" : paged && call.command === "message.recipients";
        const out = plain(short ? { ...call, args: { ...call.args as object, limit: 1 } } : call);
        return out.ok && call.command === "message.list" && (call.args as { include_change_cursor?: boolean }).include_change_cursor
          ? { ok: true, result: { ...out.result as object, change_cursor: "fence" } } : out;
      };
    } });
  let narrow = width === "phone";
  const measures = new Set<() => void>();
  vi.stubGlobal("ResizeObserver", class { constructor(private readonly measure: () => void) { measures.add(measure); } observe() {} unobserve() {} disconnect() { measures.delete(this.measure); } });
  // happy-dom has no layout: every connected element is drawn here.
  Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get(this: HTMLElement) { return this.isConnected ? this.parentElement : null; } });
  const style = document.head.appendChild(document.createElement("style"));
  const lay = () => { style.textContent = narrow ? ".shell{--thread-sidebar-mode:drawer}" : ""; };
  lay();
  const root = document.body.appendChild(document.createElement("div"));
  const prefs = signal<Prefs>({ design: "console", theme: "light", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model: f.model, designs: DESIGNS, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, submitToken: async () => true };
  const when = async (predicate: () => boolean, action?: () => void) => {
    const outcome = domPublication(document.body, predicate);
    try { if (action) act(action); await outcome.promise; } finally { outcome.dispose(); }
  };
  const view = () => document.querySelector<HTMLElement>(".inbox")!;
  const button = (text: string) => [...view()?.querySelectorAll<HTMLButtonElement>("button") ?? []].find(node => (node.getAttribute("aria-label") ?? node.textContent)?.includes(text));
  const back = () => button("Back to Inbox");
  const row = (question: string) => back() ? undefined : button(question);
  const text = () => view()?.textContent ?? "";
  const field = () => view().querySelector("textarea")!;
  const alone = (question: string) => !!back() && text().includes(question) && !text().includes("Question 2.");
  const list = () => !!view()?.querySelector("header h2") && !back();
  const press = (node: HTMLElement) => { node.focus(); node.click(); };
  const type = (value: string) => act(() => { field().focus(); field().value = value; field().dispatchEvent(new Event("input", { bubbles: true })); });
  const focused = () => document.activeElement as HTMLElement;
  const open = (question: string) => when(() => alone(question), () => press(row(question)!));
  const write = async () => { type("Yes."); await when(() => button("Answer and resume")!.getAttribute("aria-disabled") !== "true"); };
  /** Presses Answer; Core's outcome is the test's to give. */
  const send = async () => {
    const request = f.t.request("message.reply", () => true);
    act(() => press(button("Answer and resume")!));
    return request;
  };
  const accept = (sent: { id: number; args?: unknown }) => f.t.ok(sent.id, { message_id: "answer", reply_to: (sent.args as { message_id: string }).message_id });
  /** Core says that a question closed. */
  let fence: object = { page_cursor: "fence" };
  const closes = (id: string) => {
    f.db.replies = f.db.replies.filter(ask => ask.message_id !== id);
    act(() => {
      f.t.push({ t: "named_requests", offer: { request: fence, fence: { position: "at", coverage: "covered" }, reset: false } } as never);
      f.t.push({ t: "named_requests", offer: { reset: false, unit_cursor: `closed-${id}`, changes: { gap: false, facts: [{ recipient: "human", message_id: id, disposition: "replied" }] } } } as never);
    });
    fence = { page_cursor: "fence", unit_cursor: `closed-${id}` };
  };
  const resize = (phone: boolean) => { narrow = phone; lay(); for (const measure of measures) measure(); };
  const close = () => { act(() => render(null, root)); root.remove(); style.remove(); delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent; vi.unstubAllGlobals(); f.model.dispose(); };
  act(() => { if (start) f.model.applyRoute(parseRoute(start, browser.state)); render(<App context={context} />, root); });
  if (!start) await when(() => list() && !!row("Question 12.") && !!row("Review the outline."), () => f.model.navigate({ view: "inbox" }));
  return { f, browser, step, when, view, button, back, row, text, field, alone, list, press, type, focused, open, write, send, accept, closes, resize, close };
}

it("opens the pressed question alone and steps back to its row at the list's old position", async () => {
  const p = await inbox();
  try {
    p.view().scrollTop = 300;
    p.view().dispatchEvent(new Event("scroll"));
    await p.open("Question 7.");
    expect(p.focused()).toBe(p.back());
    expect(p.browser.hash).toBe("#/inbox/request/q7");
    expect(p.view().scrollTop).toBe(0);
    await p.when(p.list, () => { p.press(p.back()!); p.browser.deliver(); });
    expect(p.browser.hash).toBe("#/inbox");
    expect(p.view().scrollTop).toBe(300);
    expect(p.focused()).toBe(p.row("Question 7."));
    // One more step leaves the Inbox.
    await p.when(() => !p.view(), () => { p.browser.back(); p.browser.deliver(); });
    expect(p.browser.hash).toBe("#/conversation/lead");
  } finally { p.close(); }
});

it("returns from a linked question to the list in its place, at the heading", async () => {
  const p = await inbox({ start: "#/inbox/request/q7" });
  try {
    await p.when(() => p.alone("Question 7."));
    expect(p.focused()).toBe(p.back());
    await p.when(() => p.list() && !!p.row("Question 7."), () => p.press(p.back()!));
    expect(p.browser.hash).toBe("#/inbox");
    expect(p.browser.asked).toBe(0);
    expect(p.focused().textContent).toBe("Inbox");
    // From another screen too: that screen stays the one before, and Back shows the list.
    await p.when(() => !p.view(), () => p.f.model.navigate({ view: "conversation", threadId: "lead" }));
    await p.when(() => p.alone("Question 7."), () => p.f.model.openInboxQuestion("q7"));
    await p.when(p.list, () => p.press(p.back()!));
    await p.when(() => !p.view(), () => { p.browser.back(); p.browser.deliver(); });
    expect(p.browser.hash).toBe("#/conversation/lead");
  } finally { p.close(); }
});

it.each(["the outcome first", "the closing first"])("leaves with the accepted answer, for the row now in its place: %s", async order => {
  const p = await inbox();
  try {
    await p.open("Question 7.");
    await p.write();
    const sent = await p.send();
    if (order === "the closing first") {
      await p.when(() => p.text().includes(p.f.model.t.value("panel.requestUnavailable")), () => p.closes("q7"));
      expect(p.back()).toBeDefined();
      expect(p.browser.asked).toBe(0);
    }
    const left = p.step();
    act(() => p.accept(sent));
    await left;
    await p.when(p.list, () => p.browser.deliver());
    expect(p.browser.hash).toBe("#/inbox");
    if (order === "the outcome first") p.closes("q7");
    await p.when(() => !p.row("Question 7."));
    expect(p.focused()).toBe(p.row("Question 8."));
    await p.when(() => !p.view(), () => { p.browser.back(); p.browser.deliver(); });
  } finally { p.close(); }
});

it("does not move when the answer is accepted in another visit of the same question", async () => {
  const p = await inbox();
  try {
    await p.open("Question 7.");
    await p.write();
    const sent = await p.send();
    await p.when(p.list, () => { p.press(p.back()!); p.browser.deliver(); });
    await p.open("Question 7.");
    await act(async () => { p.accept(sent); });
    p.closes("q7");
    await p.when(() => p.text().includes(p.f.model.t.value("panel.requestUnavailable")));
    expect(p.back()).toBeDefined();
    expect(p.browser.asked).toBe(0);
  } finally { p.close(); }
});

it("keeps a refused answer, its draft and the focus", async () => {
  const p = await inbox();
  try {
    await p.open("Question 7.");
    await p.write();
    const sent = await p.send();
    act(() => p.f.t.ownerError(sent.id, "busy"));
    await p.when(() => !!p.view().querySelector("[role=alert]"));
    expect(p.field().value).toBe("Yes.");
    expect(p.focused()).toBe(p.button("Answer and resume"));
    expect(p.browser.hash).toBe("#/inbox/request/q7");
  } finally { p.close(); }
});

it("stays on a question somebody else closes, with the focus on Back", async () => {
  const p = await inbox();
  try {
    await p.open("Question 7.");
    p.type("Half");
    p.closes("q7");
    await p.when(() => p.text().includes(p.f.model.t.value("panel.requestUnavailable")));
    expect(p.text()).not.toMatch(/Question \d/);
    expect(p.focused()).toBe(p.back());
  } finally { p.close(); }
});

it("shows the list's failure and its Retry with the question they block", async () => {
  let failing = false;
  const p = await inbox({ hold: command => failing && command === "message.list" });
  try {
    await p.open("Question 7.");
    await p.write();
    failing = true;
    const read = p.f.t.request("message.list", call => (call.args as { to?: string }).to === "human");
    act(() => p.f.model.pending.retry!());
    const held = await read;
    await p.when(() => !!p.button("Retry"), () => p.f.t.ownerError(held.id, "busy"));
    expect(p.alone("Question 7.")).toBe(true);
    expect(p.field().value).toBe("Yes.");
    expect(p.focused()).toBe(p.field());
    failing = false;
    await p.when(() => !p.button("Retry"), () => p.button("Retry")!.click());
    expect(p.alone("Question 7.")).toBe(true);
  } finally { p.close(); }
});

it("keeps another recipient's question and its way back through a reload, without an address of its own", async () => {
  const first = await inbox();
  let state: unknown;
  try {
    await first.open("Review the outline.");
    expect(first.browser.hash).toBe("#/inbox");
    expect(first.view().querySelector("textarea")).toBeNull();
    state = first.browser.state;
    await first.when(first.list, () => { first.press(first.back()!); first.browser.deliver(); });
    expect(first.focused()).toBe(first.row("Review the outline."));
  } finally { first.close(); }
  const again = await inbox({ start: "#/inbox", state });
  try {
    await again.when(() => again.alone("Review the outline."));
    act(() => again.press(again.back()!));
    expect(again.browser.asked).toBe(1);
  } finally { again.close(); }
  // A row that its whole list does not hold.
  const gone = { ...state as object, inbox: { row: { messageId: "c9", recipient: "claude" }, fromList: { list: "claude", id: "c9" } } };
  const other = await inbox({ start: "#/inbox", state: gone });
  try {
    await other.when(() => other.list() && !!other.row("Review the outline."));
    await other.open("Review the outline.");
  } finally { other.close(); }
});

it.each(["Question 7.", "Review the outline."])("keeps an open question over a new Core of the same data directory, and shows the list of another one: %s", async question => {
  const p = await inbox();
  const announce = (instance_id: string, data_dir: string) => p.f.t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir,
    owner: { state: "connected", info: { protocol_version: 5, instance_id, operation_epoch: instance_id, capabilities: ["history.window", "events.named_request_fence"] } } });
  try {
    await p.open(question);
    const read = p.f.t.request("message.recipients", () => true);
    act(() => announce("i2", "/temp/owner-a"));
    await read;
    expect(p.alone(question)).toBe(true);
    // The other directory has a question of the same ID.
    await p.when(() => p.list() && !!p.row(question), () => announce("i3", "/temp/owner-b"));
    expect(p.browser.hash).toBe("#/inbox");
    expect(p.focused().textContent).toBe("Inbox");
  } finally { p.close(); }
});

it("goes to the heading, not to the row before, when the last question is answered", async () => {
  const p = await inbox();
  try {
    await p.open("Question 12.");
    await p.write();
    const sent = await p.send(), left = p.step();
    act(() => p.accept(sent));
    await left;
    await p.when(p.list, () => p.browser.deliver());
    p.closes("q12");
    await p.when(() => !p.row("Question 12."));
    expect(p.focused().textContent).toBe("Inbox");
    // A row that goes with the focus on it, without an answer, leaves it to the one before.
    act(() => p.row("Question 11.")!.focus());
    p.closes("q11");
    await p.when(() => !p.row("Question 11."));
    expect(p.focused()).toBe(p.row("Question 10."));
  } finally { p.close(); }
});

it("walks the questions to you from the list and from an open one, in one step of history", async () => {
  const source = JSON.stringify({ version: 1, bindings: [{ command: "request.open-next", scope: "everywhere", keys: ["j"] }], without: [] });
  const keys = createKeysClient(async () => Response.json({ kind: "kept", revision: "b".repeat(64), record: { version: 1, slug: "questions", digest: "a".repeat(64), source } }));
  const p = await inbox({ keys });
  const next = () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true, cancelable: true })); };
  try {
    await p.open("Review the outline.");
    await p.when(() => p.alone("Question 1."), next);
    await p.when(() => !!p.back() && p.text().includes("Question 2."), next);
    expect(p.focused()).toBe(p.back());
    await p.when(p.list, () => { p.press(p.back()!); p.browser.deliver(); });
    expect(p.browser.hash).toBe("#/inbox");
    // The row that opened the first of them, in another list.
    expect(p.focused()).toBe(p.row("Review the outline."));
  } finally { p.close(); }
});

it("leaves with the answer that was sent alone, whatever the width is when it is accepted, and never with one sent beside the list", async () => {
  const p = await inbox();
  try {
    await p.open("Question 7.");
    await p.write();
    const sent = await p.send();
    await p.when(() => p.text().includes("Question 2.") && !p.back(), () => p.resize(false));
    // The answered question goes first, then one before it.
    p.closes("q7");
    await p.when(() => !p.row("Question 7."));
    p.closes("q3");
    await p.when(() => !p.row("Question 3."));
    const left = p.step();
    act(() => p.accept(sent));
    await left;
    await p.when(() => p.focused() === p.row("Question 8."), () => p.browser.deliver());
    expect(p.browser.hash).toBe("#/inbox");
    expect(p.focused()).toBe(p.row("Question 8."));
  } finally { p.close(); }
  const wide = await inbox();
  try {
    await wide.open("Question 7.");
    await wide.write();
    await wide.when(() => wide.text().includes("Question 2.") && !wide.back(), () => wide.resize(false));
    const sent = await wide.send();
    await wide.when(() => wide.alone("Question 7."), () => wide.resize(true));
    await act(async () => { wide.accept(sent); });
    await wide.when(() => wide.text().includes(wide.f.model.t.value("panel.requestUnavailable")), () => wide.closes("q7"));
    expect(wide.back()).toBeDefined();
    expect(wide.browser.asked).toBe(0);
  } finally { wide.close(); }
});

it.each([["claude", "Show more questions"], ["recipients", "Show more recipients"]] as const)("keeps a question that the first page of its list does not hold, and reads on to it in the same entry: %s", async (paged, more) => {
  const first = await inbox();
  let state: unknown;
  try {
    await first.open("Confirm the appendix.");
    state = first.browser.state;
  } finally { first.close(); }
  const again = await inbox({ start: "#/inbox", state, paged });
  try {
    await again.when(() => !!again.back() && again.text().includes(again.f.model.t.value("panel.partial")));
    await again.when(() => again.alone("Confirm the appendix."), () => again.press(again.button(more)!));
    expect(again.focused()).toBe(again.back());
    act(() => again.press(again.back()!));
    expect(again.browser.asked).toBe(1);
  } finally { again.close(); }
});

it("reads on from a link to a question that is not on the first page", async () => {
  const p = await inbox({ start: "#/inbox/request/q17", count: 17 });
  try {
    await p.when(() => !!p.back() && p.text().includes(p.f.model.t.value("panel.partial")));
    await p.when(() => p.alone("Question 17."), () => p.press(p.button("Show more questions")!));
  } finally { p.close(); }
});

it("draws the same question in two columns at desktop width and alone again, and a desktop press opens no entry", async () => {
  const p = await inbox();
  try {
    await p.open("Question 7.");
    p.type("Half");
    await p.when(() => p.text().includes("Question 2.") && !p.back(), () => p.resize(false));
    expect([p.field().value, p.focused()]).toEqual(["Half", p.field()]);
    await p.when(() => p.alone("Question 7."), () => p.resize(true));
    expect([p.field().value, p.focused()]).toEqual(["Half", p.field()]);
    expect(p.browser.hash).toBe("#/inbox/request/q7");
  } finally { p.close(); }
  const wide = await inbox({ width: "desktop" });
  try {
    await wide.when(() => wide.view().querySelector(".question-card-text")?.textContent?.includes("Question 7.") === true, () => wide.press(wide.row("Question 7.")!));
    expect(wide.back()).toBeUndefined();
    expect(wide.row("Question 7.")?.getAttribute("aria-current")).toBe("true");
    expect(wide.browser.hash).toBe("#/inbox");
    expect(wide.focused()).toBe(wide.row("Question 7."));
  } finally { wide.close(); }
});

it("shows the question that history opens beside the list, never the card before it while its text is read", async () => {
  const named = (args: unknown) => (args as { node_id?: string }).node_id === "c1";
  const p = await inbox({ width: "desktop", hold: (command, args) => command === "history.read" && named(args) });
  const card = () => p.view().querySelector(".question-card-text")?.textContent ?? "";
  try {
    await p.when(() => card().includes("Question 1.") && !!p.button("Answer and resume"));
    const read = p.f.t.request("history.read", call => named(call.args));
    const state = { inbox: { row: { messageId: "c1", recipient: "claude" } } };
    act(() => p.f.model.applyRoute(parseRoute("#/inbox", state)));
    // Its text is still held: nothing answers this read.
    await read;
    expect(card()).toContain("Review the outline.");
    expect(card()).not.toContain("Question 1.");
    expect(p.button("Answer and resume")).toBeUndefined();
  } finally { p.close(); }
});
