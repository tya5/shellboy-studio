import { fixtureThread } from "../../data/test/read-session";
import { expect, it } from "vitest";
import { ThreadExportReview } from "../src/thread-export-review";

it("differentiates completed picker save and browser handoff and drops a late receipt after close", async () => {
  const review = new ThreadExportReview();
  const target = { instance: "a", epoch: "a.1", thread: fixtureThread("thread") };
  await review.start(async () => "handedOff", target, () => true);
  expect(review.kind).toBe("handedOff");
  await review.start(async () => "saved", target, () => true);
  expect(review.kind).toBe("saved");
  let finish!: (value: "saved") => void;
  let signal!: AbortSignal;
  const pending = review.start((_, abort) => {
    signal = abort;
    return new Promise(resolve => { finish = resolve; });
  }, target, () => true);
  review.retire();
  expect(signal.aborted).toBe(true);
  finish("saved");
  await pending;
  expect(review.kind).toBeUndefined();
});
