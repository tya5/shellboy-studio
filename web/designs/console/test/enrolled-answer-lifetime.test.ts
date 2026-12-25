import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { signalArrival } from "../../../test-support/signal-arrival";
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";

const endpoint = "https://enrolled.example";
const question = { thread_id: "thread", message_id: "question", excerpt: "Question?", text_answer: true };
const other = { ...question, message_id: "other" };
const page = (items = [question], { grant = "a", instance = "first", cursor = null as string | null } = {}) => ({
  owner: endpoint, state: "ready", result: { grant: grant.repeat(64), instance, epoch: `${instance}.1`, items, next_cursor: cursor },
});
const response = (state: string, result?: string) => ({ owner: endpoint, state, result });

function inbox() {
  type Pending = { body: object; finish(reply: unknown): void; signal?: AbortSignal };
  const queued = new Map<string, Pending[]>(), listeners = new Map<string, (pending: Pending) => void>();
  const calls: string[] = [];
  const denials = new Set<(owner: string) => void>();
  const deny = (owner: string) => { for (const notify of denials) notify(owner); };
  const request: EnrolledRequest = (path, body, signal) => new Promise(finish => {
    if (path !== "questions" && path !== "answer") {
      signal?.addEventListener("abort", () => finish(undefined), { once: true });
      return;
    }
    calls.push(path);
    const listener = listeners.get(path), pending = { body, finish, signal };
    if (listener) { listeners.delete(path); listener(pending); }
    else queued.set(path, [...queued.get(path) ?? [], pending]);
  });
  request.watchDenial = notify => { denials.add(notify); return () => denials.delete(notify); };
  const next = async (path: string) => {
    for (;;) {
      const pending = queued.get(path)?.shift() ?? await new Promise<Pending>(receive => listeners.set(path, receive));
      if (!pending.signal?.aborted) return pending;
    }
  };
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  let nonce = 0;
  const model = new EnrolledAnswers(() => owners.remote.value, () => owners.session.value?.data,
    intent => { const owner = owners.remote.peek(); if (owner) owners.enableAwaiting(owner, intent); }, owners.request, deny, () => `${++nonce}`);
  let stop = model.observe();
  const arrived = async <T>(select: () => T | undefined, publish: () => void) => {
    const arrival = signalArrival(select);
    try { publish(); return await arrival.promise; } finally { arrival.dispose(); }
  };
  const accept = async (read: Pending, reply = page(), expected = reply.result.items) => {
    const before = model.state.peek();
    await arrived(() => {
      const state = model.state.value;
      return state && state !== before && !state.loading && !state.unavailable && state.header?.grant === reply.result.grant
        && state.header?.instance === reply.result.instance && state.items.map(item => item.message_id).join() === expected.map(item => item.message_id).join() ? state : undefined;
    }, () => read.finish(reply));
  };
  const start = async () => {
    await accept(await next("questions"));
    model.pick(question.message_id);
    expect(model.edit("my typed answer")).toBe(true);
  };
  const refresh = () => { model.refresh(); return next("questions"); };
  const draftState = () => [model.draft.peek(), model.running.peek(), model.failure.peek(), model.canSend.peek()];
  const send = async () => { const sent = model.send(); return { sent, pending: await next("answer") }; };
  const fold = () => stop();
  const reopen = () => { stop = model.observe(); };
  const close = () => { fold(); owners.follow(null); };
  return { model, owners, next, calls, accept, start, refresh, send, fold, reopen, close, arrived, draftState };
}

it.each(["sign_in_needed", "read_only"] as const)("keeps typed text through %s without showing the old question", async refusal => {
  const f = inbox();
  try {
    await f.start();
    const read = await f.refresh();
    await f.arrived(() => f.model.permission.value === refusal ? true : undefined, () => read.finish(response(refusal)));
    expect([f.model.current.peek(), ...f.draftState()]).toEqual([undefined, "", false, undefined, false]);
    const returning = await f.refresh();
    expect(f.model.canSend.peek()).toBe(false);
    await f.accept(returning, page([question], { grant: "b" }));
    f.model.pick(question.message_id);
    expect(f.draftState()).toEqual(["my typed answer", false, undefined, true]);
    expect(f.calls.filter(path => path === "answer")).toEqual([]);
  } finally { f.close(); }
});

it("ends a wait on Read only, retains text through a partial return, and lets an accepted page free it", async () => {
  const f = inbox();
  try {
    await f.start();
    const answer = await f.send();
    answer.pending.finish(response("ready", "not_answered")); await answer.sent;
    const waiting = await f.next("questions");
    expect(f.draftState()).toEqual(["my typed answer", true, undefined, false]);
    await f.arrived(() => f.model.permission.value === "read_only" ? true : undefined, () => waiting.finish(response("read_only")));
    await f.accept(await f.refresh(), page([other], { cursor: "next" }));
    f.model.pick(other.message_id);
    expect(f.draftState()).toEqual(["", false, undefined, false]);
    f.model.more();
    await f.accept(await f.next("questions"), page([question]), [other, question]);
    f.model.pick(question.message_id);
    expect(f.draftState()).toEqual(["my typed answer", false, undefined, true]);
  } finally { f.close(); }
});

it.each(["grant", "denial"] as const)("drops an in-flight reply after observed %s renewal, before it can mark the owner unreachable", async kind => {
  const f = inbox();
  try {
    await f.start();
    const old = await f.send();
    expect(f.draftState()).toEqual(["my typed answer", true, undefined, false]);
    let read = await f.refresh();
    if (kind === "denial") {
      const denied = read;
      await f.arrived(() => f.model.permission.value === "sign_in_needed" ? true : undefined, () => denied.finish(response("sign_in_needed")));
      read = await f.refresh();
    }
    const nextGrant = "b";
    await f.accept(read, page([question], { grant: nextGrant }));
    old.pending.finish(undefined); await old.sent;
    expect(f.owners.state.peek()).toBeUndefined();
    f.model.pick(question.message_id);
    expect(f.draftState()).toEqual(["my typed answer", false, undefined, true]);
    const nextAttempt = await f.send();
    expect(nextAttempt.pending.body).toMatchObject({ target: { grant: nextGrant.repeat(64), attempt: "2" }, text: "my typed answer" });
    // Retiring the test enrollment drops this press too.
    f.close(); nextAttempt.pending.finish(response("ready", "answered")); await nextAttempt.sent;
  } finally { f.close(); }
});

it("keeps the active send through complete absence and publishes its eventual answer result", async () => {
  const f = inbox();
  try {
    await f.start();
    const attempt = await f.send();
    await f.accept(await f.refresh(), page([]));
    expect(f.model.current.peek()).toBeUndefined();
    attempt.pending.finish(response("ready", "answered")); await attempt.sent;
    expect(f.model.answered.peek()?.question).toBe(question.excerpt);
    await f.accept(await f.next("questions"), page([]));
    await f.accept(await f.refresh());
    f.model.pick(question.message_id);
    expect(f.draftState()).toEqual(["", false, undefined, false]);
  } finally { f.close(); }
});

it("keeps sending and then waiting across a same-grant restart", async () => {
  const f = inbox();
  try {
    await f.start();
    const attempt = await f.send();
    await f.accept(await f.refresh(), page([question], { instance: "second" }));
    expect(f.draftState()).toEqual(["my typed answer", true, undefined, false]);
    attempt.pending.finish(response("ready", "not_answered")); await attempt.sent;
    const read = await f.next("questions");
    await f.accept(read, page([other], { instance: "third", cursor: "next" }));
    expect(f.model.current.peek()).toBeUndefined();
    await f.accept(await f.refresh(), page([question], { instance: "third" }));
    expect(f.draftState()).toEqual(["my typed answer", false, undefined, true]);
  } finally { f.close(); }
});

it("does not resurrect text after a folded enrollment is removed and re-added", async () => {
  const f = inbox();
  try {
    await f.start();
    f.fold();
    f.owners.follow(null);
    f.owners.follow(endpoint);
    f.reopen(); await f.accept(await f.next("questions"));
    f.model.pick(question.message_id);
    expect(f.draftState()).toEqual(["", false, undefined, false]);
  } finally { f.close(); }
});

it("keeps the answer wait during an ordinary outage and drops it only after a qualifying read", async () => {
  const f = inbox();
  try {
    await f.start();
    const answer = await f.send();
    answer.pending.finish(response("ready", "not_answered")); await answer.sent;
    const waiting = await f.next("questions");
    await f.arrived(() => f.model.state.value?.unavailable ? true : undefined, () => waiting.finish(undefined));
    expect(f.draftState()).toEqual(["my typed answer", false, undefined, false]);
    const restoring = await f.refresh();
    expect(f.draftState()).toEqual(["my typed answer", true, undefined, false]);
    await f.accept(restoring);
    expect(f.draftState()).toEqual(["my typed answer", false, undefined, true]);
    expect(f.model.edit("")).toBe(true);
    await f.accept(await f.refresh());
    expect(f.draftState()).toEqual(["", false, undefined, false]);
  } finally { f.close(); }
});
