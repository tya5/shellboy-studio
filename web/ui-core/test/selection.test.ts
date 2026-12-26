import { describe, expect, it } from "vitest";
import { applySelectionRoute, deleteSelection, initialSelection, observeSelectionRead, requestedOpen, selectedThread, settleOpen, syncSelection } from "../src/selection";

const lead = { threadId: "lead" };
const active = settleOpen({ route: { view: "conversation" } }, { ok: true, value: lead }).state;
const next = { view: "conversation", threadId: "next" } as const;

describe("Workspace selection", () => {
  it("keeps the old route and handle when an explicit Thread admission is refused", () => {
    const old = applySelectionRoute(active, { view: "conversation", threadId: "lead" }).state;
    expect(requestedOpen(old, next)).toBe("next");
    const refusal = settleOpen(old, { ok: false, error: { kind: "busy", diagnosticText: "unavailable" } });
    expect(refusal).toMatchObject({ kind: "refused", state: { route: old.route, active: { handle: lead }, error: { kind: "busy", diagnosticText: "unavailable" } } });
    const admitted = settleOpen(refusal.state, { ok: true, value: { threadId: "next" } });
    expect(admitted).toMatchObject({ kind: "admitted", previous: lead });
    const published = applySelectionRoute(admitted.state, next);
    expect(published.clearFocus).toBe(true);
    expect(published.state.active?.handle.threadId).toBe("next");
    expect(selectedThread(published.state, "newest")).toBe("next");
  });

  it("pauses away from Conversation, resumes the same handle, and only opens for a new target", () => {
    const away = syncSelection(applySelectionRoute(active, { view: "analytics" }).state, "lead");
    if (away.kind !== "pause") throw new Error("missing pause");
    expect(away.handle.threadId).toBe("lead");
    expect(syncSelection(away.state, "lead")).toEqual({ kind: "unchanged" });
    const back = applySelectionRoute(away.state, { view: "conversation" }).state;
    expect(syncSelection(back, "lead")).toMatchObject({ kind: "resume", handle: lead });
    expect(syncSelection(back, "next")).toEqual({ kind: "open", id: "next" });
    expect(selectedThread(initialSelection(), "newest")).toBe("newest");
    expect(deleteSelection(back, "lead", new Set(["lead"]), "next")?.route).toEqual(next);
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
