import type { PendingItem } from "../src/pending";
import { signal } from "@preact/signals-core";
import { describe, expect, it } from "vitest";
import { summary } from "../../data/test/harness";
import { decisionsCount, humanPendingCut, threadChildren, threadDecisions, type HumanPendingCut, type ReplyPage } from "../src/panel-decisions";
import type { ChildPageState } from "../../data/src/store-index";

// Studio 558 #8: one children projection per Thread.
describe("threadChildren", () => {
  const owner = { endpoint: "test" } as ChildPageState["parent"]["owner"];
  const child = summary("child", { parent_thread_id: "lead" });
  const page = (extra: Partial<ChildPageState> = {}) => ({ items: ["child"], rows: [child], nextCursor: undefined, loaded: true, loading: false,
    loadingMore: false, stale: false, error: undefined, partial: false, parent: { owner, threadId: "lead" }, ...extra }) as unknown as ChildPageState;
  const of = (has_children: boolean | undefined, childPage?: ChildPageState, connected = true) =>
    threadChildren({ threadId: "lead", summary: has_children === undefined ? undefined : { has_children }, page: childPage, connected });

  it("is loading with no demand while the own row is unread", () => {
    expect(of(undefined)).toMatchObject({ known: undefined, demand: false, complete: false, state: "loading", coverageReason: "common.loading", rows: [] });
  });
  it("is an exact empty when the own row has no children", () => {
    expect(of(false, page())).toMatchObject({ known: false, demand: false, complete: true, state: "empty", count: { count: 0, exact: true }, rows: [] });
  });
  it("follows the child page's cut when the own row has children", () => {
    expect(of(true)).toMatchObject({ demand: true, complete: false, state: "loading", count: undefined });
    expect(of(true, page())).toMatchObject({ complete: true, state: "ready", count: { count: 1, exact: true } });
    expect(of(true, page({ partial: true }))).toMatchObject({ complete: false, coverageReason: "panel.partial", count: { count: 1, exact: false } });
    // A More in flight is not a display state: the accepted cut keeps its coverage (design §0).
    expect(of(true, page({ partial: true, loadingMore: true }))).toMatchObject({ complete: false, coverageReason: "panel.partial", state: "ready" });
    expect(of(true, page({ rows: [], items: [], partial: true, loadingMore: true }))).toMatchObject({ coverageReason: "panel.partial" });
    expect(of(true, page({ rows: [], items: [], partial: true, firstLoading: true, loaded: false }))).toMatchObject({ coverageReason: "common.loading", state: "loading", count: undefined });
    expect(of(true, page({ rows: [], error: { kind: "owner", code: "internal", diagnosticText: "read failed" } }))).toMatchObject({ state: "failed", coverageReason: "sidebar.childReadFailed" });
    // A lost connection is the status bar's fact (#603): the accepted cut keeps its state and its exact count (#558 step 10).
    expect(of(true, page(), false)).toMatchObject({ state: "ready", count: { count: 1, exact: true } });
    expect(of(true, page(), false).coverageReason).toBeUndefined();
    expect(of(true, page({ error: { kind: "connection_lost", diagnosticText: "lost" } }), false)).toMatchObject({ state: "ready", complete: true });
  });
  // #603: the connection never turns failed into unavailable, and the continuation stays in place, blocked.
  it("keeps its state and its continuation over a lost connection", () => {
    const failure = { kind: "owner", code: "internal", diagnosticText: "read failed" } as const;
    const facts = ({ state, coverageReason, continuation, readRetry }: ReturnType<typeof of>) => ({ state, coverageReason, continuation, readRetry });
    for (const [name, connected, lost] of [
      ["failed first read", page({ rows: [], items: [], loaded: false, error: failure, action: "retry" }), page({ rows: [], items: [], loaded: false, error: failure, action: "offline" })],
      ["failed refresh", page({ error: failure, action: "retry" }), page({ error: failure, action: "offline" })],
      ["more pages", page({ partial: true, nextCursor: "c2", action: "more" }), page({ partial: true, nextCursor: "c2", action: "offline" })],
    ] as const) {
      const before = facts(of(true, connected));
      expect(facts(of(true, lost, false)), name).toEqual({ ...before, continuation: before.continuation && { ...before.continuation, blocked: true }, readRetry: before.readRetry && { ...before.readRetry, blocked: true } });
    }
  });
  // #558 step 10: an unread list has no count; an accepted partial empty cut is the lower bound 0+.
  it("has no count until the child page has an accepted cut", () => {
    expect(of(true).count).toBeUndefined();
    expect(of(true, page({ rows: [], items: [], partial: true, firstLoading: true, loaded: false })).count).toBeUndefined();
    expect(of(true, page({ rows: [], items: [], partial: true })).count).toEqual({ count: 0, exact: false });
  });
});

describe("threadDecisions", () => {
  const owner = { endpoint: "test" } as ChildPageState["parent"]["owner"];
  const children = (has_children: boolean | undefined, page?: Partial<ChildPageState>) => threadChildren({ threadId: "lead", connected: true,
    summary: has_children === undefined ? undefined : { has_children },
    page: page && { items: [], rows: [], nextCursor: undefined, loaded: true, loading: false, loadingMore: false, stale: false, error: undefined,
      partial: false, parent: { owner, threadId: "lead" }, ...page } as unknown as ChildPageState });
  const decisions = (childState: ReturnType<typeof threadChildren>, human: HumanPendingCut = { items: [], complete: true, loaded: true }, owed?: ReplyPage) =>
    threadDecisions({ context: { owner, threadId: "lead" }, owner, connected: true, children: childState, archivedChildren: [], human, owed, sent: undefined });
  const forYou = (childState: ReturnType<typeof threadChildren>, human?: HumanPendingCut) => decisions(childState, human).cards.forYou;

  it("keeps an empty For you partial while Direct children loads more", () => {
    expect(forYou(children(true, { partial: true }))).toMatchObject({ state: "partial", coverageReason: "panel.partial" });
    expect(forYou(children(true, { partial: true, loadingMore: true }))).toMatchObject({ state: "partial", coverageReason: "panel.partial" });
  });
  it("is loading with an unknown count only before the children are known", () => {
    expect(forYou(children(undefined))).toMatchObject({ state: "loading", count: undefined });
    expect(forYou(children(true, { partial: true, firstLoading: true, loaded: false }))).toMatchObject({ state: "loading" });
    expect(forYou(children(false))).toMatchObject({ state: "empty", count: { count: 0, exact: true } });
  });
  // #558 step 10: an unread list has no count, so it never shows 0+.
  it("has no count while the human list or a reply page is unread", () => {
    const decisions = (human: { complete?: boolean; loaded?: boolean; firstLoading?: boolean }, page?: { loaded: boolean; complete?: boolean }) => threadDecisions({
      context: { owner, threadId: "lead" }, owner, connected: true, children: children(false), archivedChildren: [], human: { items: [], ...human },
      owed: page && { items: [], cursor: page.complete ? undefined : "next", loading: false, loadingMore: false, error: undefined, ...page } as never, sent: undefined });
    expect(decisions({ firstLoading: true }).cards.forYou.count).toBeUndefined();
    expect(decisions({ loaded: true, complete: false }).cards.forYou.count).toEqual({ count: 0, exact: false });
    expect(decisions({ loaded: true, complete: true }).cards.owed_by.count).toBeUndefined();
    expect(decisions({ loaded: true, complete: true }, { loaded: false }).cards.owed_by.count).toBeUndefined();
    expect(decisions({ loaded: true, complete: true }, { loaded: true, complete: false }).cards.owed_by.count).toEqual({ count: 0, exact: false });
    expect(decisions({ loaded: true, complete: true }, { loaded: true, complete: true }).cards.owed_by.count).toEqual({ count: 0, exact: true });
  });
  // #558 step 10 decision 1: the accepted cut owns exactness; a lost connection or a failed refresh changes no count.
  it("keeps a complete Requests count exact after a loss or a failed refresh", () => {
    const requests = (connected: boolean, page: { complete: boolean; error?: unknown }) => threadDecisions({ context: { owner, threadId: "lead" }, owner, connected,
      children: children(false), archivedChildren: [], human: { items: [], loaded: true, complete: true },
      owed: { items: [], cursor: page.complete ? undefined : "next", loaded: true, loading: false, loadingMore: false, ...page } as never,
      sent: { items: [], loaded: true, complete: true, loading: false, loadingMore: false, error: page.error } as never }).cards;
    for (const [connected, error] of [[true, undefined], [false, undefined], [true, { kind: "owner", diagnosticText: "failed" }]] as const) {
      expect(requests(connected, { complete: true, error }).owed_by.count).toEqual({ count: 0, exact: true });
      expect(requests(connected, { complete: true, error }).asked_by.count).toEqual({ count: 0, exact: true });
      expect(requests(connected, { complete: false, error }).owed_by.count).toEqual({ count: 0, exact: false });
    }
  });
  // #603: a first read that failed while connected stays failed, with its Retry, when the connection is lost afterwards.
  it("keeps a failed first read failed over a lost connection", () => {
    const failure = { kind: "owner", code: "internal", diagnosticText: "read failed" };
    const cards = (connected: boolean) => threadDecisions({ context: { owner, threadId: "lead" }, owner, connected,
      children: children(false), archivedChildren: [], human: { items: [], loaded: false, error: failure },
      owed: { items: [], loaded: false, loading: false, loadingMore: false, error: failure } as never,
      sent: { items: [], loaded: false, loading: false, loadingMore: false, error: failure } as never }).cards;
    for (const card of ["forYou", "owed_by", "asked_by"] as const) {
      expect(cards(false)[card], card).toMatchObject({ state: cards(true)[card].state, coverageReason: "activity.listReadFailed" });
    }
  });
  // #558 step 10 decision 2: For you is the composite of the human cut and the children cut.
  it("counts For you from its accepted contributions", () => {
    const own = { id: "q", threadId: "lead" } as PendingItem;
    const card = (row: { children: ReturnType<typeof threadChildren>; human: { loaded?: boolean; complete?: boolean; error?: unknown; items?: PendingItem[] }; connected?: boolean }) => threadDecisions({
      context: { owner, threadId: "lead" }, owner, connected: row.connected ?? true, children: row.children, archivedChildren: [],
      human: { items: [], ...row.human }, owed: undefined, sent: undefined }).cards.forYou.count;
    const table: [string, Parameters<typeof card>[0], ReturnType<typeof card>][] = [
      ["human list unread", { children: children(false), human: { loaded: false } }, undefined],
      ["child page unread, no question", { children: children(true), human: { loaded: true, complete: true } }, undefined],
      ["child page unread, own question known", { children: children(true), human: { loaded: true, complete: true, items: [own] } }, { count: 1, exact: false }],
      ["own row unread, own question known", { children: children(undefined), human: { loaded: true, complete: true, items: [own] } }, undefined],
      ["accepted partial human list", { children: children(false), human: { loaded: true, complete: false } }, { count: 0, exact: false }],
      ["accepted partial child page", { children: children(true, { partial: true }), human: { loaded: true, complete: true } }, { count: 0, exact: false }],
      ["complete", { children: children(true, {}), human: { loaded: true, complete: true, items: [own] } }, { count: 1, exact: true }],
      ["complete, no children", { children: children(false), human: { loaded: true, complete: true } }, { count: 0, exact: true }],
      ["complete kept after a loss", { children: children(true, {}), human: { loaded: true, complete: true }, connected: false }, { count: 0, exact: true }],
      ["complete kept after a failure", { children: children(true, { error: { kind: "owner", code: "failed", diagnosticText: "failed" } }), human: { loaded: true, complete: true, error: { kind: "owner" } } }, { count: 0, exact: true }],
    ];
    for (const [name, row, expected] of table) expect(card(row), name).toEqual(expected);
  });
  // More on the human list is not a display state: the accepted cut keeps its coverage (design §0).
  it("keeps an empty For you partial while the human list loads more", () => {
    const human = humanPendingCut({ items: signal([]), complete: signal(false), error: signal(undefined), loading: signal(true), loaded: signal(true) });
    expect(forYou(children(false), human)).toMatchObject({ state: "partial", coverageReason: "panel.partial" });
  });
});

// The Decisions badge is For you plus Requests received (#546); asked_by is not an input.
describe("decisionsCount", () => {
  const part = (count: number, exact: boolean) => ({ count, exact });
  it("sums the parts and is exact only when every part is", () => {
    expect(decisionsCount(part(0, true), part(2, true))).toEqual(part(2, true));
    expect(decisionsCount(part(1, true), part(1, true))).toEqual(part(2, true));
    expect(decisionsCount(part(2, false), part(0, true))).toEqual(part(2, false));
  });
  it("is a lower bound with an unknown part and unknown when every part is", () => {
    expect(decisionsCount(undefined, part(2, true))).toEqual(part(2, false));
    expect(decisionsCount(undefined, undefined)).toBeUndefined();
  });
});
