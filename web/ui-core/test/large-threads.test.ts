import { expect, it, vi } from "vitest";
import { summary } from "../../data/test/harness";
import type { Operations } from "../../data/src";
import { LargeThreadReview } from "../src/large-threads";

it("does not measure on list entry and stops without starting a successor", async () => {
  let finish!: (value: Awaited<ReturnType<Operations["threadSize"]>>) => void;
  const held = new Promise<Awaited<ReturnType<Operations["threadSize"]>>>(resolve => { finish = resolve; });
  const threadSize = vi.fn<Operations["threadSize"]>(() => held);
  const threadList: Operations["threadList"] = async () => ({ ok: true, value: { items: [summary("first"), summary("second")] } });
  const review = new LargeThreadReview({ threadList, threadSize }, "owner", () => true);
  await review.page();
  expect(threadSize).not.toHaveBeenCalled();
  const attempt = review.measure(true);
  expect(threadSize).toHaveBeenCalledWith("first", "owner", expect.anything());
  review.stop();
  await review.measure(true);
  finish({ ok: true, value: { history: 5, total: 8 } });
  await attempt;
  expect(threadSize).toHaveBeenCalledTimes(1);
  expect(review.sizes.value.get("first")?.total).toBe(8);
  expect(review.pending.value).toBeUndefined();
});
