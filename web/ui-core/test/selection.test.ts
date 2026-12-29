import { describe, expect, it } from "vitest";
import { applySelectionRoute, deleteSelection, initialSelection, observeSelectionRead, selectedThread } from "../src/selection";

describe("Workspace selection", () => {
  it("remembers the Thread away from Conversation and excludes a deleted fallback", () => {
    const active = { route: { view: "conversation" as const, threadId: "lead" }, last: "lead" };
    const away = applySelectionRoute(active, { view: "analytics" }).state;
    expect(selectedThread(away)).toBe("lead");
    expect(selectedThread(initialSelection(), "newest")).toBe("newest");
    expect(deleteSelection(active, "lead", new Set(["lead"]), "next")?.route).toEqual({ view: "conversation", threadId: "next" });
    expect(deleteSelection(active, "lead", new Set(["lead"]))?.state.deletedFallback).toEqual(new Set(["lead"]));
  });

  it("ignores detail for another Thread and only requires visibility after the first observation", () => {
    const first = observeSelectionRead({}, "lead", { thread_id: "lead" });
    expect(first.record).toMatchObject({ thread: "lead", requiresVisibility: false });
    expect(observeSelectionRead(first.cursor, "lead", { thread_id: "lead" }).record).toBeUndefined();
    const end = { node_id: "end", at: "2026-01-01T00:00:00Z" } as NonNullable<Parameters<typeof observeSelectionRead>[2]>["last_end_message"];
    expect(observeSelectionRead(first.cursor, "lead", { thread_id: "other", last_end_message: end }).record).toBeUndefined();
    expect(observeSelectionRead(first.cursor, "lead", { thread_id: "lead", last_end_message: end }).record).toMatchObject({ end, requiresVisibility: true });
    const away = observeSelectionRead(first.cursor, undefined, undefined);
    expect(observeSelectionRead(away.cursor, "lead", { thread_id: "lead" }).record?.requiresVisibility).toBe(false);
  });
});
