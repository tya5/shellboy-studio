import type { Outcome } from "../../data/src";
import type { CompactListResult } from "../../data/src/protocol";
import { readCompactionEvent, type CompactionEvent } from "./analytics";
import { readFailed } from "./accepted-page";

export type CompactionRead = {
  cut?: { rows: readonly CompactionEvent[]; complete: boolean };
  failed: boolean;
};

export function settleCompactions(previous: CompactionRead, result: Outcome<CompactListResult>): CompactionRead {
  // A read the lost connection ended leaves the accepted cut as it was (#603).
  if (!result.ok) return readFailed(result.error) ? { ...previous, failed: true } : previous;
  const { items, coverage, more } = result.value;
  const rows = items.map(readCompactionEvent);
  if (!rows.every(row => row !== undefined)) return { ...previous, failed: true };
  const facts = coverage && typeof coverage === "object" ? coverage as Record<string, unknown> : undefined;
  if (typeof facts?.candidate_limit_reached !== "boolean"
    || (Object.hasOwn(facts, "latest_complete") && typeof facts.latest_complete !== "boolean")) {
    return { ...previous, failed: true };
  }
  return {
    cut: { rows: rows.slice(0, 3), complete: !more && facts?.candidate_limit_reached === false
      && (facts.latest_complete === undefined || facts.latest_complete === true) },
    failed: false,
  };
}
