import { describe, expect, it } from "vitest";
import { RetainedBudget, RetainedMap, retainedStringBytes } from "../src/retained-budget";

const body = "a".repeat(256);
const charge = retainedStringBytes(body);

function fixture(limit: number) {
  const budget = new RetainedBudget(limit);
  const bodies = new Map<string, { value: string; touch(): void; pin(): () => void }>();
  const reads: string[] = [];
  const read = (key: string) => {
    const hit = bodies.get(key);
    if (hit) { hit.touch(); return hit; }
    reads.push(key);
    const ticket = budget.reserve(charge, () => { bodies.delete(key); });
    if (!ticket) return;
    const entry = { value: body, touch: ticket.touch, pin: ticket.pin };
    bodies.set(key, entry);
    return entry;
  };
  return { budget, bodies, reads, read };
}

describe("shared retained budget", () => {
  it("reuses resident data and gives a revisit priority over the oldest cold entry", () => {
    const { read, reads, bodies } = fixture(1500);
    read("history");
    read("catalog");
    expect(read("history")?.value).toBe(body);
    expect(reads).toEqual(["history", "catalog"]);
    read("shell");
    expect([...bodies.keys()]).toEqual(["history", "shell"]);
    expect(read("catalog")?.value).toBe(body);
    expect(reads).toEqual(["history", "catalog", "shell", "catalog"]);
  });

  it("charges a pinned replacement group by its net size", () => {
    const budget = new RetainedBudget(4096);
    const rows = new RetainedMap<string, string>(budget);
    rows.set("old", "large", 1000);
    const closeOld = rows.pin("old"), closeNew = rows.pin("new");
    try {
      budget.setLimit(budget.usage.peek().pinned);
      expect(rows.setPinned(new Map([
        ["old", { value: "smaller", bytes: 500 }],
        ["new", { value: "too large", bytes: 500 }],
      ]), new Set(["old", "new"]))).toBe(false);
      expect(rows.peek("old")).toBe("large");
      expect(rows.peek("new")).toBeUndefined();
      expect(rows.setPinned(new Map([
        ["old", { value: "smaller", bytes: 500 }],
        ["new", { value: "fits", bytes: 300 }],
      ]), new Set(["old", "new"]))).toBe(true);
      expect(rows.peek("old")).toBe("smaller");
      expect(rows.peek("new")).toBe("fits");
    } finally { closeOld(); closeNew(); rows.clear(); }
    expect(budget.usage.peek()).toEqual({ used: 0, pinned: 0 });
  });

  it("keeps pins through pressure until the last reader releases them", () => {
    const { budget, read, bodies } = fixture(1500);
    const entry = read("open detail")!;
    const closeDetail = entry.pin(), closeWindow = entry.pin();
    read("cold");
    budget.setLimit(0);
    expect([...bodies.keys()]).toEqual(["open detail"]);
    expect(budget.usage.value.pinned).toBe(budget.usage.value.used);
    expect(read("new")).toBeUndefined();
    closeDetail();
    closeDetail();
    expect(bodies.has("open detail")).toBe(true);
    closeWindow();
    expect(bodies.size).toBe(0);
    expect(budget.usage.value).toEqual({ used: 0, pinned: 0 });
  });
});
