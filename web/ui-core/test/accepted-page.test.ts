import { describe, expect, it } from "vitest";
import { countFromCut, lastAcceptedPage, panelPageState, subjectState, type SubjectRead } from "../src/accepted-page";

describe("lastAcceptedPage", () => {
  const page = { items: ["held"] };
  it.each([
    ["accepted", { value: page, loading: false, stale: false, error: undefined }, page],
    ["hint received (stale)", { value: page, loading: false, stale: true, error: undefined }, page],
    ["read in flight", { value: page, loading: true, stale: true, error: undefined }, page],
    ["failed read", { value: page, loading: false, stale: true, error: { kind: "connection_lost" } }, undefined],
    ["no page yet", { value: undefined, loading: true, stale: false, error: undefined }, undefined],
  ] as const)("%s", (_, read, expected) => expect(lastAcceptedPage(read)).toBe(expected));
});

// #558 §0: no accepted cut is unknown, a partial cut is a lower bound (0+ included), only a complete cut is exact.
describe("countFromCut", () => {
  it.each([
    ["no cut", undefined, 0, undefined],
    ["read before the first cut", { loaded: false }, 0, undefined],
    ["read before the first cut, rows ignored", { loaded: false, complete: true }, 4, undefined],
    ["partial empty cut (0+)", { loaded: true, complete: false }, 0, { count: 0, exact: false }],
    ["partial cut", { loaded: true, complete: false }, 50, { count: 50, exact: false }],
    ["completeness unknown", { loaded: true }, 3, { count: 3, exact: false }],
    ["complete empty cut (exact zero)", { loaded: true, complete: true }, 0, { count: 0, exact: true }],
    ["complete cut", { loaded: true, complete: true }, 7, { count: 7, exact: true }],
    ["complete pages, partial coverage", { loaded: true, complete: true, coverage: "partial" }, 2, { count: 2, exact: false }],
    ["complete pages and coverage", { loaded: true, complete: true, coverage: "complete" }, 2, { count: 2, exact: true }],
  ] as const)("%s", (_, cut, n, expected) => expect(countFromCut(cut, n)).toEqual(expected));
});

describe("subjectState", () => {
  const read = (patch: Partial<SubjectRead>): SubjectRead => ({ loaded: true, firstLoading: false, readiness: "ready", ...patch });
  it.each([
    ["first read in flight", read({ loaded: false, firstLoading: true }), "loading"],
    ["refresh in flight is not a state", read({ firstLoading: true }), "ready"],
    ["accepted rows", read({}), "ready"],
    ["complete empty cut", read({ emptyAllowed: true }), "empty"],
    ["failed with retained rows", read({ error: { kind: "x" } }), "stale"],
    ["failed with no cut", read({ loaded: false, error: { kind: "x" } }), "failed"],
    // A lost connection is the status bar's fact, not a failed read: retained facts keep their state (#603).
    ["disconnected with retained rows", read({ readiness: "unavailable" }), "ready"],
    ["disconnected with a retained empty cut", read({ readiness: "unavailable", emptyAllowed: true }), "empty"],
    ["a read the lost connection ended, rows retained", read({ error: { kind: "connection_lost", message: "lost" } }), "ready"],
    ["a read not sent for no connection, rows retained", read({ error: { kind: "not_connected", message: "closed" } }), "ready"],
    ["a retired read (Studio issue 651), rows retained", read({ error: { kind: "cancelled", message: "Read session retired" } }), "ready"],
    ["failed while connected, then disconnected", read({ error: { kind: "x" }, readiness: "unavailable" }), "stale"],
    ["known connection loss before a cut without a read reply", read({ loaded: false, firstLoading: true, readiness: "disconnected" }), "disconnected"],
    ["unavailable access with no cut", read({ loaded: false, firstLoading: true, readiness: "unavailable" }), "unavailable"],
    ["failed before a cut while connected, then disconnected: still failed, with its Retry", read({ loaded: false, error: { kind: "x" }, readiness: "unavailable" }), "failed"],
    ["a read the lost connection ended before a cut", read({ loaded: false, error: { kind: "connection_lost" } }), "disconnected"],
    ["a read that could not start before a cut", read({ loaded: false, error: { kind: "not_connected" } }), "disconnected"],
    ["sign-in needed", read({ readiness: "denied" }), "sign-in-needed"],
  ] as const)("%s", (_, input, expected) => expect(subjectState(input)).toBe(expected));

  it("gives the panel page state of every read shape from the one rule", () => {
    for (const loaded of [undefined, false, true]) for (const loading of [false, true]) for (const error of [undefined, { kind: "x" }])
      for (const emptyAllowed of [undefined, false, true]) for (const disconnected of [false, true]) for (const waiting of [undefined, false, true]) {
        const page = { loaded, loading, error, emptyAllowed };
        const wait = waiting ?? loading;
        const expected = loaded ? error ? "stale" : emptyAllowed ? "empty" : "ready"
          : error ? "failed" : !disconnected && wait ? "loading" : disconnected ? "unavailable"
          : emptyAllowed ? "empty" : "ready";
        expect(panelPageState(page, disconnected, waiting)).toBe(expected);
      }
    expect(panelPageState(undefined, false)).toBe("loading");
  });
});
