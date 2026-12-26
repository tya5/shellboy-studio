import { expect, it } from "vitest";
import { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { EnrolledRequest } from "../../../data/src/enrolled-transport";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { SessionCopy } from "../../../data/src/session-copy";
import { flush } from "../../../data/test/harness";
import { WatchClock, watchBaseline } from "../../../test-support/enrolled-watch";
import { MemoryStorage } from "../../../test-support/memory-storage";
import { OwnerSwitch } from "../../../ui-core/src/owner-switch";

// Studio #650: an enrolled half-written answer survives a reload of its tab under the grant the remote confirmed; a
// revoked grant takes its copy with it.
const endpoint = "https://remote.example";
const question = { thread_id: "remote-thread", message_id: "q", excerpt: "Question from remote", text_answer: true };

/** One page of the tab with the enrolled Inbox; `reply` is what the remote answers to the questions read. */
function page(storage: MemoryStorage, reply: { current: unknown }) {
  const request: EnrolledRequest = async (path, _body, signal) => {
    if (path === "questions") return reply.current;
    return new Promise(resolve => signal?.addEventListener("abort", () => resolve(undefined), { once: true }));
  };
  request.watchDenial = () => () => {};
  const owners = new OwnerSwitch(new RetainedBudget(), watchBaseline(endpoint, request), new WatchClock());
  owners.follow(endpoint);
  const remote = owners.remote.peek()!;
  const answers = new EnrolledAnswers(() => remote.endpoint, () => owners.session.value?.data,
    () => owners.enableAwaiting(remote), request, () => {}, () => "nonce", new SessionCopy(() => storage));
  const stop = answers.observe();
  const settled = async () => { for (let i = 0; i < 20; i++) await flush(); };
  const close = () => { stop(); owners.session.peek()?.data.retireReadOwner(); };
  return { answers, settled, close };
}
const ready = (grant: string, items: unknown[]) => ({ owner: endpoint, state: "ready", result: {
  grant, instance: "one", epoch: "one.1", items, next_cursor: null } });

it("brings back an enrolled half-written answer once the remote confirms the same grant, and not under another grant", async () => {
  const storage = new MemoryStorage(), reply = { current: ready("a".repeat(64), [question]) as unknown };
  const first = page(storage, reply);
  await first.settled();
  first.answers.pick("q");
  expect(first.answers.edit("half-written")).toBe(true);
  first.close();
  const second = page(storage, reply);
  try {
    await second.settled();
    second.answers.pick("q");
    expect(second.answers.draft.value).toBe("half-written");
    expect(second.answers.canSend.value).toBe(true);
  } finally { second.close(); }
  reply.current = ready("b".repeat(64), [question]);
  const third = page(storage, reply);
  try {
    await third.settled();
    third.answers.pick("q");
    expect(third.answers.draft.value).toBe("");
  } finally { third.close(); }
});

it("removes the copy of a grant that no longer answers, before anything else can read it", async () => {
  const storage = new MemoryStorage(), reply = { current: ready("a".repeat(64), [question]) as unknown };
  const first = page(storage, reply);
  try {
    await first.settled();
    first.answers.pick("q");
    first.answers.edit("half-written");
    expect(storage.length).toBe(1);
    reply.current = { owner: endpoint, state: "sign_in_needed" };
    first.answers.refresh();
    await first.settled();
    expect(first.answers.permission.value).toBe("sign_in_needed");
    expect(storage.length).toBe(0);
  } finally { first.close(); }
});
