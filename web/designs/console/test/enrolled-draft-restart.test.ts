import { signal } from "@preact/signals-core";
import { signalArrival } from "../../../test-support/signal-arrival";
import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { flush } from "../../../data/test/harness";
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { coreOwnerFacts } from "../../../ui-core/src/owner-connection";

// Studio issue 602: an unreachable remote keeps the question, blocked, with its half-written answer; a restarted remote
// Core (a new instance under the same grant) keeps both while the question is still there; a complete page without the
// question lets them go.
it("keeps an enrolled half-written answer over a remote Core restart while the question is still on the new page", async () => {
  const endpoint = "https://remote.example";
  const question = { thread_id: "remote-thread", message_id: "q", excerpt: "Question from remote", text_answer: true };
  const page = (instance: string, items: unknown[]) => ({ owner: endpoint, state: "ready", result: {
    grant: "a".repeat(64), instance, epoch: `${instance}.1`, items, next_cursor: null } });
  let next: unknown = page("first-instance", [question]);
  const request: EnrolledRequest = async (path, _body, signal) => {
    if (path === "questions") return next;
    // No change feed here: the wait ends only when its reader stops.
    return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
  };
  request.watchDenial = () => () => {};
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "nonce");
  const stop = answers.observe();
  try {
    await signalArrival(() => !!answers.state.value?.loaded ? true : undefined).promise;
    answers.pick("q");
    answers.edit("half-written");
    expect(answers.draft.value).toBe("half-written");
    expect(answers.canSend.value).toBe(true);
    next = undefined;
    answers.refresh();
    await signalArrival(() => answers.state.value?.unavailable === true ? true : undefined).promise;
    expect(answers.state.value?.unavailable).toBe(true);
    expect(answers.current.value?.message_id).toBe("q");
    expect(answers.draft.value).toBe("half-written");
    expect(answers.canSend.value).toBe(false);
    next = page("restarted-instance", [question]);
    answers.refresh();
    await signalArrival(() => answers.state.value?.header?.instance === "restarted-instance" ? true : undefined).promise;
    expect(answers.state.value?.header?.instance).toBe("restarted-instance");
    expect(answers.current.value?.message_id).toBe("q");
    expect(answers.draft.value).toBe("half-written");
    expect(answers.canSend.value).toBe(true);
    next = page("third-instance", []);
    answers.refresh();
    await signalArrival(() => answers.state.value?.header?.instance === "third-instance" ? true : undefined).promise;
    expect(answers.state.value?.header?.instance).toBe("third-instance");
    expect(answers.current.value).toBeUndefined();
    expect(answers.draft.value).toBe("");
  } finally {
    stop();
    owners.session.peek()?.data.retireReadOwner();
  }
});

it("keeps the enrolled question on the screen, blocked, with its half-written answer when the remote's change wait fails", async () => {
  const endpoint = "https://remote.example";
  const question = { thread_id: "remote-thread", message_id: "q", excerpt: "Question from remote", text_answer: true };
  const clock = new WatchClock();
  let reachable = true, instance = "first-instance";
  const waits = new Set<(value: unknown) => void>();
  const request: EnrolledRequest = async (path, _body, signal) => {
    if (path === "questions") return reachable ? { owner: endpoint, state: "ready", result: {
      grant: "a".repeat(64), instance, epoch: `${instance}.1`, items: [question], next_cursor: null } } : undefined;
    return new Promise(resolve => { waits.add(resolve); signal?.addEventListener("abort", () => resolve(undefined), { once: true }); });
  };
  request.watchDenial = () => () => {};
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), clock);
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "nonce");
  const stop = answers.observe();
  try {
    await signalArrival(() => !!answers.state.value?.loaded && clock.delays.includes(12000) ? true : undefined).promise;
    answers.pick("q");
    answers.edit("half-written");
    reachable = false;
    for (const wake of [...waits]) { waits.delete(wake); wake(undefined); }
    await signalArrival(() => answers.state.value?.unavailable === true && clock.delays.includes(1000) ? true : undefined).promise;
    expect(answers.state.value?.unavailable).toBe(true);
    expect(answers.current.value?.message_id).toBe("q");
    expect(answers.draft.value).toBe("half-written");
    expect(answers.canSend.value).toBe(false);
    reachable = true; instance = "restarted-instance";
    const returned = signalArrival(() => answers.state.value?.header?.instance === "restarted-instance" ? true : undefined);
    clock.fire(1000);
    await returned.promise;
    expect(answers.current.value?.message_id).toBe("q");
    expect(answers.canSend.value).toBe(true);
  } finally {
    stop();
    owners.session.peek()?.data.retireReadOwner();
  }
});

// Studio issue 602: "Read only" closes the run; after the remote link drops, the first Refresh reads again.
it("reads the enrolled questions again at the first Refresh after Read only and a dropped remote link", async () => {
  const endpoint = "https://remote.example";
  const question = { thread_id: "remote-thread", message_id: "q", excerpt: "Question from remote", text_answer: true };
  let state = "ready", reachable = true;
  const waits = new Set<(value: unknown) => void>();
  let reads = 0;
  const request: EnrolledRequest = async (path, _body, signal) => {
    if (path === "questions") {
      reads++;
      return !reachable ? undefined : state === "ready" ? { owner: endpoint, state, result: {
        grant: "a".repeat(64), instance: "first-instance", epoch: "first-instance.1", items: [question], next_cursor: null } } : { owner: endpoint, state };
    }
    if (path !== "changes" && path !== "question-changes") return new Promise(() => {});
    return new Promise(resolve => { waits.add(resolve); signal?.addEventListener("abort", () => resolve(undefined), { once: true }); });
  };
  request.watchDenial = () => () => {};
  const clock = new WatchClock();
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), clock);
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "nonce");
  const stop = answers.observe();
  try {
    await signalArrival(() => !!answers.state.value?.loaded ? true : undefined).promise;
    state = "read_only";
    answers.refresh();
    await signalArrival(() => answers.permission.value === "read_only" ? true : undefined).promise;
    expect(answers.permission.value).toBe("read_only");
    reachable = false;
    for (const wake of [...waits]) { waits.delete(wake); wake(undefined); }
    await signalArrival(() => clock.delays.includes(1000) && coreOwnerFacts(owners.session.peek()!.data).connecting ? true : undefined).promise;
    expect(coreOwnerFacts(owners.session.peek()!.data).connecting).toBe(true);
    state = "ready"; reachable = true;
    const before = reads;
    const reopened = signalArrival(() => !coreOwnerFacts(owners.session.peek()!.data).connecting ? true : undefined);
    clock.fire(1000);
    await reopened.promise;
    expect(coreOwnerFacts(owners.session.peek()!.data).connecting).toBe(false);
    expect(reads).toBe(before);
    answers.refresh();
    await signalArrival(() => !!answers.state.value?.loaded && answers.permission.value === undefined ? true : undefined).promise;
    expect(reads).toBeGreaterThan(before);
    expect(answers.permission.value).toBeUndefined();
    expect(answers.state.value?.items.map(row => row.message_id)).toEqual(["q"]);
  } finally {
    stop();
    owners.session.peek()?.data.retireReadOwner();
  }
});

// Studio issue 602, decision 8027030980: on the enrolled page too, the answer is the draft of its question, and no reply
// closes or frees it. The bridge answers only "answered" or "not_answered", whatever Core refused with (Studio issue 625);
// either way the question waits, blocked with its draft and with no failure said, and the next read that began after
// the reply decides. A question that read leaves open shows the one failure.
function enrolled() {
  const endpoint = "https://remote.example";
  const row = (id: string) => ({ thread_id: "remote-thread", message_id: id, excerpt: `Question ${id}`, text_answer: true });
  const page = (items: unknown[], cursor: string | null = null) => ({ owner: endpoint, state: "ready", result: {
    grant: "a".repeat(64), instance: "one", epoch: "one.1", items, next_cursor: cursor } });
  const readCount = signal(0);
  const reads: { cursor?: string; resolve(value: unknown): void }[] = [];
  const answers: { body: unknown; resolve(value: unknown): void }[] = [];
  const request: EnrolledRequest = (path, body, signal) => new Promise(resolve => {
    if (path === "questions") { reads.push({ cursor: (body as { cursor?: string }).cursor, resolve }); readCount.value = reads.length; }
    else if (path === "answer") answers.push({ body, resolve });
    else signal?.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  request.watchDenial = () => () => {};
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const model = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "nonce");
  const settled = async () => { for (let i = 0; i < 20; i++) await flush(); };
  const reply = (result: string) => answers.at(-1)!.resolve({ owner: endpoint, state: "ready", result });
  const close = () => owners.session.peek()?.data.retireReadOwner();
  const readArrival = (after = 0) => signalArrival(() => readCount.value > after ? reads[after] : undefined).promise;
  const acceptFirst = async (ids: string[]) => {
    (await readArrival()).resolve(page(ids.map(row)));
    await signalArrival(() => model.state.value?.loaded ? true : undefined).promise;
  };
  return { model, row, page, reads, answers, settled, readArrival, acceptFirst, reply, close };
}

it("keeps a draft per enrolled question, blocks a waiting one with its failure, and lets the read after the reply decide", async () => {
  const e = enrolled(), { model } = e;
  const stop = model.observe();
  try {
    await e.acceptFirst(["q", "r"]);
    model.pick("q"); expect(model.edit("draft q")).toBe(true);
    model.pick("r"); expect(model.edit("draft r")).toBe(true);
    model.pick("q");
    const lists = e.reads.length;
    void model.send(); await e.settled();
    expect([model.running.value, model.canSend.value]).toEqual([true, false]);
    e.reply("not_answered"); await e.settled();
    // Waiting: blocked, with its draft and nothing said yet; the reply started a read.
    expect([model.draft.value, model.failure.value, model.running.value, model.canSend.value]).toEqual(["draft q", undefined, true, false]);
    expect(e.reads).toHaveLength(lists + 1);
    model.pick("r");
    expect([model.draft.value, model.failure.value, model.running.value]).toEqual(["draft r", undefined, false]);
    model.pick("q");
    e.reads.at(-1)!.resolve(e.page([e.row("q"), e.row("r")])); await e.settled();
    // Listed by that read: free again, with the failure of the last press.
    expect([model.draft.value, model.failure.value, model.canSend.value]).toEqual(["draft q", "not_answered", true]);
    void model.send(); await e.settled(); e.reply("answered"); await e.settled();
    expect(model.answered.value?.question).toBe("Question q");
    expect([model.current.value?.message_id, model.failure.value, model.canSend.value]).toEqual(["q", undefined, false]);
    e.reads.at(-1)!.resolve(e.page([e.row("r")])); await e.settled();
    expect(e.answers).toHaveLength(2);
    expect(model.current.value).toBeUndefined();
    model.pick("r");
    expect(model.draft.value).toBe("draft r");
  } finally { stop(); e.close(); }
});

it.each(["shutting down", "capacity", "terminal"] as const)("waits after Core's %s answer (not answered at the bridge), and the next read decides", async refusal => {
  const e = enrolled(), { model } = e;
  const stop = model.observe();
  try {
    await e.acceptFirst(["q"]);
    model.pick("q"); model.edit("draft q");
    void model.send(); await e.settled(); e.reply("not_answered"); await e.settled();
    // "not_answered" is no proof the question is closed: it waits with its draft, and nothing is said yet.
    expect([model.draft.value, model.failure.value, model.running.value]).toEqual(["draft q", undefined, true]);
    const closed = refusal === "terminal";
    e.reads.at(-1)!.resolve(e.page(closed ? [] : [e.row("q")])); await e.settled();
    if (closed) expect([model.current.value, model.draft.value]).toEqual([undefined, ""]);
    else {
      expect([model.draft.value, model.failure.value, model.canSend.value]).toEqual(["draft q", "not_answered", true]);
      void model.send(); await e.settled();
      expect(e.answers).toHaveLength(2);
    }
  } finally { stop(); e.close(); }
});

it("lets no enrolled read that began before the reply decide, and keeps a draft a partial page does not list", async () => {
  const e = enrolled(), { model } = e;
  const stop = model.observe();
  try {
    await e.acceptFirst(["q"]);
    model.pick("q"); model.edit("draft q");
    void model.send(); await e.settled();
    // A read that begins while the answer is on its way.
    model.refresh(); await e.settled();
    const older = e.reads.at(-1)!;
    e.reply("not_answered"); await e.settled();
    // The reply's read replaced the older one; the older page, without the question, does not count.
    older.resolve(e.page([])); await e.settled();
    expect([model.draft.value, model.running.value]).toEqual(["draft q", true]);
    // A partial page without it proves nothing: the draft stays, off screen, still waiting.
    e.reads.at(-1)!.resolve(e.page([e.row("x")], "more")); await e.settled();
    expect(model.current.value).toBeUndefined();
    model.refresh(); await e.settled();
    e.reads.at(-1)!.resolve(e.page([e.row("q")])); await e.settled();
    expect([model.current.value?.message_id, model.draft.value, model.failure.value, model.canSend.value]).toEqual(["q", "draft q", "not_answered", true]);
  } finally { stop(); e.close(); }
});

it("keeps a waiting enrolled question over leaving the list and reads again on return", async () => {
  const e = enrolled(), { model } = e;
  let stop = model.observe();
  try {
    await e.acceptFirst(["q"]);
    model.pick("q"); model.edit("draft q");
    void model.send(); await e.settled();
    stop();
    e.reply("not_answered"); await e.settled();
    const lists = e.reads.length;
    stop = model.observe();
    await e.readArrival(lists);
    const replaced = signalArrival(() => model.state.value?.items.some(item => item.message_id === "renewal-witness") ? true : undefined);
    e.reads.at(-1)!.resolve(e.page([e.row("q"), e.row("renewal-witness")]));
    await replaced.promise;
    expect([model.current.value?.message_id, model.draft.value, model.failure.value, model.canSend.value]).toEqual(["q", "draft q", "not_answered", true]);
  } finally { stop(); e.close(); }
});

// Decision 8028744707 point 5: text over the remote's size is kept as the draft; only Send is blocked, with its reason.
it("keeps an enrolled answer that is too long to send, and blocks only Send", async () => {
  const e = enrolled(), { model } = e;
  const stop = model.observe();
  try {
    await e.acceptFirst(["q"]);
    model.pick("q");
    const long = "x".repeat(64 * 1024 + 1);
    expect(model.edit(long)).toBe(true);
    expect([model.draft.value, model.tooLong.value, model.canSend.value]).toEqual([long, true, false]);
    expect(model.edit("short")).toBe(true);
    expect([model.tooLong.value, model.canSend.value]).toEqual([false, true]);
  } finally { stop(); e.close(); }
});
