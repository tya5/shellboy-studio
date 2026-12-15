import { RetainedBudget } from "../src/retained-budget";
import { expect, it } from "vitest";
import { applyNamedUnit, decodeNamedWait, finishNamedJoin, NamedPageJoin, type NamedOrder, type NamedUnit, type NamedWatch } from "../src/named-request-cut";

type Row = { message_id: string; order_key: NamedOrder };
const first = { message_id: "ask-1", order_key: ["2026-12-13T00:00:01Z", "receipt-1"] as NamedOrder };
const boundary = { message_id: "ask-2", order_key: ["2026-12-13T00:00:02Z", "receipt-2"] as NamedOrder };
const inside = { message_id: "ask-3", order_key: ["2026-12-13T00:00:02Z", "receipt-0"] as NamedOrder };
const newer = { message_id: "ask-4", order_key: ["2026-12-13T00:00:03Z", "receipt-3"] as NamedOrder };

it("applies exact IDs and admits every committed ask in key order", () => {
  const after = applyNamedUnit([first, boundary], [{ disposition: "replied", message_id: boundary.message_id }]);
  expect(after).toEqual([first]);
  expect(applyNamedUnit(after, [
    { disposition: "pending", message_id: newer.message_id, row: newer },
    { disposition: "pending", message_id: inside.message_id, row: inside },
    { disposition: "cancelled", message_id: "ask-absent" },
  ])).toEqual([first, inside, newer]);
});

it("applies a held crossing unit only when Core proves it, before the join reply's new unit", () => {
  const crossing: NamedUnit<Row> = { cursor: "opaque-crossing", facts: [{ message_id: first.message_id, disposition: "pending", row: first }] };
  const current: NamedUnit<Row> = { cursor: "opaque-current", facts: [{ message_id: first.message_id, disposition: "replied" }] };
  const page = { page: "opaque-page" };
  expect(finishNamedJoin(page, { reset: false, coverage: "not_reached", extension: crossing }))
    .toEqual({ kind: "continue", join: { ...page, held: crossing } });
  const join = { ...page, held: crossing };
  expect(finishNamedJoin(join, { reset: false, coverage: "apply_unit", extension: current }))
    .toEqual({ kind: "joined", units: [crossing, current] });
  expect(finishNamedJoin(join, { reset: false, coverage: "covered", extension: current }))
    .toEqual({ kind: "joined", units: [current] });
  expect(finishNamedJoin(join, { reset: false, coverage: "covered", extension: "gap" })).toEqual({ kind: "repair" });
  expect(finishNamedJoin(join, { reset: true, coverage: "apply_unit" })).toEqual({ kind: "repair" });
});

it("accepts Core's fence position pairs and rejects the others", () => {
  const decode = (position: string, coverage: string) => decodeNamedWait({ reset: false, fence: { position, coverage } }, false, () => undefined);
  for (const coverage of ["covered", "apply_unit", "gap"]) expect(decode("before", coverage)).toEqual({ reset: false, coverage });
  expect(decode("at", "covered")).toEqual({ reset: false, coverage: "covered" });
  expect(decode("after", "not_reached")).toEqual({ reset: false, coverage: "not_reached" });
  for (const [position, coverage] of [["before", "not_reached"], ["at", "gap"], ["after", "covered"]]) expect(decode(position!, coverage!)).toBeUndefined();
});

it("rejoins every accepted first page, holding the latest unit even when it was already applied", () => {
  const fences: NamedWatch["fence"][] = [];
  const applied: NamedUnit<Row>[][] = [];
  let repairs = 0;
  const join = new NamedPageJoin<Row>(fence => fences.push(fence), units => { applied.push([...units]); }, () => { repairs++; });
  const unit: NamedUnit<Row> = { cursor: "unit-1", facts: [{ message_id: first.message_id, disposition: "replied" }] };
  join.baseline("page");
  join.receive({ reset: false, coverage: "covered" }, { page_cursor: "page" });
  expect(join.ready).toBe(true);
  join.receive({ reset: false, extension: unit }, undefined);
  expect(applied).toEqual([[unit]]);
  // The same token after a repair still starts a join that carries the last unit.
  join.receive({ reset: false, extension: "gap" }, undefined);
  expect(repairs).toBe(1);
  join.baseline("page");
  expect(fences.at(-1)).toEqual({ page_cursor: "page" });
  join.receive({ reset: false, coverage: "covered" }, { page_cursor: "page" });
  expect(join.ready).toBe(true);
  join.baseline("page");
  expect(fences.at(-1)).toEqual({ page_cursor: "page" });
  join.receive({ reset: false, extension: unit }, undefined);
  join.baseline("page");
  expect(fences.at(-1)).toEqual({ page_cursor: "page", unit_cursor: "unit-1" });
  join.receive({ reset: false, coverage: "apply_unit" }, { page_cursor: "page", unit_cursor: "unit-1" });
  expect(applied.at(-1)).toEqual([unit]);
});

it("charges the held proof until it is superseded or retired", () => {
  const budget = new RetainedBudget();
  const join = new NamedPageJoin<Row>(() => {}, () => {}, () => {}, budget);
  join.baseline("page");
  join.receive({ reset: false, coverage: "covered" }, { page_cursor: "page" });
  join.receive({ reset: false, extension: { cursor: "next", facts: [{ message_id: first.message_id, disposition: "pending", row: first }] } }, undefined);
  const body = budget.usage.peek().used;
  expect(body).toBeGreaterThan(0);
  join.suspend();
  expect(budget.usage.peek().used).toBe(body);
  join.baseline("replacement");
  join.receive({ reset: false, coverage: "covered", extension: { cursor: "terminal", facts: [{ message_id: first.message_id, disposition: "replied" }] } }, { page_cursor: "replacement", unit_cursor: "next" });
  expect(budget.usage.peek().used).toBeLessThan(body);
  join.close();
  expect(budget.usage.peek().used).toBe(0);
});


it("applies proven asks and terminal facts when the optional proof cannot be retained", () => {
  const budget = new RetainedBudget(0);
  let rows: readonly Row[] = [];
  let repairs = 0;
  const fences: NamedWatch["fence"][] = [];
  const join = new NamedPageJoin<Row>(fence => fences.push(fence), units => {
    for (const unit of units) rows = applyNamedUnit(rows, unit.facts);
  }, () => { repairs++; }, budget);
  join.baseline("page");
  join.receive({ reset: false, coverage: "covered" }, { page_cursor: "page" });
  join.receive({ reset: false, extension: { cursor: "ask", facts: [{ message_id: first.message_id, disposition: "pending", row: first }] } }, undefined);
  expect(rows).toEqual([first]);
  join.receive({ reset: false, extension: { cursor: "reply", facts: [{ message_id: first.message_id, disposition: "replied" }] } }, undefined);
  expect(rows).toEqual([]);
  expect(repairs).toBe(0);
  join.suspend();
  join.baseline("new");
  expect(fences.at(-1)).toEqual({ page_cursor: "new" });
  join.close();
});
