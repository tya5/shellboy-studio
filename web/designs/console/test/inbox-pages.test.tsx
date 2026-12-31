// @vitest-environment happy-dom
// #105: Awaiting you keeps loaded question pages, reads none again on a hint (#620), keeps
// a draft, shows a lower-bound count, and names Threads outside the list.
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { domPublication } from "../../../test-support/dom-publication";
import { afterEach, describe, expect, it } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { pendingReply, respondAsOwner, settle, summary } from "../../../data/test/harness";
import type { DesignContext, Prefs, AppModel } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { accessibleDescription, buttonAccessibleName } from "./fixtures/accessible-name";

let host: HTMLElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; });

function draw(model: AppModel) {
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, designs: DESIGNS, prefs, updatePrefs: change => { prefs.value = { ...prefs.value, ...change(prefs.value) }; }, submitToken: async () => true };
  host = document.createElement("div"); document.body.append(host);
  act(() => render(<App context={context} />, host!));
  return host;
}
const questions = (n: number, thread = "lead") => Array.from({ length: n }, (_, i) => pendingReply(`q${String(i).padStart(2, "0")}`, thread, { kind: "name", name: "human" }, `Question ${i}`));
const buttons = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>("button")];
const rows = (el: HTMLElement) => recipients(el).flatMap(group => buttons(group).filter(b => /Question \d+|Far question/.test(b.textContent ?? "")));
const badge = (el: HTMLElement) => el.querySelector("a[href='#/inbox'] [data-count-badge]");
const moreButton = (el: HTMLElement, model: AppModel) => [...el.querySelectorAll<HTMLButtonElement>("button")].find(b => buttonAccessibleName(b) === model.t.value("inbox.more"));
const humanReads = (calls: { command: string; args?: unknown }[]) => calls.filter(c => c.command === "message.list" && (c.args as { to?: string }).to === "human");

async function openQuestion(t: Awaited<ReturnType<typeof fixtureModel>>["t"], id: string, excerpt: string, pick: () => void) {
  const read = t.request("history.read", call => (call.args as { node_id?: string }).node_id === id);
  act(pick);
  await act(async () => { t.okRaw((await read).id, { node_id: id, kind: "user", text: excerpt }); });
}

// Test 2 (Studio issue 558 design §4): the nav badge and the "You" divider show one fact, the human page cut (#308),
// a lower bound while the page has more, never the directory's separate total.
it("Show more keeps the earlier questions and the badge marks the loaded count as a lower bound", async () => {
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true, configure: db => { db.replies = questions(20); } });
  try {
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    expect(rows(el).length).toBeLessThan(20);
    expect(badge(el)?.textContent).toBe("9+");
    expect(badge(el)?.getAttribute("title")).toBe(`${rows(el).length}+`);
    expect(countShown(region(el, "You")!, `${rows(el).length}+`)).toBe(true);
    expect(countShown(region(el, "You")!, badge(el)!.getAttribute("title")!)).toBe(true);
    expect(countShown(region(el, "You")!, "20")).toBe(false);
    await act(async () => { moreButton(el, model)!.click(); await settle(t, db); });
    expect(rows(el).map(r => r.textContent?.match(/Question \d+/)?.[0])).toEqual(questions(20).map(q => q.excerpt));
    expect(badge(el)?.textContent).toBe("9+");
    expect(badge(el)?.getAttribute("title")).toBe("20");
    expect(moreButton(el, model)).toBeUndefined();
    expect(countShown(region(el, "You")!, "20")).toBe(true);
  } finally { model.dispose(); }
});

// The named units carry every change of a question: a list hint reads none again (Studio issue 620).
it("a hint reads no question again; the loaded pages and a half-written answer stay", async () => {
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true, configure: db => { db.replies = questions(20); } });
  try {
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    await act(async () => { moreButton(el, model)!.click(); await settle(t, db); });
    await openQuestion(t, "q18", "Question 18", () => rows(el).find(r => r.textContent?.includes("Question 18"))!.click());
    const box = el.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => { box.value = "half-written"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const before = humanReads(t.calls()).length;
    await act(async () => { t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false }); await settle(t, db); });
    expect(humanReads(t.calls()).slice(before)).toEqual([]);
    expect(rows(el)).toHaveLength(20);
    expect(el.querySelector("textarea")).toBe(box);
    expect(box.value).toBe("half-written");
    expect(rows(el).find(row => row.textContent?.includes("Question 18"))?.getAttribute("aria-current")).toBe("true");
  } finally { model.dispose(); }
});

it("names a question's Thread that is outside the sidebar list, also during a search", async () => {
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true, configure: db => {
    db.threads.outside = summary("outside", { title: "Archived planning thread", cwd: "/home/me/dev/old", awaiting_named_count: 1 }) as typeof db.threads[string];
    db.replies = [pendingReply("far", "outside", { kind: "name", name: "human" }, "Far question")];
    // The sidebar's page never contains this Thread.
    const answer = db.answer.bind(db);
    db.answer = c => {
      const args = (c.args ?? {}) as { thread_ids?: string[] };
      const out = answer(c);
      if (c.command === "thread.list" && !args.thread_ids && out.ok) return { ok: true, result: { items: (out.result as { items: { thread_id: string }[] }).items.filter(r => r.thread_id !== "outside") } };
      return out;
    };
  } });
  try {
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    expect(model.data.threadList.value.items.some(r => r.thread_id === "outside")).toBe(false);
    expect(rows(el)[0]?.textContent).toContain("Archived planning thread");
    expect(rows(el)[0]?.textContent).not.toContain("outside");
    model.data.setListFilter({ query: "nothing matches" });
    await act(async () => { await settle(t, db); t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false }); await settle(t, db); });
    expect(rows(el)[0]?.textContent).toContain("Archived planning thread");
  } finally { model.dispose(); }
});

const recipients = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(
  '[aria-label="Inbox"] :is(section[aria-label], [role=region][aria-label])',
)];
const region = (el: HTMLElement, label: string) => recipients(el).find(node => node.getAttribute("aria-label") === label);
const countShown = (group: HTMLElement, count: string) => [...group.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]")]
  .some(heading => (heading.textContent ?? "").match(/\d+\+?/g)?.includes(count));

it.each(["changed", "resync"] as const)("shows named groups in Core order after You, pages one group and removes the last-answered group on %s", async hint => {
  const claude = ["Review the outline", "Confirm the appendix"].map((question, i) => pendingReply(`claude-${i}`, "lead", { kind: "name", name: "claude" }, question));
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true, configure: db => {
    db.threads.archivedSender = summary("archivedSender", { title: "Archived planning thread", archived_at: "2026-01-01T00:00:00Z" });
    db.replies = [...questions(2), ...claude,
      pendingReply("mika-0", "archivedSender", { kind: "name", name: "mika" }, "Check the archived notes"),
      pendingReply("thread-duty", "lead", { kind: "thread", thread_id: "done" }, "Not a named request")];
    const read = db.answer.bind(db);
    db.answer = call => {
      const args = call.args as { to?: string; cursor?: string } | undefined;
      if (call.command !== "message.list" || args?.to !== "claude") return read(call);
      if (args.cursor === undefined) return { ok: true, result: { items: [claude[0]], next_cursor: "appendix-page" } };
      if (args.cursor === "appendix-page") return { ok: true, result: { items: [claude[1]] } };
      return { ok: false, code: "invalid_cursor" };
    };
  } });
  try {
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const names = () => recipients(el).map(node => node.getAttribute("aria-label"));
    expect(names()).toEqual(["You", "claude", "mika"]);
    for (const [name, count] of [["You", 2], ["claude", 2], ["mika", 1]] as const)
      expect(countShown(region(el, name)!, String(count))).toBe(true);
    expect(badge(el)?.textContent).toBe("2");
    const questionIn = (name: string, question: string) => buttons(region(el, name)!).find(button => button.textContent?.includes(question));
    expect(questionIn("claude", "Review the outline")).toBeDefined();
    expect(questionIn("claude", "Confirm the appendix")).toBeUndefined();
    await act(async () => { moreButton(region(el, "claude")!, model)!.click(); await settle(t, db); });
    expect(questionIn("claude", "Review the outline")).toBeDefined();
    expect(questionIn("claude", "Confirm the appendix")).toBeDefined();
    expect(questionIn("mika", "Confirm the appendix")).toBeUndefined();
    expect(moreButton(region(el, "mika")!, model)).toBeUndefined();
    expect(model.data.threadList.value.items.some(row => row.thread_id === "archivedSender")).toBe(false);
    const senderLink = 'a[href="#/conversation/archivedSender"]';
    expect(el.querySelector(senderLink)).toBeNull();
    await openQuestion(t, "mika-0", "Check the archived notes", () => questionIn("mika", "Check the archived notes")!.click());
    expect(el.querySelector(senderLink)?.textContent).toBe("Archived planning thread");
    expect(el.querySelector("textarea")).toBeNull();
    expect(buttons(el).map(button => button.textContent?.trim())).not.toContain(model.t.value("work.cancel"));
    expect(buttons(el).map(button => button.textContent?.trim())).not.toContain(model.t.value("inbox.answerResume"));
    db.replies = db.replies.filter(reply => reply.message_id !== "mika-0");
    await act(async () => { t.push(hint === "resync" ? { t: "resync" } : { t: "changed", thread_ids: ["lead"], list: true, config_changed: false }); await settle(t, db); });
    expect(names()).toEqual(["You", "claude"]);
    expect(badge(el)?.textContent).toBe("2");
  } finally { model.dispose(); }
});

it("retains human rows when the recipients directory omits You", async () => {
  let humanInDirectory = true;
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true, configure: db => {
    db.replies = questions(2);
    const read = db.answer.bind(db);
    db.answer = call => call.command === "message.recipients"
      ? { ok: true, result: { items: humanInDirectory ? [{ name: "human", pending: { count: 5, exact: false } }] : [] } }
      : read(call);
  } });
  try {
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    // The divider counts the rows' cut, not the directory's 5+ (#308).
    expect(countShown(region(el, "You")!, "2")).toBe(true);
    expect(countShown(region(el, "You")!, "5+")).toBe(false);
    expect(rows(el)).toHaveLength(2);
    expect(badge(el)?.textContent).toBe("2");
    humanInDirectory = false;
    await act(async () => { t.push({ t: "changed", thread_ids: [], list: false, index_changed: true, config_changed: false }); await settle(t, db); });
    expect(region(el, "You")).toBeDefined();
    expect(rows(el)).toHaveLength(2);
    expect(countShown(region(el, "You")!, "2")).toBe(true);
    expect(el.querySelector("textarea")).toBeTruthy();
    expect(badge(el)?.textContent).toBe("2");
  } finally { model.dispose(); }
});

it("keeps a linked request's status while the human list re-reads (#530)", async () => {
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true, configure: db => { db.replies = questions(2); } });
  try {
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    await act(async () => { model.applyRoute({ view: "inbox", messageId: "missing-request" }); await settle(t, db); });
    const status = () => el.querySelector(".qdetail [role=status]")?.textContent;
    expect(status()).toBe(model.t.value("panel.requestUnavailable"));
    const held = t.request("message.list", call => (call.args as { to?: string }).to === "human");
    // Retry reads the human list again; a list hint no longer does (Studio issue 620).
    act(() => { model.pending.retry?.(); });
    const read = await held;
    await act(async () => {});
    expect(status()).toBe(model.t.value("panel.requestUnavailable"));
    db.answered.add(read.id);
    await act(async () => { const r = db.answer(read); if (r.ok) t.ok(read.id, r.result); await settle(t, db); });
    expect(status()).toBe(model.t.value("panel.requestUnavailable"));
  } finally { model.dispose(); }
});

it("does not move focus when a linked question arrives with the human list", async () => {
  const human = (call: { args?: unknown }) => (call.args as { to?: string }).to === "human";
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true,
    ownerResponds: call => call.command !== "message.list" || !human(call), configure: db => { db.replies = questions(1); } });
  const held = t.request("message.list", human);
  model.applyRoute({ view: "inbox", messageId: "q00" });
  const el = draw(model);
  const visible = domPublication(el, () => el.querySelector(".qdetail")?.textContent?.includes("Question 0") === true);
  try {
    const read = await held;
    const field = el.querySelector<HTMLInputElement>('input[name="thread-search"]')!;
    field.focus();
    expect(document.activeElement).toBe(field);
    const result = db.answer(read);
    if (!result.ok) throw new Error("Expected the human list");
    act(() => t.ok(read.id, result.result));
    await visible.promise;
    expect(document.activeElement).toBe(field);
  } finally { visible.dispose(); model.dispose(); }
});

// Studio issue 558, fact #1: the sidebar row, the Inbox question row and threadAttention read one count.
it("counts a Thread's open questions the same in the sidebar and the Inbox", async () => {
  const { threadAttention } = await import("../../../ui-core/src/threads");
  const facts = { absent: {}, exact: { awaiting_named_count: 3 }, lower: { awaiting_named_count: 17, awaiting_named_count_exact: false } } as const;
  const { model, t, db } = await fixtureModel({ route: "inbox", realPending: true, configure: db => {
    for (const [id, extra] of Object.entries(facts)) db.threads[id] = summary(id, { title: `Thread ${id}`, ...extra }) as typeof db.threads[string];
    db.replies = Object.keys(facts).map(id => pendingReply(`q-${id}`, id, { kind: "name", name: "human" }, `Question for ${id}`));
  } });
  try {
    const el = draw(model);
    await act(async () => { await settle(t, db); });
    const numeral = (evidence: ReturnType<typeof threadAttention>["awaiting"]) => evidence && evidence.count > 0 ? `${evidence.count}${evidence.exact ? "" : "+"}` : undefined;
    const expected = { absent: undefined, exact: "3", lower: "17+" };
    for (const id of Object.keys(facts) as (keyof typeof facts)[]) {
      const projected = numeral(threadAttention(model.data.threadRows.value.get(id)!).awaiting);
      const inbox = buttons(el).find(b => b.textContent?.includes(`Question for ${id}`))?.querySelector("[data-stable-value=count]")?.textContent || undefined;
      const row = el.querySelector(`a[href="#/conversation/${id}"]`)?.closest('[role="treeitem"]');
      const sidebar = (row ? accessibleDescription(row) : "").match(/Questions: (\d+\+?)/)?.[1];
      expect({ id, projected, inbox, sidebar }).toEqual({ id, projected: expected[id], inbox: expected[id], sidebar: expected[id] });
    }
  } finally { model.dispose(); }
});

// Studio issue 590: a disconnect or a Core restart ends requests, not the person's work.
describe("the Inbox over a disconnect and a Core restart", () => {
  const owner = (instance_id: string) => ({ state: "connected" as const, info: { protocol_version: 5, instance_id, capabilities: ["history.window"] } });
  const human = (call: { args?: unknown }) => (call.args as { to?: string } | undefined)?.to === "human";
  async function open(options: { announceMutations?: boolean } = {}) {
    const claude = pendingReply("claude-0", "lead", { kind: "name", name: "claude" }, "Review the outline");
    const fixture = await fixtureModel({ ...options, route: "inbox", realPending: true, configure: db => { db.replies = [...questions(2), claude]; db.bodies.q00 = "Question 0"; db.bodies.q01 = "Question 1"; } });
    const el = draw(fixture.model);
    await act(async () => { await settle(fixture.t, fixture.db); });
    await openQuestion(fixture.t, "q01", "Question 1", () => rows(el).find(r => r.textContent?.includes("Question 1"))!.click());
    const box = el.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => { box.value = "half-written"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    return { ...fixture, el, box };
  }
  const actions = (el: HTMLElement, model: AppModel) => [model.t.value("inbox.answerResume"), model.t.value("work.cancel")]
    .map(label => buttons(el).find(b => b.textContent?.trim() === label)!);
  // Every blocked state is aria-disabled, never native disabled, so a focused action keeps the focus (Studio issue 590).
  const answerBlocked = (el: HTMLElement, model: AppModel) => actions(el, model).every(b => !b.disabled && b.getAttribute("aria-disabled") === "true");
  const answerFree = (el: HTMLElement, model: AppModel) => actions(el, model).every(b => !b.disabled && !b.hasAttribute("aria-disabled"));
  // The connection is one fact with one visible place, the status bar: the actions name it and add no caption,
  // so their boxes do not move (Studio issue 590).
  const captions = (el: HTMLElement) => el.querySelectorAll(".q .btn-with-reason > .caption").length;
  const described = (el: HTMLElement, model: AppModel) => actions(el, model).map(b => accessibleDescription(b));
  const youBusy = (el: HTMLElement, model: AppModel) => region(el, model.t.value("inbox.recipientYou"))?.getAttribute("aria-busy") === "true";
  const claudeShown = (el: HTMLElement) => !!region(el, "claude") && buttons(region(el, "claude")!).some(b => b.textContent?.includes("Review the outline"));

  it("keeps the questions, the other recipients and the typed answer, with Answer disabled until the new owner's first page", async () => {
    const { model, t, db, el, box } = await open();
    try {
      expect(answerFree(el, model)).toBe(true);
      expect(captions(el)).toBe(0);
      const [answer] = actions(el, model);
      answer!.focus();
      act(() => { t.drop(); });
      expect(el.querySelector("textarea")).toBe(box);
      expect(box.value).toBe("half-written");
      expect(answerBlocked(el, model)).toBe(true);
      expect(captions(el)).toBe(0);
      const status = el.querySelector("footer [data-icon-label]")!.textContent!;
      expect(described(el, model)).toEqual([status, status]);
      expect(rows(el)).toHaveLength(2);
      expect(claudeShown(el)).toBe(true);
      // The same bridge comes back with a restarted Core; its first human page is held.
      respondAsOwner(t, db, call => !human(call));
      const firstPage = t.request("message.list", human);
      act(() => { t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: owner("i2") }); });
      const page = await firstPage;
      await act(async () => {});
      expect(el.querySelector("textarea")).toBe(box);
      expect(box.value).toBe("half-written");
      // Connected, the new owner's first page outstanding: blocked by canAct, the list is busy, no sentence.
      expect(answerBlocked(el, model)).toBe(true);
      expect(youBusy(el, model)).toBe(true);
      expect(captions(el)).toBe(0);
      expect(claudeShown(el)).toBe(true);
      expect(actions(el, model)[0]).toBe(answer);
      expect(document.activeElement).toBe(answer);
      db.answered.add(page.id);
      await act(async () => { const out = db.answer(page); if (out.ok) t.ok(page.id, out.result); await settle(t, db); });
      expect(answerFree(el, model)).toBe(true);
      expect(youBusy(el, model)).toBe(false);
      expect(captions(el)).toBe(0);
      expect(document.activeElement).toBe(answer);
      expect(el.querySelector("textarea")).toBe(box);
      expect(box.value).toBe("half-written");
      expect(rows(el).find(row => row.textContent?.includes("Question 1"))?.getAttribute("aria-current")).toBe("true");
    } finally { model.dispose(); }
  });

  it("names a failed first page from its failure line, whose Retry reads the page again and frees the actions", async () => {
    const { model, t, db, el, box } = await open();
    try {
      act(() => { t.drop(); });
      respondAsOwner(t, db, call => !human(call));
      const failed = t.request("message.list", human);
      act(() => { t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: owner("i2") }); });
      const first = await failed;
      await act(async () => { db.answered.add(first.id); t.ownerError(first.id, "busy", "Core is busy"); await settle(t, db); });
      expect(answerBlocked(el, model)).toBe(true);
      expect(youBusy(el, model)).toBe(false);
      expect(captions(el)).toBe(0);
      expect(described(el, model).map(text => text.trim())).toEqual(Array(2).fill(model.t.value("section.namedStale", { subject: model.t.value("inbox.readQuestions") })));
      expect(rows(el)).toHaveLength(2);
      expect(box.value).toBe("half-written");
      const retry = buttons(el).find(b => b.textContent === model.t.value("action.retry"))!;
      const again = t.request("message.list", human);
      act(() => { retry.click(); });
      const page = await again;
      expect(buttons(el)).toContain(retry);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      db.answered.add(page.id);
      await act(async () => { const out = db.answer(page); if (out.ok) t.ok(page.id, out.result); await settle(t, db); });
      expect(answerFree(el, model)).toBe(true);
      expect(buttons(el).some(b => b.textContent === model.t.value("action.retry"))).toBe(false);
      expect(captions(el)).toBe(0);
      expect(box.value).toBe("half-written");
    } finally { model.dispose(); }
  });

  // A held answer belongs to its question: the same instance or a new one of the same data directory (Studio issue 602).
  it.each(["i1", "i2"])("keeps the draft and its failure over a Core restart as %s, blocks Answer until the first page confirms the question, then sends once per press (Studio issue 602)", async instance => {
    const { model, t, db, el, box } = await open();
    try {
      const answer = () => buttons(el).find(b => buttonAccessibleName(b) === model.t.value("inbox.answerResume"))!;
      const answerFailure = () => [...el.querySelectorAll('.q [role="alert"]')].find(alert => alert.textContent === model.t.value("inbox.answerNotAccepted"));
      const replies = () => t.calls("message.reply").length;
      // The answer goes out, Core announces it, and the connection drops before the outcome: the question keeps its draft.
      act(() => { answer().click(); });
      const sent = t.calls("message.reply").at(-1)!;
      await act(async () => { t.announce(sent.id, "owner-a:reply"); t.drop(); });
      await act(async () => {});
      expect(el.querySelector("textarea")).toBe(box);
      expect(box.value).toBe("half-written");
      // Whether it was applied is not known while the read after it is pending: nothing is said (Studio issue 625).
      expect(answerFailure()).toBeUndefined();
      expect(answer().getAttribute("aria-disabled")).toBe("true");
      for (const gone of ["composer.discard", "composer.checkReceipt"] as const) {
        expect(buttons(el).some(b => b.textContent?.trim() === model.t.value(gone))).toBe(false);
      }
      respondAsOwner(t, db, call => !human(call));
      const firstPage = t.request("message.list", human);
      act(() => { t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: owner(instance) }); });
      const page = await firstPage;
      await act(async () => {});
      expect(box.value).toBe("half-written");
      expect(answer().getAttribute("aria-disabled")).toBe("true");
      const before = replies();
      act(() => { answer().click(); });
      expect(replies()).toBe(before);
      db.answered.add(page.id);
      await act(async () => { const out = db.answer(page); if (out.ok) t.ok(page.id, out.result); await settle(t, db); });
      expect(answer().hasAttribute("aria-disabled")).toBe(false);
      // The new owner's page lists the question: Core holds no reply for it, so the answer was not accepted.
      expect(answerFailure()).toBeDefined();
      act(() => { answer().click(); answer().click(); });
      expect(replies()).toBe(before + 1);
      expect(t.calls("message.reply").at(-1)!.operation_id).not.toBe("owner-a:reply");
    } finally { model.dispose(); }
  });

  // A question opened after the restart, listed only in the kept (unconfirmed) cut, keeps its card while its own read
  // runs after a partial first page without it (Studio issue 628).
  it("keeps the card, its draft and the focused editor of a question opened from the unconfirmed cut when the first page omits it", async () => {
    const fixture = await fixtureModel({ route: "inbox", realPending: true, configure: db => { db.replies = questions(20); } });
    const { model, t, db } = fixture;
    try {
      const el = draw(model);
      await act(async () => { await settle(t, db); });
      await act(async () => { moreButton(el, model)!.click(); await settle(t, db); });
      act(() => { t.drop(); });
      // The restarted Core's first human page and the question's own read are held.
      respondAsOwner(t, db, call => !human(call) && call.command !== "message.get");
      const firstPage = t.request("message.list", human);
      act(() => { t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-a", owner: owner("i2") }); });
      const page = await firstPage;
      act(() => { model.openInboxQuestion("q19"); });
      const box = el.querySelector<HTMLTextAreaElement>(".qdetail textarea")!;
      expect(box).not.toBeNull();
      act(() => { box.focus(); box.value = "half-written"; box.dispatchEvent(new Event("input", { bubbles: true })); });
      // The new Core lists newer questions first, so its first pages are partial and do not reach the question.
      db.replies = [...Array.from({ length: 20 }, (_, i) => pendingReply(`n${String(i).padStart(2, "0")}`, "lead", { kind: "name", name: "human" }, `Newer question ${i}`)), ...questions(20)];
      respondAsOwner(t, db, call => call.command !== "message.get");
      // Its own read runs (held here): for the length of that read the card stays.
      const read = t.request("message.get", call => (call.args as { message_id?: string }).message_id === "q19");
      db.answered.add(page.id);
      await act(async () => { const out = db.answer(page); if (out.ok) t.ok(page.id, out.result); await read; });
      expect(rows(el).some(row => row.textContent?.includes("Question 19"))).toBe(false);
      expect(el.querySelector(".qdetail textarea")).toBe(box);
      expect(box.value).toBe("half-written");
      expect(document.activeElement).toBe(box);
      expect(el.querySelector(".qdetail")?.textContent).not.toContain(model.t.value("common.loading"));
      expect(actions(el, model)[0]!.getAttribute("aria-disabled")).toBe("true");
    } finally { model.dispose(); }
  });

  it("clears everything for another data directory, also when the bridge says hello before its Core connects", async () => {
    const { model, t, el } = await open();
    try {
      act(() => { t.drop(); t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", data_dir: "/temp/owner-b", owner: { state: "unreachable" } }); });
      // The other directory's bridge has no owner yet; nothing of it is known.
      act(() => { t.push({ t: "owner", event: "connected", owner: owner("i3") }); });
      expect(rows(el)).toHaveLength(0);
      expect(claudeShown(el)).toBe(false);
      expect(el.querySelector("textarea")).toBeNull();
    } finally { model.dispose(); }
  });
});
