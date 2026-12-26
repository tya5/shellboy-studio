import { expect, it } from "vitest";
import { summary } from "../../data/test/harness";
import { provenAwaitingTotal } from "../src/threads";

// Studio issue 654: Needs you shows the number of waiting questions only while every owner's cut proves it.
it("totals waiting questions only over complete cuts with exact counts", () => {
  const waiting = (id: string, count: number, exact = true) => summary(id, { awaiting_named_count: count, awaiting_named_count_exact: exact });
  const local = { items: [waiting("a", 2), waiting("b", 1)], complete: true };
  expect(provenAwaitingTotal([local, { items: [waiting("c", 3)], complete: true }])).toEqual({ count: 6, exact: true });
  expect(provenAwaitingTotal([local, { items: [], complete: true }])).toEqual({ count: 3, exact: true });
  // A cut with more pages, a lower-bound count or an owner not read gives no number at all.
  expect(provenAwaitingTotal([local, { items: [waiting("c", 3)], complete: false }])).toBeUndefined();
  expect(provenAwaitingTotal([local, { items: [waiting("c", 3, false)], complete: true }])).toBeUndefined();
  expect(provenAwaitingTotal([local, undefined])).toBeUndefined();
});
