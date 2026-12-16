import { describe, expect, it } from "vitest";
import { acceptOutputsWindow, applyOutputsDelta, decodeOutputsDelta, decodeOutputsWindow, outputsEmpty } from "../src/outputs-cut";

const thread = "release-review", at = "2026-12-16T03:00:00Z";
const artifact = (artifact_id: string, title: string) => ({ artifact_id, thread_id: thread, created_at: at, updated_at: at,
  latest: { title, version: 1, uri: "https://example.invalid/review", mime: null, created_at: at } });
const attachment = (attachment_id: string, path: string) => ({ attachment_id, thread_id: thread, path, source_node_id: "review-note",
  delivery_status: "applied", kind: "file", selected: true, managed: false, selected_order: 1 });
const window = (input: Record<string, unknown> = {}) => decodeOutputsWindow({ thread_id: thread, artifacts: [], attachments: [],
  artifacts_truncated: false, attachment_window: "complete", change_cursor: "synthetic-cut", ...input }, thread)!;
const delta = (input: Record<string, unknown>) => {
  const fact = decodeOutputsDelta({ coverage: "complete", artifacts: [], attachments: [], ...input }, thread);
  if (fact?.kind !== "complete") throw new Error("expected a covered committed change");
  return fact;
};

describe("committed Outputs", () => {
  it("only admits empty display after a complete committed window", () => {
    expect(outputsEmpty(undefined)).toBe(false);
    const partial = acceptOutputsWindow(window({ attachment_window: "first_row_too_large" }));
    expect(outputsEmpty(partial.artifacts)).toBe(true);
    expect(outputsEmpty(partial.attachments)).toBe(false);
    expect(outputsEmpty(acceptOutputsWindow(window(), partial).attachments)).toBe(true);
  });

  it("only replaces the changed section and accepts None after its keyed removal", () => {
    const empty = acceptOutputsWindow(window());
    const report = applyOutputsDelta(empty, delta({ artifacts: [{ kind: "upsert", item: artifact("report", "Release report") }] }));
    expect(report.artifacts.items.map(row => row.latest.title)).toEqual(["Release report"]);
    expect(outputsEmpty(report.artifacts)).toBe(false);
    expect(outputsEmpty(report.attachments)).toBe(true);
    const removed = applyOutputsDelta(report, delta({ artifacts: [{ kind: "remove", artifact_id: "report" }] }));
    expect(outputsEmpty(removed.artifacts)).toBe(true);
    expect(outputsEmpty(removed.attachments)).toBe(true);
  });

  it("never infers a removal from prefix absence or a change outside the prefix", () => {
    const notes = attachment("notes", "/workspace/release-notes.txt");
    const current = acceptOutputsWindow(window({ attachments: [notes] }));
    const recovered = acceptOutputsWindow(window({ attachment_window: "row_limit" }), current);
    expect(recovered.attachments.items.map(row => row.path)).toEqual([notes.path]);
    const updated = applyOutputsDelta(recovered, delta({ attachments: [
      { kind: "upsert", item: attachment("notes", "/workspace/reviewed-notes.txt"), in_prefix: false },
      { kind: "upsert", item: attachment("unpaged", "/workspace/unpaged.txt"), in_prefix: false },
    ] }));
    expect(updated.attachments.items.map(row => row.path)).toEqual(["/workspace/reviewed-notes.txt"]);
    const removed = applyOutputsDelta(updated, delta({ attachments: [{ kind: "remove", attachment_id: "notes" }] }));
    expect(removed.attachments.items).toEqual([]);
    expect(outputsEmpty(removed.attachments)).toBe(false);
  });

  it("distinguishes scoped loss from an invalid or wrong-Thread committed fact", () => {
    expect(decodeOutputsDelta({ coverage: "lost" }, thread)).toEqual({ kind: "lost" });
    expect(decodeOutputsDelta({ coverage: "complete", artifacts: [{ kind: "upsert", item: { ...artifact("report", "Report"), thread_id: "other" } }], attachments: [] }, thread)).toBeUndefined();
  });
});
