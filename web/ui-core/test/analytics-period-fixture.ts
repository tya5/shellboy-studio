import type { FakeOwnerDb } from "../../data/test/harness";
import { usageItem, usagePage } from "./fixture";

export const ANALYTICS_NOW = Date.parse("2026-11-07T11:20:00Z");
const HOUR = 3_600_000;

/** One dataset, grouped as the owner would for the requested range and key. */
export function analyticsPeriodFixture(db: FakeOwnerDb) {
  const answer = db.answer.bind(db);
  db.answer = call => {
    const { group_by, since, until } = call.args as { group_by?: string; since?: string; until?: string };
    if (call.command !== "usage.get" || !since || !until || !["hour", "day", "thread"].includes(group_by ?? "")) return answer(call);
    const grouped = new Map<string, { count: number; input: number; cached: number; output: number; compactions: number; unknown: number }>();
    for (let i = 0; i < 30; i++) {
      const at = ANALYTICS_NOW - i * HOUR + (i === 24 ? 5 : -10) * 60_000;
      if (at < Date.parse(since) || at >= Date.parse(until)) continue;
      const local = new Date(at + 9 * HOUR).toISOString();
      const key = group_by === "hour" ? `${local.slice(0, 13)}:00:00+09:00` : group_by === "day" ? local.slice(0, 10) : i % 3 === 2 ? "child" : "lead";
      const g = grouped.get(key) ?? { count: 0, input: 0, cached: 0, output: 0, compactions: 0, unknown: 0 };
      const count = 4 + (i * 7 % 23);
      g.count += count;
      g.input += count * 1500;
      g.cached += count * (450 + 50 * (i % 7));
      g.output += count * 80;
      if (i % 4 === 0) g.compactions++;
      if (i === 5) g.unknown++;
      grouped.set(key, g);
    }
    const items = [...grouped].map(([key, g]) => {
      const item = usageItem(key, { ...g, summary: [g.compactions * 3600, g.compactions * 800, g.compactions * 110] });
      if (g.unknown) {
        const failed = usageItem(key, { count: 1, input: null, cached: null, output: null, unknown: 1, state: "failed" });
        Object.assign(item.model_attempts, failed.model_attempts);
        item.cache.paired_count = g.count;
        for (const k of ["input_tokens", "cached_tokens", "output_tokens"] as const) item.model_attempts.completed![k].unknown_count = 0;
      }
      return item;
    });
    return { ok: true, result: { ...usagePage(items), group_by } };
  };
}
