import { expect, it } from "vitest";
import { settleCompactions, type CompactionRead } from "../src/thread-compactions";

it("distinguishes a bounded empty cut, malformed refresh, and complete empty cut", () => {
  let read: CompactionRead = { failed: false };
  const publish = (items: unknown[], coverage: unknown = { candidate_limit_reached: false }) => {
    read = settleCompactions(read, { ok: true, value: { items, limit: 3, filters: { thread_id: "lead" }, more: false, period: null, coverage } });
    return read;
  };
  expect(publish([], { candidate_limit_reached: false, latest_complete: false })).toEqual({ cut: { complete: false, rows: [] }, failed: false });
  const accepted = publish([{ event_id: "fixture-compaction", kind: "automatic", trigger: { input_tokens: 321 } }]).cut;
  expect(accepted?.rows).toHaveLength(1);
  expect(publish([{ kind: "automatic", trigger: { input_tokens: 999 } }])).toEqual({ cut: accepted, failed: true });
  for (const coverage of [{}, { candidate_limit_reached: "false" }, { candidate_limit_reached: false, latest_complete: "false" }]) {
    expect(publish([], coverage)).toEqual({ cut: accepted, failed: true });
  }
  expect(publish([])).toEqual({ cut: { complete: true, rows: [] }, failed: false });
});
