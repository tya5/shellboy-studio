import { signal } from "@preact/signals-core";
import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { SessionCopy } from "../../../data/src/session-copy";
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";
import { MemoryStorage } from "../../../test-support/memory-storage";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { signalArrival } from "../../../test-support/signal-arrival";

// Studio #650: an enrolled half-written answer survives a reload of its tab under the grant the remote confirmed; a
// revoked grant takes its copy with it. Page memory keeps the text through the denial (#627).
const endpoint = "https://remote.example";
const question = { thread_id: "remote-thread", message_id: "q", excerpt: "Question from remote", text_answer: true };

/** One page of the tab with the enrolled Inbox; `reply` is what the remote answers to the questions read. */
function page(storage: MemoryStorage, reply: { current: unknown; continuation?: unknown }) {
  /** The open long-poll of the changes feed, after its baseline. */
  const feed = signal<(reply: unknown) => void>();
  const request: EnrolledRequest = async (path, body, abort) => {
    if (path === "questions") return (body as { cursor?: string }).cursor ? reply.continuation : reply.current;
    return new Promise(resolve => {
      if (path === "changes") feed.value = resolve;
      abort?.addEventListener("abort", () => resolve(undefined), { once: true });
    });
  };
  request.watchDenial = () => () => {};
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => owners.remote.value, () => owners.session.value?.data,
    intent => owners.enableAwaiting(remote, intent), request, () => {}, () => "nonce", { copy: new SessionCopy(() => storage), denied: () => owners.signInNeeded.value });
  const stop = answers.observe();
  /** The remote confirmed a grant: its first page is accepted and counted under that scope. */
  const confirmed = (excerpt = question.excerpt) => signalArrival(() =>
    answers.count.value && answers.state.value?.items.some(item => item.excerpt === excerpt) ? true : undefined).promise;
  const close = () => { stop(); owners.session.peek()?.data.retireReadOwner(); };
  /** The remote refuses the person on the changes feed, the read that is always open. */
  const denyOnFeed = async () => (await signalArrival(() => feed.value).promise)({ owner: endpoint, state: "sign_in_needed" });
  const hint = async () => (await signalArrival(() => feed.value).promise)({ owner: endpoint, state: "ready", page: {
    cursor: "hint", reset: false, reconcile: false, thread_ids: [question.thread_id],
  } });
  return { answers, owners, confirmed, denyOnFeed, hint, close };
}
const ready = (grant: string, items: unknown[], next_cursor: string | null = null) => ({ owner: endpoint, state: "ready", result: {
  grant, instance: "one", epoch: "one.1", items, next_cursor } });

it("brings back an enrolled half-written answer once the remote confirms the same grant, and not under another grant", async () => {
  const storage = new MemoryStorage(), reply = { current: ready("a".repeat(64), [question]) as unknown };
  const first = page(storage, reply);
  await first.confirmed();
  first.answers.pick("q");
  expect(first.answers.edit("half-written")).toBe(true);
  // The bridge announces another enrolled Studio: a change of scope, not a refusal of this grant.
  first.owners.follow("https://other.example");
  expect(first.answers.draft.value).toBe("");
  first.close();
  const second = page(storage, reply);
  try {
    await second.confirmed();
    second.answers.pick("q");
    expect(second.answers.draft.value).toBe("half-written");
    expect(second.answers.canSend.value).toBe(true);
  } finally { second.close(); }
  reply.current = ready("b".repeat(64), [question]);
  const third = page(storage, reply);
  try {
    await third.confirmed();
    third.answers.pick("q");
    expect(third.answers.draft.value).toBe("");
  } finally { third.close(); }
});

it("removes the copy of a grant whose remote asks the person to sign in, whichever read sees it", async () => {
  const storage = new MemoryStorage(), reply = { current: ready("a".repeat(64), [question]) as unknown };
  const first = page(storage, reply);
  try {
    await first.confirmed();
    first.answers.pick("q");
    first.answers.edit("half-written");
    await first.denyOnFeed();
    expect(await signalArrival(() => first.answers.permission.value).promise).toBe("sign_in_needed");
    expect(storage.length).toBe(0);
  } finally { first.close(); }
});

it("keeps the text in the open page through a sign-in denial, copies it again under the same grant, and brings nothing back after a denied reload (#627)", async () => {
  const storage = new MemoryStorage(), reply = { current: ready("a".repeat(64), [question]) as unknown };
  const first = page(storage, reply);
  try {
    await first.confirmed();
    first.answers.pick("q");
    first.answers.edit("half-written");
    await first.denyOnFeed();
    await signalArrival(() => first.answers.permission.value === "sign_in_needed" ? true : undefined).promise;
    expect(storage.length).toBe(0);
    // The person checks again and the remote confirms the same grant: page memory still holds the text, and the copy takes it.
    first.answers.refresh();
    await first.confirmed();
    first.answers.pick("q");
    expect([first.answers.draft.value, first.answers.canSend.value]).toEqual(["half-written", true]);
  } finally { first.close(); }
  const second = page(storage, reply);
  try {
    await second.confirmed();
    second.answers.pick("q");
    expect(second.answers.draft.value).toBe("half-written");
    await second.denyOnFeed();
    await signalArrival(() => second.answers.permission.value === "sign_in_needed" ? true : undefined).promise;
  } finally { second.close(); }
  const third = page(storage, reply);
  try {
    await third.confirmed();
    third.answers.pick("q");
    expect(third.answers.draft.value).toBe("");
  } finally { third.close(); }
});


for (const permission of ["read_only", "sign_in_needed"] as const) {
  it(`removes a previous page's copy when its first read is ${permission}`, async () => {
    const storage = new MemoryStorage(), grant = "a".repeat(64);
    const reply = { current: ready(grant, [question]) as unknown };
    const first = page(storage, reply);
    try {
      await first.confirmed();
      first.answers.pick("q");
      first.answers.edit("retired answer");
    } finally { first.close(); }
    reply.current = { owner: endpoint, state: permission };
    const blocked = page(storage, reply);
    try {
      await signalArrival(() => blocked.answers.permission.value === permission ? true : undefined).promise;
    } finally { blocked.close(); }
    reply.current = ready(grant, [question]);
    const third = page(storage, reply);
    try {
      await third.confirmed();
      third.answers.pick("q");
      expect(third.answers.draft.value).toBe("");
    } finally { third.close(); }
  });
}

it("keeps the live draft on grant replacement but does not restore the old grant's copy", async () => {
  const storage = new MemoryStorage(), grant = "a".repeat(64);
  const reply = { current: ready(grant, [question]) as unknown };
  const first = page(storage, reply);
  try {
    await first.confirmed();
    first.answers.pick("q");
    first.answers.edit("retired answer");
    const replacement = "Question confirmed by replacement grant";
    reply.current = ready("b".repeat(64), [{ ...question, excerpt: replacement }]);
    first.answers.refresh();
    await first.confirmed(replacement);
    first.answers.pick("q");
    expect(first.answers.draft.value).toBe("retired answer");
    first.answers.edit("");
  } finally { first.close(); }
  reply.current = ready(grant, [question]);
  const restored = page(storage, reply);
  try {
    await restored.confirmed();
    restored.answers.pick("q");
    expect(restored.answers.draft.value).toBe("");
  } finally { restored.close(); }
});

it.each([
  { name: "retires the superseded copy even if the hint continuation fails", reconfirm: false, expected: "" },
  { name: "copies the retained edit once its grant is reconfirmed on the same page", reconfirm: true, expected: "later edit in this page" },
])("$name", async ({ reconfirm, expected }) => {
  const storage = new MemoryStorage(), grant = "a".repeat(64);
  const older = { ...question, message_id: "older", excerpt: "Question on the next page" };
  const reply = { current: ready(grant, [question], "next") as unknown, continuation: ready(grant, [older]) as unknown };
  const first = page(storage, reply);
  try {
    await first.confirmed();
    first.answers.more();
    await first.confirmed(older.excerpt);
    first.answers.pick("q");
    expect(first.answers.edit("draft from A")).toBe(true);
    reply.current = ready("b".repeat(64), [question], "replacement-next");
    reply.continuation = undefined;
    const unavailable = signalArrival(() => first.answers.state.value?.unavailable ? true : undefined);
    try { await first.hint(); await unavailable.promise; } finally { unavailable.dispose(); }
    expect(first.answers.draft.value).toBe("draft from A");
    expect(first.answers.edit("later edit in this page")).toBe(true);
    if (reconfirm) {
      const excerpt = "Question confirmed again by the original grant";
      reply.current = ready(grant, [{ ...question, excerpt }]);
      first.answers.refresh();
      await first.confirmed(excerpt);
    }
  } finally { first.close(); }
  reply.current = ready(grant, [question]);
  const reloaded = page(storage, reply);
  try {
    await reloaded.confirmed();
    reloaded.answers.pick("q");
    expect(reloaded.answers.draft.value).toBe(expected);
  } finally { reloaded.close(); }
});
