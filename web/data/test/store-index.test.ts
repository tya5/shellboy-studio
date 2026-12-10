import { describe, expect, it } from "vitest";
import { settleChildTotals, settleCut, observeCut, settleDisplayedObservation, projectRows, qualifiedRows, admitsRow, exactFacts, failList, nextActivePage, nextListPage, rowShape, startList, type ThreadListState } from "../src/store-index";
import type { OpError } from "../src/errors";
import type { ThreadSummary } from "../src/protocol";

const row = (thread_id: string, title = thread_id): ThreadSummary => ({ thread_id, title, activity: "idle", updated_at: "2026-01-01T00:00:00Z", cwd: "/fixture", state: "open", excerpt: "", has_children: false, awaiting_named_count_exact: true, awaiting_replies_count_exact: true, awaiting_thread_count_exact: true });
const filter = { query: "selected" };
const cutReceipt = { request: 1, epoch: 2, hint: 3, filter };
const oldBoundary = { cursor: "old-tail", receipt: cutReceipt };
const shown: ThreadListState = { filter, items: ["a", "b"], shape: [rowShape(row("a")), rowShape(row("b"))], continuation: oldBoundary, loaded: true, loading: false, loadingMore: false, stale: false, error: undefined };
const scope = { ...cutReceipt, leased: true };
const refusal: OpError = { kind: "owner", code: "invalid_cursor", message: "refused" };

describe("Child total settlement", () => {
  const receipt = { epoch: 2, hint: 3, lease: {} };
  const count = { ok: true, value: 2 } as const;
  const running = { ok: true, value: 1 } as const;
  const refused = { ok: false, error: refusal } as const;

  it("publishes each admitted fact independently, distinguishing refused from zero", () => {
    expect(settleChildTotals(receipt, receipt, { count, running })).toMatchObject({ count: 2, running: 1 });
    expect(settleChildTotals(receipt, receipt, { count, running: { ok: true, value: 0 } })).toMatchObject({ count: 2, running: 0 });
    expect(settleChildTotals(receipt, receipt, { count, running: refused })).toMatchObject({ count: 2, running: undefined });
    expect(settleChildTotals(receipt, receipt, { count: refused, running })).toMatchObject({ count: undefined, running: 1 });
  });

  it("discards a late result after same-instance epoch change or release and reacquisition of the same scope", () => {
    const afterEpochChange = { ...receipt, epoch: receipt.epoch + 1 };
    const reacquired = { ...receipt, lease: {} };
    for (const current of [undefined, afterEpochChange, reacquired, { ...receipt, hint: receipt.hint + 1 }]) {
      expect(settleChildTotals(receipt, current, { count, running })).toBeUndefined();
      expect(settleChildTotals(receipt, current, { count, running: refused })).toBeUndefined();
    }
    for (const current of [afterEpochChange, reacquired]) {
      expect(settleChildTotals(current, current, { count, running: { ok: true, value: 0 } })).toMatchObject({ count: 2, running: 0 });
    }
  });
});

describe("Index value transitions", () => {
  it("rejects late success and refusal when request, owner epoch, filter or child lease changed", () => {
    const success = { ok: true as const, value: { items: [row("new")] } };
    for (const changed of [{ ...scope, request: 3 }, { ...scope, epoch: 3 }, { ...scope, filter: { query: "elsewhere" } }, { ...scope, leased: false }]) {
      expect(nextListPage(cutReceipt, { ...changed, hint: 4 }, new Set(), success)).toEqual({ kind: "obsolete" });
      expect(nextListPage(cutReceipt, { ...changed, hint: 4 }, new Set(), { ok: false, error: refusal })).toEqual({ kind: "obsolete" });
    }
    expect(nextListPage(cutReceipt, { ...scope, hint: 4 }, new Set(), success)).toEqual({ kind: "superseded" });
    expect(nextListPage(cutReceipt, scope, new Set(), success)).toMatchObject({ kind: "page", rows: [row("new")] });
    expect(nextListPage(cutReceipt, scope, new Set(["repeat"]), { ok: true, value: { items: [], next_cursor: "repeat" } }))
      .toMatchObject({ kind: "refused", error: { code: "invalid_cursor" } });
  });

  it("keeps displayed order and cursor rules distinct for append, shape and replacement", () => {
    const fresh = new Map([["c", row("c")], ["a", row("a", "updated")]]);
    expect(startList(shown, filter, 3, undefined, true, cutReceipt)).toMatchObject({ limit: 1, shape: true });
    expect(startList(shown, filter, 3, filter, true, { ...cutReceipt, hint: 4 })).toMatchObject({ limit: 4, shape: false });
    expect(startList(shown, filter, 3, filter, false, cutReceipt).pending).toMatchObject({ loading: false, loadingMore: true });
    expect(startList(shown, { query: "new" }, 3, filter, false, cutReceipt)).toMatchObject({ append: undefined, limit: 1 });
    expect(startList(shown, filter, 3, filter, false, { ...cutReceipt, hint: 4 })).toMatchObject({ append: undefined, limit: 4 });
    expect(settleCut(shown, cutReceipt, fresh, "append", "new-tail").state).toMatchObject({ items: ["a", "b", "c"], continuation: { cursor: "new-tail", receipt: cutReceipt } });
    expect(settleCut(shown, cutReceipt, fresh, "shape", "new-tail").state).toMatchObject({ items: ["c", "a", "b"], continuation: oldBoundary, shape: [rowShape(row("c")), rowShape(row("a")), rowShape(row("b"))] });
    expect(settleCut(shown, cutReceipt, fresh, "replace", undefined).state).toMatchObject({ items: ["c", "a"], continuation: undefined });
    expect(failList(shown, refusal)).toMatchObject({ items: ["a", "b"], continuation: oldBoundary, stale: true, error: refusal });
  });

  it("settles leased membership separately from optional summaries and keeps unseen absence across continuations", () => {
    const first = row("first"), hidden = row("hidden"), tail = row("tail");
    const exact = { generation: 3, sequence: 5 };
    const members = new Map([["first", { row: first }]]);
    const note = observeCut(members, "hidden", exact, { kind: "absent" })!;
    expect(observeCut(new Map([["hidden", note]]), "hidden", { ...exact, sequence: 4 }, { kind: "present", fact: { receipt: exact, row: hidden } })).toBeUndefined();
    const rows = qualifiedRows(new Map([...members, ["hidden", { ...note, row: hidden }], ["tail", { row: tail }]]))!;
    const cut = settleCut(shown, cutReceipt, rows.rows, "replace", undefined, true, rows.exactRows);
    expect(cut.release).toBe("all");
    expect(cut.state.items).toEqual(["first", "tail"]);
    expect(projectRows(cut.state.items, cut.state.shape, new Map(), cut.state.leasedRows)).toEqual([first, tail]);
  });

  it("distinguishes exact payload admission failure from confirmed absence at settlement", () => {
    const receipt = { generation: 3, sequence: 5 };
    const members = new Map([["a", { row: row("a") }]]);
    const fact = { receipt, row: row("a", "winner") };
    const present = observeCut(members, "a", receipt, { kind: "present", fact })!;
    const qualified = qualifiedRows(new Map([["a", present]]))!;
    const { state } = settleCut(shown, cutReceipt, qualified.rows, "replace", undefined, true, qualified.exactRows);
    expect(projectRows(state.items, state.shape, new Map(), state.leasedRows, state.exactRows)).toEqual([fact.row]);
    const rejected = observeCut(members, "a", receipt, { kind: "refused" })!;
    expect(qualifiedRows(new Map([["a", rejected]]))).toBeUndefined();
    expect(settleDisplayedObservation(state, "a", { kind: "refused" })).toMatchObject({ items: ["a"], stale: true, error: { kind: "busy" } });
    expect(settleDisplayedObservation(state, "a", { kind: "absent" }).items).toEqual([]);
  });

  it("keeps newer exact rows and tombstones from being revived by older cuts", () => {
    const old = { generation: 3, sequence: 4 }, recent = { generation: 3, sequence: 5 };
    expect(admitsRow(3, recent, undefined)).toBe(false);
    expect(admitsRow(4, recent, undefined)).toBe(true);
    const observations = new Map([["a", recent]]);
    const items = [row("a", "late"), row("b"), row("unsolicited")];
    expect(exactFacts(["a", "b", "c"], { items, next_cursor: "more" }, old, observations).facts).toEqual([["b", row("b")]]);
    expect(exactFacts(["a", "b", "c"], { items }, old, observations).facts).toEqual([["b", row("b")], ["c", undefined]]);
  });

  it("distinguishes resumable Active failures from expired and repeated cursors", () => {
    expect(nextActivePage({ source: 0, retryable: true }, new Set(), { ok: false, error: refusal })).toEqual({ kind: "partial", retryable: true });
    expect(nextActivePage({ source: 0, retryable: true }, new Set(), { ok: false, error: { ...refusal, code: "cursor_expired" } })).toEqual({ kind: "partial", retryable: false });
    expect(nextActivePage({ source: 0, retryable: true }, new Set(["repeat"]), { ok: true, value: { items: [], next_cursor: "repeat" } })).toEqual({ kind: "partial", retryable: false });
    expect(nextActivePage({ source: 0, retryable: true }, new Set(), { ok: true, value: { items: [row("active")], next_cursor: "next" } })).toEqual({ kind: "page", position: { source: 0, cursor: "next", retryable: true }, ids: ["active"] });
    expect(nextActivePage({ source: 1, cursor: "tail", retryable: true }, new Set(["tail"]), { ok: true, value: { items: [] } }))
      .toMatchObject({ kind: "page", position: { source: 2, cursor: undefined } });
  });
});
