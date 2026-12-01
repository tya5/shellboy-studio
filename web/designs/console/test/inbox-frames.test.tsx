import { RetainedBudget } from "../../../data/src/retained-budget";
// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { fixtureModel, fixturePendingAdapter } from "../../../ui-core/test/fixture";
import { ShellboyData } from "../../../data/src/store";
import { HumanInbox } from "../../../data/src/human-inbox";
import { FakeTransport, connected, summary, details, flush, pendingReply, settle } from "../../../data/test/harness";
import { Inbox } from "../screens/Inbox";
import type { PendingItem } from "../../../data/src/human-inbox";
import type { OpError } from "../../../data/src";

let host: HTMLElement | undefined;
let close: (() => void) | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); close?.(); });
const question: PendingItem = { id: "synthetic-reply", threadId: "lead", question: "Synthetic question", askedAt: undefined };
async function fixture(hasRecipient = true) {
  const adapter = fixturePendingAdapter([]);
  const items = signal<PendingItem[]>([]), loading = signal(false), stale = signal(false), error = signal<OpError | undefined>(undefined);
  const loaded = signal(true), complete = signal(true), hasMore = signal(false);
  const settledComplete = signal(true);
  const pending = { ...adapter, items, loading, stale, error, loaded, complete, hasMore, settledComplete };
  const { model, t, db } = await fixtureModel({ route: "inbox", pending, configure(db) { db.replies = hasRecipient ? [pendingReply(question.id, "lead", { kind: "name", name: "human" }, question.question)] : []; } }); close = () => model.dispose();
  host = document.createElement("div"); document.body.append(host);
  const draw = () => act(() => render(<Inbox model={model} />, host!));
  const frame = async () => { await act(async () => { await settle(t, db); await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); }); return { empty: !!host!.querySelector(".empty-state-root"), question: host!.querySelector(".q .question-card-text")?.textContent, text: host!.textContent }; };
  return { items, loading, stale, error, loaded, settledComplete, complete, hasMore, draw, frame, model };
}
for (const state of ["loading", "stale"] as const) it(`does not paint confirmed empty while ${state} before the first question`, async () => {
  const f = await fixture(); act(() => { f[state].value = true; f.settledComplete.value = false; }); f.draw();
  const first = await f.frame(); expect(first.empty).toBe(false);
  act(() => { f.items.value = [question]; }); expect((await f.frame()).question).toBe(question.question);
  act(() => { f[state].value = false; }); expect((await f.frame()).question).toBe(question.question);
});
it("does not paint empty between separate refresh invalidation and replacement frames", async () => {
  const f = await fixture(); act(() => { f.items.value = [question]; }); f.draw();
  expect((await f.frame()).question).toBe(question.question);
  act(() => { f.stale.value = true; f.settledComplete.value = false; f.items.value = []; }); expect((await f.frame()).empty).toBe(false);
  act(() => { f.loading.value = true; }); expect((await f.frame()).empty).toBe(false);
  act(() => { f.items.value = [question]; }); expect((await f.frame()).question).toBe(question.question);
  act(() => { f.stale.value = false; f.loading.value = false; f.settledComplete.value = true; }); expect((await f.frame()).question).toBe(question.question);
});
it("paints confirmed empty only after empty loading finishes, and keeps error distinct", async () => {
  const f = await fixture(false); act(() => { f.loading.value = true; f.settledComplete.value = false; }); f.draw();
  expect((await f.frame()).empty).toBe(false);
  act(() => { f.loading.value = false; f.settledComplete.value = true; }); expect((await f.frame()).empty).toBe(true);
  act(() => { f.error.value = { kind: "owner", code: "synthetic_error", message: "Synthetic error" }; f.settledComplete.value = false; });
  const failed = await f.frame(); expect(failed.empty).toBe(false); expect(host!.querySelector(".qlist [role=alert]")).toBeTruthy();
});
it("uses the human page for rows and continuation when recipients omit human", async () => {
  const f = await fixture(false);
  act(() => { f.items.value = [question]; f.complete.value = false; f.hasMore.value = true; f.settledComplete.value = false; });
  f.draw();
  expect((await f.frame()).question).toBe(question.question);
  const more = [...host!.querySelectorAll<HTMLButtonElement>(".qlist section button")]
    .find(button => button.textContent === f.model.t.value("inbox.more"));
  expect(more).toBeDefined();
  act(() => { f.complete.value = true; f.hasMore.value = false; });
  const complete = await f.frame();
  expect(complete.empty).toBe(false);
  expect(complete.question).toBe(question.question);
});
it("keeps the human continuation visible until the request list is complete", async () => {
  const f = await fixture();
  act(() => { f.complete.value = false; f.hasMore.value = true; f.settledComplete.value = false; });
  f.draw();
  const partial = await f.frame();
  expect(partial.empty).toBe(false);
  expect(host!.querySelector(".qlist button")).not.toBeNull();
  act(() => { f.complete.value = true; f.hasMore.value = false; f.settledComplete.value = true; });
  expect((await f.frame()).empty).toBe(true);
});
it("retains a displayed question during loading/stale", async () => {
  const f = await fixture(); act(() => { f.items.value = [question]; f.loading.value = true; f.stale.value = true; }); f.draw();
  expect((await f.frame()).question).toBe(question.question);
});

it("clears old question content on adapter scope replacement and recovers from error without empty flash", async () => {
  const f = await fixture(); act(() => { f.items.value = [question]; }); f.draw();
  expect((await f.frame()).question).toBe(question.question);
  act(() => { f.items.value = []; f.stale.value = true; f.settledComplete.value = false; f.error.value = { kind: "owner", code: "synthetic_error", message: "Synthetic retry" }; });
  const failed = await f.frame(); expect(failed.empty).toBe(false); expect(failed.question).toBeUndefined();
  act(() => { f.error.value = undefined; f.loading.value = true; }); expect((await f.frame()).empty).toBe(false);
  act(() => { f.items.value = [{ ...question, id: "replacement", threadId: "other", question: "Other synthetic question" }]; f.stale.value = false; f.loading.value = false; });
  const fresh = await f.frame(); expect(fresh.question).toBe("Other synthetic question"); expect(fresh.text).not.toContain(question.question);
});

it("holds the successful page across several RAFs while a real synthetic transport refresh is unanswered", async () => {
  const transport = new FakeTransport(); let sequence = 0;
  const data = new ShellboyData({ retainedBudget: new RetainedBudget(), transport, newId: () => `synthetic-${++sequence}` });
  const inbox = new HumanInbox(data), list = data.trackThreadList(); data.start(); transport.open();
  transport.push({ t: "hello", bridge_version: "synthetic", data_dir: "/synthetic", owner: connected }); await flush();
  transport.ok(transport.calls("thread.list").find(c => !(c.args as { awaiting?: string }).awaiting)!.id, { items: [] }); await flush();
  const humanPage = () => transport.calls("message.list").at(-1)!;
  const duty = { message_id: "synthetic-reply", asked_by: "lead", sender: {kind:"model",thread_id:"lead"},
    recipient: {kind:"name",name:"human"}, excerpt: question.question, created_at: "2026-01-01T00:00:00Z" };
  transport.ok(humanPage().id, { items: [duty], next_cursor: "synthetic-next" }); await flush();
  const { model, t, db } = await fixtureModel({ route: "inbox", pending: inbox });
  close = () => { model.dispose(); inbox.close(); list.close(); data.stop(); };
  host = document.createElement("div"); document.body.append(host); act(() => render(<Inbox model={model} />, host!));
  await act(async () => { await settle(t, db); });
  const before = inbox.items.peek();
  transport.push({ t: "changed", thread_ids: [], list: true, config_changed: false }); await flush();
  const pending = humanPage(); expect(inbox.loading.peek()).toBe(true);
  for (let frame = 0; frame < 3; frame++) {
    await act(async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); });
    expect(host!.querySelector(".empty-state-root")).toBeNull(); expect(host!.querySelector(".q .question-card-text")?.textContent).toBe(question.question); expect(inbox.items.peek()).toBe(before);
  }
  transport.ok(pending.id, { items: [] });
  db.threads.lead = { ...db.threads.lead!, activity: "running" };
  db.replies = [];
  await act(async () => { t.push({ t: "changed", thread_ids: [], list: true, config_changed: false }); await settle(t, db); await flush(); });
  expect(inbox.items.peek()).toEqual([]);
  const empty = host!.querySelector(".empty-state-root")!;
  expect(empty.closest(".qlist")).not.toBeNull();
  expect(host!.querySelector(".qdetail .empty-state-root")).toBeNull();
  expect(host!.querySelector(".qlist section h2")).toBeNull();
  const emptyIndex = [...host!.querySelectorAll(".qlist > *")].indexOf(empty);
  const otherIndex = [...host!.querySelectorAll(".qlist > *")].findIndex(node => node.classList.contains("other"));
  expect(otherIndex).toBeGreaterThan(emptyIndex);
});

it("cancels the selected human question and waits for the owner hint to remove it", async () => {
  const transport = new FakeTransport(); let sequence = 0;
  const data = new ShellboyData({ retainedBudget: new RetainedBudget(), transport, newId: () => `cancel-${++sequence}` });
  const inbox = new HumanInbox(data);
  close = () => { inbox.close(); data.stop(); };
  data.start(); transport.open();
  transport.push({ t: "hello", bridge_version: "synthetic", data_dir: "/synthetic", owner: connected });
  await flush();
  const page = () => transport.calls("message.list").at(-1)!;
  const duty = (id: string, excerpt: string) => ({ message_id: id, asked_by: "lead", sender: {kind: "model", thread_id: "lead"},
    recipient: {kind: "name", name: "human"}, excerpt, created_at: "2026-01-01T00:00:00Z" });
  const first = duty("first", "First question"), second = duty("second", "Second question");
  transport.ok(page().id, { items: [first, second] }); await flush();
  const { model, t, db } = await fixtureModel({ route: "inbox", pending: inbox });
  close = () => { model.dispose(); inbox.close(); data.stop(); };
  host = document.createElement("div"); document.body.append(host);
  act(() => render(<Inbox model={model} />, host!));
  await act(async () => { await settle(t, db); });
  const row = (text: string) => [...host!.querySelectorAll<HTMLButtonElement>(".qitem")].find(button => button.textContent?.includes(text));
  const detailButton = (key: "work.cancel" | "inbox.answerResume") => [...host!.querySelectorAll<HTMLButtonElement>(".qdetail button")].find(button => button.textContent === model.t.value(key))!;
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
  await act(async () => { detailButton("work.cancel").click(); await flush(); });
  expect(detailButton("work.cancel").disabled).toBe(true);
  expect(detailButton("inbox.answerResume").disabled).toBe(true);
  const refused = transport.calls("message.cancel")[0]!;
  expect(refused.args).toEqual({ message_ids: ["second"] });
  await act(async () => { transport.ok(refused.id, { items: [{ message_id: "second", outcome: "forbidden" }] }); await flush(); });
  expect(alert()?.textContent).toBe(model.t.value("work.cancelFailed", { message: "forbidden" }));
  act(() => row(first.excerpt)!.click());
  expect(alert()).toBeNull();
  act(() => row(second.excerpt)!.click());
  expect(alert()?.textContent).toContain("forbidden");
  await act(async () => { detailButton("work.cancel").click(); await flush(); });
  expect(transport.calls("message.cancel")).toHaveLength(2);
  const retry = transport.calls("message.cancel")[1]!;
  expect(retry.args).toEqual(refused.args);
  expect(retry.operation_id).toBeUndefined();
  await act(async () => { transport.ok(retry.id, { items: [{ message_id: "second", outcome: "cancelled", archive_draft_id: "archive-second" }] }); await flush(); });
  expect(alert()).toBeNull();
  expect(row(second.excerpt)).toBeDefined();
  expect(transport.calls("message.list")).toHaveLength(1);
  await act(async () => { transport.push({ t: "changed", thread_ids: ["lead"], list: true, config_changed: false }); await flush(); });
  expect(row(second.excerpt)).toBeDefined();
  await act(async () => { transport.ok(page().id, { items: [first] }); await flush(); });
  expect(row(second.excerpt)).toBeUndefined();
  expect(row(first.excerpt)).toBeDefined();
  expect(alert()).toBeNull();
});
