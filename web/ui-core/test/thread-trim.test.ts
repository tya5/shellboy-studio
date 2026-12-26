import type { ScreenData } from "../src/owner-connection";
import { fixtureSource, fixtureThread } from "../../data/test/read-session";
import type { ThreadReadOutcome } from "../../data/src/errors";
import { signal } from "@preact/signals-core";
import type { ThreadExportOutcome } from "../../data/src/thread-export";
import { expect, it } from "vitest";
import type { GuideSource, Operations, Outcome, OwnerState, ThreadTrimPreview } from "../../data/src";
import { ThreadTrimReview, type TrimAskSettlement } from "../src/thread-trim";
import { guideDestinationKey, writableGuideDestination } from "../src/guide-sources";


const trimSource = { ...fixtureSource, thread: fixtureThread("thread") };
const cut = (marker: string): ThreadTrimPreview => ({
  threadId: "thread", marker, sourceIds: ["original"], timeSpan: null, logicalBytes: 1,
  summaries: 1, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false,
});
const unexpectedClosed = (): never => { throw new Error("a failure after close was published"); };
const source: GuideSource = { name: "notes", path: "/project/notes", readOnly: false };

function deferred<T>() {
  let settle!: (value: T) => void;
  const result = new Promise<T>(resolve => { settle = resolve; });
  return { result, settle };
}

it.each(["answered", "failed"] as const)("qualifies the exact marker after a delayed Ask: %s", async kind => {
  const held = deferred<ThreadReadOutcome<ThreadTrimPreview>>();
  let next = held.result;
  let observed: ((settlement: TrimAskSettlement) => void) | undefined;
  let bound = "";
  const commits: string[] = [];
  const ops: Pick<Operations, "previewThreadTrim" | "confirmThreadTrim" | "askThread"> = {
    previewThreadTrim: () => next,
    async askThread(thread, _text, dispatch) {
      expect(thread).toBe("thread");
      expect(dispatch.selectedInstance).toBe("core");
      expect(dispatch.canSend()).toBe(true);
      return { ok: true, value: { thread_id: "thread", message_id: "ask-id" } };
    },
    async confirmThreadTrim(preview, dispatch) {
      expect(dispatch.selectedInstance).toBe("core");
      expect(dispatch.canSend()).toBe(true);
      commits.push(preview.marker);
      return { ok: true, value: { gcJobId: "job-id" } };
    },
  };
  const review = new ThreadTrimReview(ops, "core", { owner: { endpoint: "test" }, threadId: "thread" }, () => true, (id, settle) => {
    bound = id;
    observed = settle;
    return () => { observed = undefined; };
  });
  const retired = cut("retired");
  const inflight = review.preview();
  review.invalidate();
  held.settle({ ok: true, source: trimSource, value: retired });
  await inflight;
  expect(review.view.value.kind).toBe("stale");
  await review.confirm(retired, unexpectedClosed);
  const before = cut("before-ask");
  next = Promise.resolve({ ok: true, source: trimSource, value: before });
  await review.preview();
  await review.extract(before, source, () => true);
  expect(bound).toBe("ask-id");
  expect(review.askView.value?.kind).toBe("awaiting");
  await review.confirm(before, unexpectedClosed);
  expect(commits).toHaveLength(0);
  observed!(kind === "answered" ? { kind, text: "response", partial: true }
    : { kind, error: { kind: "invalid_response", diagnosticText: "fixture refusal" } });
  expect(review.askView.value?.kind).toBe(kind);
  const fresh = cut("fresh");
  next = Promise.resolve({ ok: true, source: trimSource, value: fresh });
  await review.preview();
  await review.confirm(before, unexpectedClosed);
  await review.confirm(fresh, unexpectedClosed);
  expect(commits).toEqual(["fresh"]);
  expect(review.view.value.kind).toBe("queued");
  review.retire();
});

it("rejects a stale or substituted Docs destination before Ask reaches Core", async () => {
  const preview = cut("accepted");
  const identity = guideDestinationKey(source);
  const moved = { ...source, path: "/project/other" };
  let published: readonly GuideSource[] | undefined = undefined;
  const qualified = () => writableGuideDestination(published, identity) !== undefined;
  const error = { kind: "cancelled", diagnosticText: "Destination changed" } as const;
  const entered = deferred<Parameters<Operations["askThread"]>[2]>();
  const proceed = deferred<void>();
  let requests = 0;
  const review = new ThreadTrimReview({
    async previewThreadTrim() { return { ok: true, source: trimSource, value: preview }; },
    async confirmThreadTrim() { throw new Error("Unexpected Trim"); },
    async askThread(_thread, _text, dispatch) {
      requests++;
      entered.settle(dispatch);
      await proceed.result;
      expect(dispatch.canSend()).toBe(false);
      return { ok: false, error };
    },
  }, "core", { owner: { endpoint: "test" }, threadId: "thread" }, () => true, () => { throw new Error("Unexpected Ask receipt"); });
  await review.preview();
  await review.extract(preview, source, qualified);
  published = [moved];
  await review.extract(preview, source, qualified);
  expect(requests).toBe(0);
  expect(writableGuideDestination(published, guideDestinationKey(moved))).toBe(moved);
  published = [{ ...source }];
  const sending = review.extract(preview, source, qualified);
  const dispatch = await entered.result;
  expect(dispatch.canSend()).toBe(true);
  published = [moved];
  proceed.settle(undefined);
  await sending;
  expect(review.askView.value).toEqual({ kind: "failed", error });
});

const connected = (epoch: string): OwnerState => ({ state: "connected", info: {
  instance_id: "core", operation_epoch: epoch, protocol_version: 99, capabilities: [],
} });

it.each(["saved", "handedOff", "cancelled", "failed", "retired"] as const)("owns export, retirement and exact confirmation: %s", async outcome => {
  const owner = signal(connected("first"));
  const held = deferred<ThreadExportOutcome>();
  const called = deferred<AbortSignal>();
  const before = cut("before");
  const fresh = cut("fresh");
  const commits: ThreadTrimPreview[] = [];
  let preview = before;
  const review = new ThreadTrimReview({
    async previewThreadTrim() { return { ok: true, source: trimSource, value: preview }; },
    async askThread() { throw new Error("Unexpected Ask"); },
    async confirmThreadTrim(cut, dispatch) {
      expect(dispatch.canSend()).toBe(true);
      commits.push(cut);
      return { ok: true, value: { gcJobId: "job" } };
    },
  }, "core", { owner: { endpoint: "test" }, threadId: "thread" }, () => true, () => () => {}, (target, abort) => {
    expect(target).toEqual({ instance: "core", epoch: "first", thread: { owner: { endpoint: "test" }, threadId: "thread" } });
    called.settle(abort);
    return held.result;
  });
  review.observeOwner({ owner } as unknown as ScreenData);
  await review.preview();
  expect(review.confirmation).toEqual({ kind: "ready", preview: before });
  const exportDone = review.export();
  const abort = await called.result;
  expect(review.confirmation).toEqual({ kind: "exportPending", preview: before });
  await review.confirm(before, unexpectedClosed);
  expect(commits).toEqual([]);
  if (outcome === "retired") {
    owner.value = connected("replacement");
    expect(abort.aborted).toBe(true);
    expect(review.confirmation.kind).toBe("hidden");
    held.settle("saved");
    await exportDone;
    expect(review.exportView).toEqual({ available: true, kind: undefined });
    await review.confirm(before, unexpectedClosed);
    expect(commits).toEqual([]);
    preview = fresh;
    await review.preview();
  } else {
    held.settle(outcome);
    await exportDone;
    expect(review.exportView.kind).toBe(outcome);
  }
  expect(commits).toEqual([]);
  expect(review.confirmation).toEqual({ kind: "ready", preview });
  await review.confirm(preview, unexpectedClosed);
  expect(commits).toEqual([preview]);
  review.retire();
});


it.each([true, false])("settles a sent Trim after a same-instance epoch roll (accepted: %s)", async accepted => {
  const owner = signal(connected("first"));
  const preview = cut("reviewed");
  const receipt = deferred<Outcome<{ gcJobId: string }>>();
  const sent = deferred<void>();
  const failure = { kind: "invalid_response", diagnosticText: "fixture refusal" } as const;
  const review = new ThreadTrimReview({
    async previewThreadTrim() { return { ok: true, source: trimSource, value: preview }; },
    async askThread() { throw new Error("Unexpected Ask"); },
    confirmThreadTrim(marker, dispatch) {
      expect(marker).toBe(preview);
      expect(dispatch.canSend()).toBe(true);
      dispatch.onSent();
      sent.settle(undefined);
      return receipt.result;
    },
  }, "core", { owner: { endpoint: "test" }, threadId: "thread" }, () => true, () => () => {});
  review.observeOwner({ owner } as unknown as ScreenData);
  try {
    await review.preview();
    const confirming = review.confirm(preview, unexpectedClosed);
    await sent.result;
    owner.value = connected("replacement");
    expect(review.confirmation.kind).toBe("confirming");
    await review.preview();
    expect(review.view.value.kind).toBe("confirming");
    receipt.settle(accepted ? { ok: true, value: { gcJobId: "job" } } : { ok: false, error: failure });
    await confirming;
    expect(review.view.value).toEqual(accepted ? { kind: "queued", jobId: "job" } : { kind: "failed", error: failure });
  } finally {
    review.retire();
  }
});


it("retires an unsent Trim on epoch roll without overwriting the fresh review", async () => {
  const owner = signal(connected("first"));
  const entered = deferred<void>();
  const release = deferred<void>();
  const before = cut("before");
  const fresh = cut("fresh");
  let preview = before;
  const sends: ThreadTrimPreview[] = [];
  const review = new ThreadTrimReview({
    async previewThreadTrim() { return { ok: true, source: trimSource, value: preview }; },
    async askThread() { throw new Error("Unexpected Ask"); },
    async confirmThreadTrim(cut, dispatch) {
      entered.settle(undefined);
      await release.result;
      if (!dispatch.canSend()) {
        return { ok: false, error: { kind: "cancelled", diagnosticText: "fixture pre-send cancellation" } };
      }
      sends.push(cut);
      dispatch.onSent();
      return { ok: true, value: { gcJobId: "job" } };
    },
  }, "core", { owner: { endpoint: "test" }, threadId: "thread" }, () => true, () => () => {});
  review.observeOwner({ owner } as unknown as ScreenData);
  try {
    await review.preview();
    const confirming = review.confirm(before, unexpectedClosed);
    await entered.result;
    expect(review.confirmation.kind).toBe("confirming");
    owner.value = connected("replacement");
    expect(review.view.value.kind).toBe("stale");
    expect(review.confirmation.kind).toBe("hidden");
    preview = fresh;
    await review.preview();
    release.settle(undefined);
    await confirming;
    expect(sends).toEqual([]);
    expect(review.confirmation).toEqual({ kind: "ready", preview: fresh });
  } finally {
    review.retire();
  }
});

it.each([true, false])("a closed sheet hands a sent Trim's failure to its owner, and never sends an unsent one (Studio 635): sent %s", async sentBeforeClose => {
  const release = deferred<void>();
  const entered = deferred<void>();
  const failure = { kind: "owner", code: "conflict", diagnosticText: "fixture prune refusal" } as const;
  const sends: string[] = [];
  const closed: string[] = [];
  const review = new ThreadTrimReview({
    async previewThreadTrim() { return { ok: true, source: trimSource, value: cut("reviewed") }; },
    async askThread() { throw new Error("Unexpected Ask"); },
    async confirmThreadTrim(preview, dispatch) {
      if (sentBeforeClose) { sends.push(preview.marker); dispatch.onSent(); }
      entered.settle(undefined);
      await release.result;
      if (!sentBeforeClose) {
        if (!dispatch.canSend()) return { ok: false, error: { kind: "cancelled", diagnosticText: "fixture pre-send cancellation" } };
        sends.push(preview.marker);
      }
      return { ok: false, error: failure };
    },
  }, "core", { owner: { endpoint: "test" }, threadId: "thread" }, () => true, () => () => {});
  await review.preview();
  const ready = review.view.value;
  if (ready.kind !== "ready") throw new Error("no preview");
  const confirming = review.confirm(ready.preview, error => closed.push(error.diagnosticText));
  await entered.result;
  expect(review.view.value).toEqual({ kind: "confirming", sent: sentBeforeClose, preview: ready.preview });
  review.retire();
  release.settle(undefined);
  await confirming;
  expect(sends).toEqual(sentBeforeClose ? ["reviewed"] : []);
  expect(closed).toEqual(sentBeforeClose ? ["fixture prune refusal"] : []);
});
