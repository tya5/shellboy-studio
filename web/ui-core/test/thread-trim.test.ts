import { expect, it } from "vitest";
import type { GuideSource, Operations, Outcome, ThreadTrimPreview } from "../../data/src";
import { ThreadTrimReview, type TrimAskSettlement } from "../src/thread-trim";

const cut = (marker: string): ThreadTrimPreview => ({
  threadId: "thread", marker, sourceIds: ["original"], timeSpan: null, logicalBytes: 1,
  summaries: 1, spills: 0, protectedSources: 0, sharedSummaries: 0, sharedSpills: 0, spillRetrievalLost: false,
});
const source: GuideSource = { name: "notes", path: "/project/notes", readOnly: false };

function deferred<T>() {
  let settle!: (value: T) => void;
  const result = new Promise<T>(resolve => { settle = resolve; });
  return { result, settle };
}

it.each(["answered", "failed"] as const)("qualifies the exact marker after a delayed Ask: %s", async kind => {
  const held = deferred<Outcome<ThreadTrimPreview>>();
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
  const review = new ThreadTrimReview(ops, "core", "thread", () => true, (id, settle) => {
    bound = id;
    observed = settle;
    return () => { observed = undefined; };
  });
  const retired = cut("retired");
  const inflight = review.preview();
  review.invalidate();
  held.settle({ ok: true, value: retired });
  await inflight;
  expect(review.view.value.kind).toBe("stale");
  await review.confirm(retired);
  const before = cut("before-ask");
  next = Promise.resolve({ ok: true, value: before });
  await review.preview();
  await review.extract(before, source, () => true);
  expect(bound).toBe("ask-id");
  expect(review.askView.value?.kind).toBe("awaiting");
  await review.confirm(before);
  expect(commits).toHaveLength(0);
  observed!(kind === "answered" ? { kind, text: "response", partial: true }
    : { kind, error: { kind: "invalid_response", message: "fixture refusal" } });
  expect(review.askView.value?.kind).toBe(kind);
  const fresh = cut("fresh");
  next = Promise.resolve({ ok: true, value: fresh });
  await review.preview();
  await review.confirm(before);
  await review.confirm(fresh);
  expect(commits).toEqual(["fresh"]);
  expect(review.view.value.kind).toBe("queued");
  review.retire();
});
