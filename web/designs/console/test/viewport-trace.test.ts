import { describe, expect, it } from "vitest";
import { createTrace } from "../screens/viewportTrace";

describe("viewport trace", () => {
  it("retains only the most recent entries in source order and counts discarded entries", () => {
    const trace = createTrace(3);
    for (let i = 0; i < 8; i++) trace.record({ t: i / 2 });
    expect(trace.snapshot()).toEqual({ dropped: 5, entries: [
      { seq: 5, t: 2.5 }, { seq: 6, t: 3 }, { seq: 7, t: 3.5 },
    ] });
    trace.record({ t: 4, source: "write" });
    expect(trace.snapshot().entries.at(-1)).toEqual({ seq: 8, t: 4, source: "write" });
  });
});
