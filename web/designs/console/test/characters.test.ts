import { describe, expect, it } from "vitest";
import { heldCharacter, rowCharacter } from "../system/components/ConversationRow";

describe("conversation characters", () => {
  it("maps only explicit owner states to character variants and state tiles", () => {
    expect(["running", "waiting", "awaiting", "recovery", "failed", "idle", "error", "unknown", undefined].map(rowCharacter)).toEqual([
      { name: "thinking", running: true, tone: "accent" },
      { name: "thinking", running: false, tone: "muted" },
      { name: "ask", running: false, tone: "wait" },
      { name: "error", running: false, tone: "bad" },
      { name: "error", running: false, tone: "bad" },
      { name: "neutral", running: false, tone: "muted" },
      { name: "neutral", running: false, tone: "muted" },
      { name: "neutral", running: false, tone: "muted" },
      { name: "neutral", running: false, tone: "muted" },
    ]);
  });

  it("keeps held messages still and muted, and none held neutral", () => {
    expect([0, 1, 3].map(heldCharacter)).toEqual([
      { name: "neutral", running: false, tone: "muted" },
      { name: "thinking", running: false, tone: "muted" },
      { name: "thinking", running: false, tone: "muted" },
    ]);
  });
});
