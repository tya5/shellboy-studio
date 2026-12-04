import { RetainedBudget } from "../../../data/src/retained-budget";
// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { waitForCondition } from "../../../test-support/wait-for-condition.mjs";
import { fixtureModel, fixturePendingAdapter } from "../../../ui-core/test/fixture";
import { ShellboyData } from "../../../data/src/store";
import { HumanInbox } from "../../../data/src/human-inbox";
import { FakeTransport, connected, summary, details, pendingReply, settle } from "../../../data/test/harness";
import { Inbox } from "../screens/Inbox";
import type { PendingItem } from "../../../data/src/human-inbox";
import type { OpError } from "../../../data/src";

let host: HTMLElement | undefined;
let close: (() => void) | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); close?.(); });
const question: PendingItem = { id: "synthetic-reply", threadId: "lead", question: "Synthetic question", askedAt: undefined };
type Call = ReturnType<FakeTransport["calls"]>[number];
function nextCall(transport: FakeTransport, matches: (call: Call) => boolean): Promise<Call> {
  return new Promise(resolve => {
    transport.onCall = call => { if (matches(call)) { transport.onCall = undefined; resolve(call); } };
  });
}
const humanRead = (call: Call) => call.command === "message.list" && (call.args as { to?: string }).to === "human";
function assertBlocked(control: HTMLButtonElement, reason: string) {
  control.focus();
  expect(document.activeElement).toBe(control);
  expect(control.getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(control.getAttribute("aria-describedby")!)?.textContent).toBe(reason);
  act(() => control.click());
}

async function fixture(hasRecipient = true) {
  const adapter = fixturePendingAdapter([]);
  const items = signal<PendingItem[]>([]), loading = signal(false), stale = signal(false), error = signal<OpError | undefined>(undefined);
  const loaded = signal(true), complete = signal(true), hasMore = signal(false);
  const loadingMore = signal(false);
  const more = vi.fn(async () => {});
  const pending = { ...adapter, more, loadingMore, items, loading, stale, error, loaded, complete, hasMore };
  const { model, t, db } = await fixtureModel({ route: "inbox", pending, configure(db) { db.replies = hasRecipient ? [pendingReply(question.id, "lead", { kind: "name", name: "human" }, question.question)] : []; } }); close = () => model.dispose();
  host = document.createElement("div"); document.body.append(host);
  const draw = () => act(() => render(<Inbox model={model} />, host!));
  const committed = async () => { await act(async () => { await settle(t, db); }); return { empty: !!host!.querySelector(".empty-state-root"), question: host!.querySelector(".q .question-card-text")?.textContent, text: host!.textContent }; };
  return { items, loadingMore, more, loading, stale, error, loaded, complete, hasMore, draw, committed, model };
}
for (const state of ["loading", "stale"] as const) it(`does not paint confirmed empty while ${state} before the first question`, async () => {
  const f = await fixture(); act(() => { f[state].value = true; f.complete.value = false; }); f.draw();
  const first = await f.committed(); expect(first.empty).toBe(false);
  act(() => { f.items.value = [question]; }); expect((await f.committed()).question).toBe(question.question);
  act(() => { f[state].value = false; }); expect((await f.committed()).question).toBe(question.question);
});
it("paints confirmed empty only after empty loading finishes, and retains empty beside a refresh error", async () => {
  const f = await fixture(false); act(() => { f.loading.value = true; f.complete.value = false; }); f.draw();
  expect((await f.committed()).empty).toBe(false);
  act(() => { f.loading.value = false; f.complete.value = true; }); expect((await f.committed()).empty).toBe(true);
  act(() => { f.error.value = { kind: "owner", code: "synthetic_error", message: "Synthetic error" }; });
  const failed = await f.committed(); expect(failed.empty).toBe(true); expect(host!.querySelector(".qlist [role=alert]")).toBeTruthy();
});
it("uses the human page for rows and continuation when recipients omit human", async () => {
  const f = await fixture(false);
  act(() => { f.items.value = [question]; f.complete.value = false; f.hasMore.value = true; });
  f.draw();
  expect((await f.committed()).question).toBe(question.question);
  const more = [...host!.querySelectorAll<HTMLButtonElement>("button")]
    .find(button => button.textContent === f.model.t.value("inbox.more"));
  expect(more).toBeDefined();
  await act(async () => { f.loadingMore.value = true; });
  assertBlocked(more!, f.model.t.value("inbox.loadingQuestions"));
  expect(f.more).not.toHaveBeenCalled();
  act(() => { f.complete.value = true; f.hasMore.value = false; });
  const complete = await f.committed();
  expect(complete.empty).toBe(false);
  expect(complete.question).toBe(question.question);
});
it("keeps the human continuation visible until the request list is complete", async () => {
  const f = await fixture();
  act(() => { f.complete.value = false; f.hasMore.value = true; });
  f.draw();
  const partial = await f.committed();
  expect(partial.empty).toBe(false);
  expect(host!.querySelector(".qlist button")).not.toBeNull();
  act(() => { f.complete.value = true; f.hasMore.value = false; });
  expect((await f.committed()).empty).toBe(true);
});
it("retains a displayed question during loading/stale", async () => {
  const f = await fixture(); act(() => { f.items.value = [question]; f.loading.value = true; f.stale.value = true; }); f.draw();
  expect((await f.committed()).question).toBe(question.question);
});

it("clears old question content on adapter scope replacement and recovers from error without empty flash", async () => {
  const f = await fixture(); act(() => { f.items.value = [question]; }); f.draw();
  expect((await f.committed()).question).toBe(question.question);
  act(() => { f.items.value = []; f.stale.value = true; f.complete.value = false; f.error.value = { kind: "owner", code: "synthetic_error", message: "Synthetic retry" }; });
  const failed = await f.committed(); expect(failed.empty).toBe(false); expect(failed.question).toBeUndefined();
  act(() => { f.error.value = undefined; f.loading.value = true; }); expect((await f.committed()).empty).toBe(false);
  act(() => { f.items.value = [{ ...question, id: "replacement", threadId: "other", question: "Other synthetic question" }]; f.stale.value = false; f.loading.value = false; });
  const fresh = await f.committed(); expect(fresh.question).toBe("Other synthetic question"); expect(fresh.text).not.toContain(question.question);
});

it("keeps the published empty Inbox while hint-driven reads are held", async () => {
  const transport = new FakeTransport(); let sequence = 0;
  const data = new ShellboyData({ retainedBudget: new RetainedBudget(), transport, newId: () => `synthetic-${++sequence}` });
  const inbox = new HumanInbox(data);
  close = () => { inbox.close(); data.stop(); };
  const initial = nextCall(transport, humanRead);
  data.start(); transport.open();
  transport.push({ t: "hello", bridge_version: "synthetic", owner: connected });
  const initialHuman = await initial;
  await act(async () => transport.ok(initialHuman.id, { items: [] }));
  const { model, t, db } = await fixtureModel({ route: "inbox", pending: inbox, configure(db) { db.replies = []; } });
  close = () => { model.dispose(); inbox.close(); data.stop(); };
  host = document.createElement("div"); document.body.append(host);
  act(() => render(<Inbox model={model} />, host!));
  await act(async () => { await settle(t, db); });
  const title = (name: string) => [...host!.querySelectorAll("h2, h3")].some(node => node.textContent === name);
  const empty = () => title(model.t.value("inbox.emptyTitle"));
  const you = () => [...host!.querySelectorAll("section")].some(region => region.getAttribute("aria-label") === model.t.value("inbox.recipientYou"));
  expect(empty()).toBe(true);
  expect(you()).toBe(false);
  const human = nextCall(transport, humanRead);
  const directory = nextCall(t, call => call.command === "message.recipients");
  let humanId: number | undefined;
  const hint = { t: "changed", thread_ids: [], list: true, config_changed: false } as const;
  await act(async () => { transport.push({ ...hint, thread_ids: [] }); t.push({ ...hint, thread_ids: [] }); humanId = (await human).id; await directory; });
  expect(empty()).toBe(true);
  expect(you()).toBe(false);
  const duty = pendingReply(question.id, "lead", { kind: "name", name: "human" }, question.question);
  await act(async () => {
    transport.ok(humanId!, { items: [duty] });
    db.replies = [duty];
    await settle(t, db);
  });
  await waitForCondition("Inbox publishes the new question", () => you() && host!.textContent?.includes(question.question));
  expect(empty()).toBe(false);
  expect(you()).toBe(true);
  expect(host!.textContent).toContain(question.question);
});

it("cancels the selected human question and waits for the owner hint to remove it", async () => {
  const transport = new FakeTransport(); let sequence = 0;
  const data = new ShellboyData({ retainedBudget: new RetainedBudget(), transport, newId: () => `cancel-${++sequence}` });
  const inbox = new HumanInbox(data);
  close = () => { inbox.close(); data.stop(); };
  const initial = nextCall(transport, humanRead);
  data.start(); transport.open();
  transport.push({ t: "hello", bridge_version: "synthetic", data_dir: "/synthetic", owner: connected });

  const duty = (id: string, excerpt: string) => ({ message_id: id, asked_by: "lead", sender: {kind: "model", thread_id: "lead"},
    recipient: {kind: "name", name: "human"}, excerpt, created_at: "2026-01-01T00:00:00Z" });
  const first = duty("first", "First question"), second = duty("second", "Second question");
  const initialRead = await initial;
  await act(async () => transport.ok(initialRead.id, { items: [first, second] }));
  const { model, t, db } = await fixtureModel({ route: "inbox", pending: inbox });
  close = () => { model.dispose(); inbox.close(); data.stop(); };
  host = document.createElement("div"); document.body.append(host);
  act(() => render(<Inbox model={model} />, host!));
  await act(async () => { await settle(t, db); });
  const row = (text: string) => [...host!.querySelectorAll<HTMLButtonElement>(".qitem")].find(button => button.textContent?.includes(text));
  const detailButton = (key: "work.cancel" | "inbox.answerResume") => [...host!.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === model.t.value(key))!;
  const alert = () => host!.querySelector(".qdetail [role=alert]");
  act(() => {
    row(second.excerpt)!.click();
  });
  act(() => {
    const box = host!.querySelector("textarea")!;
    box.value = "Draft";
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(detailButton("inbox.answerResume").disabled).toBe(false);
  const cancelSecond = (call: Call) => call.command === "message.cancel" && JSON.stringify(call.args) === JSON.stringify({ message_ids: ["second"] });
  const firstCancel = nextCall(transport, cancelSecond);
  await act(async () => { detailButton("work.cancel").click(); await firstCancel; });
  expect(detailButton("work.cancel").getAttribute("aria-disabled")).toBe("true");
  expect(detailButton("inbox.answerResume").getAttribute("aria-disabled")).toBe("true");
  const refused = await firstCancel;
  expect(refused.args).toEqual({ message_ids: ["second"] });
  await act(async () => { transport.ok(refused.id, { items: [{ message_id: "second", outcome: "forbidden" }] }); });
  await waitForCondition("the scoped cancellation refusal", () => alert()?.textContent === model.t.value("work.cancelFailed", { message: "forbidden" }));
  act(() => row(first.excerpt)!.click());
  expect(alert()).toBeNull();
  act(() => row(second.excerpt)!.click());
  expect(alert()?.textContent).toContain("forbidden");
  const secondCancel = nextCall(transport, cancelSecond);
  await act(async () => { detailButton("work.cancel").click(); await secondCancel; });
  const retry = await secondCancel;
  expect(retry.args).toEqual(refused.args);
  expect(retry.operation_id).toBeUndefined();
  const humanPageIds = () => transport.calls("message.list").filter(humanRead).map(call => call.id);
  const beforeReceipt = humanPageIds();
  await act(async () => { transport.ok(retry.id, { items: [{ message_id: "second", outcome: "cancelled", archive_draft_id: "archive-second" }] }); });
  await waitForCondition("Cancel no longer blocked", () => {
    const cancel = detailButton("work.cancel");
    return cancel && cancel.getAttribute("aria-disabled") !== "true";
  });
  expect(alert()).toBeNull();
  expect(row(second.excerpt)).toBeDefined();
  expect(humanPageIds()).toEqual(beforeReceipt);
  const refresh = nextCall(transport, humanRead);
  await act(async () => { transport.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }); await refresh; });
  expect(row(second.excerpt)).toBeDefined();
  const refreshed = await refresh;
  await act(async () => transport.ok(refreshed.id, { items: [first] }));
  await waitForCondition("only the cancelled Inbox row removed", () => row(second.excerpt) === undefined);
  expect(row(first.excerpt)).toBeDefined();
  expect(alert()).toBeNull();
});


it("explains the held retry and blocks Discard only on the settled recovery row", async () => {
  const transport = new FakeTransport(); let sequence = 0;
  const data = new ShellboyData({ retainedBudget: new RetainedBudget(), transport, newId: () => `recover-${++sequence}` });
  const inbox = new HumanInbox(data);
  close = () => { inbox.close(); data.stop(); };
  const other = { id: "settled-reply", question: "Other settled question" };
  data.start();
  const open = async () => {
    const page = new Promise<number>(resolve => {
      transport.onCall = call => { if (call.command === "message.list" && (call.args as { to?: string }).to === "human") resolve(call.id); };
    });
    transport.open();
    transport.push({ t: "hello", bridge_version: "synthetic", data_dir: "/synthetic", owner: connected });
    const id = await page;
    transport.onCall = undefined;
    await act(async () => transport.ok(id, { items: [question, other].map(item => pendingReply(item.id, "lead", { kind: "name", name: "human" }, item.question)) }));
  };
  await open();
  const original = inbox.answer(question.id, "Draft");
  const settled = inbox.answer(other.id, "Other draft");
  transport.drop();
  expect((await original).ok).toBe(false);
  expect((await settled).ok).toBe(false);
  await open();
  const { model, t, db } = await fixtureModel({ route: "inbox", pending: inbox });
  close = () => { model.dispose(); inbox.close(); data.stop(); };
  host = document.createElement("div"); document.body.append(host);
  await act(async () => { render(<Inbox model={model} />, host!); await settle(t, db); });
  const row = (text: string) => [...host!.querySelectorAll<HTMLElement>("[role=status]")].find(node => node.textContent?.includes(text))!;
  const button = (within: HTMLElement, key: "branches.tryAgain" | "composer.discard") => [...within.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === model.t.value(key));
  const retry = button(row(question.question), "branches.tryAgain")!;
  const sent = new Promise<void>(resolve => {
    transport.onCall = call => {
      const args = call.args as { message_id?: string; text?: string };
      if (call.command === "message.reply" && args.message_id === question.id && args.text === "Draft") resolve();
    };
  });
  await act(async () => { retry.click(); await sent; });
  transport.onCall = undefined;
  const reason = model.t.value("inbox.recovering");
  assertBlocked(retry, reason);
  expect(button(row(question.question), "composer.discard")).toBeUndefined();
  const discard = button(row(other.question), "composer.discard")!;
  const explanation = document.getElementById(discard.getAttribute("aria-describedby")!);
  expect(explanation?.textContent).toBe(reason);
  expect(explanation?.checkVisibility()).toBe(true);
  assertBlocked(discard, reason);
  expect(row(question.question).textContent).toContain("Draft");
  expect(row(other.question).textContent).toContain("Other draft");
  expect(button(row(other.question), "composer.discard")).toBe(discard);
});


it.each(["message.list", "message.recipients"] as const)("explains a held Inbox continuation for %s", async command => {
  const { model, t, db } = await fixtureModel({ route: "inbox", configure(db) {
    const answer = db.answer.bind(db);
    const item = pendingReply(question.id, "lead", { kind: "name", name: "reviewer" }, question.question);
    db.answer = call => call.command === "message.recipients"
      ? { ok: true, result: { items: [{ name: "reviewer", pending: { count: 2, exact: true } }], next_cursor: "next" } }
      : call.command === "message.list" && (call.args as { to?: string }).to === "reviewer"
        ? { ok: true, result: { items: [item], next_cursor: "next" } } : answer(call);
  } });
  close = () => { model.dispose(); };
  host = document.createElement("div"); document.body.append(host);
  act(() => render(<Inbox model={model} />, host!));
  await act(async () => { await settle(t, db); });
  const copy = model.t.value;
  const directory = command === "message.recipients";
  const more = [...host.querySelectorAll<HTMLButtonElement>("button")].find(node => node.textContent === copy(directory ? "inbox.moreRecipients" : "inbox.more"))!;
  expect(more).toBeDefined();
  const matches = (call: Call) => {
    const args = call.args as { cursor?: string; to?: string };
    return call.command === command && args.cursor === "next" && (directory || args.to === "reviewer");
  };
  const sent = nextCall(t, matches);
  await act(async () => { more.click(); await sent; });
  const request = await sent;
  assertBlocked(more, copy(directory ? "inbox.loadingRecipients" : "inbox.loadingQuestions"));
  expect(t.calls(command).filter(matches).map(call => call.id)).toEqual([request.id]);
});
