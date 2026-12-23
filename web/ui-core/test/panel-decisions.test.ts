import { describe, expect, it } from "vitest";
import { summary } from "../../data/test/harness";
import { threadChildren } from "../src/panel-decisions";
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
    expect(of(true)).toMatchObject({ demand: true, complete: false, state: "loading" });
    expect(of(true, page())).toMatchObject({ complete: true, state: "ready", count: { count: 1, exact: true } });
    expect(of(true, page({ partial: true }))).toMatchObject({ complete: false, coverageReason: "panel.partial", count: { count: 1, exact: false } });
    expect(of(true, page({ rows: [], error: { kind: "not_connected", message: "read failed" } }))).toMatchObject({ state: "failed", coverageReason: "sidebar.childReadFailed" });
    expect(of(true, page(), false)).toMatchObject({ state: "stale", coverageReason: "common.notReadable", count: { count: 1, exact: false } });
  });
});
