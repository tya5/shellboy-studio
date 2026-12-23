import { activePosition, type ActiveFact, type ActivePage } from "./active-cut";
import { decodeSummaryImage } from "./operations";
import type { ThreadSummary } from "./protocol";
import type { RowFence } from "./store-index";

export const SUMMARY_IMAGE_CAPABILITY = "events.thread_summary";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type SummaryEnvelope = { from: string; to: string; since: number; through: number;
  rows?: ReadonlyMap<string, { row: ThreadSummary; proof: RowFence }>; membership?: ActivePage };

/** Qualify the Core envelope once. Row images and membership can fail independently. */
export function summaryImages(raw: unknown, hinted: readonly string[], instance: string): SummaryEnvelope | undefined {
  if (!record(raw) || typeof raw.from !== "string" || typeof raw.to !== "string") return;
  const from = activePosition(raw.from, instance), to = activePosition(raw.to, instance);
  if (from === undefined || to === undefined || from >= to) return;
  const range = { from: raw.from, to: raw.to, since: from, through: to };
  // A lossy page carries only a frontier; keyed hints remain outside the envelope.
  if (raw.coverage_lost === true) return range;
  if (!Array.isArray(raw.changes) || raw.changes.length !== hinted.length || hinted.length > 64) return range;
  const expected = new Set(hinted);
  const rows = new Map<string, { row: ThreadSummary; proof: RowFence }>();
  const facts: ActiveFact[] = [];
  for (const change of raw.changes as unknown[]) {
    if (!record(change) || typeof change.thread_id !== "string" || !expected.delete(change.thread_id)
      || typeof change.seq !== "number" || !Number.isSafeInteger(change.seq) || change.seq <= from || change.seq > to) return range;
    const decoded = decodeSummaryImage(change.summary);
    const row = decoded?.thread_id === change.thread_id ? decoded : undefined;
    if (row) {
      // The flattened wire member is not part of the shared display row.
      const { active: _active, ...display } = row as ThreadSummary & { active?: unknown };
      rows.set(row.thread_id, { row: display, proof: { instance, seq: change.seq } });
    }
    const exact = row && record(change.summary) && typeof change.summary.active === "boolean" ? change.summary.active : undefined;
    const membership = typeof change.active === "boolean" ? change.active : undefined;
    const unchanged = change.active_unchanged === true;
    if ((change.summary !== undefined && exact === undefined) || (change.active !== undefined && membership === undefined)
      || (change.active_unchanged !== undefined && typeof change.active_unchanged !== "boolean")
      || (exact !== undefined && (membership !== undefined || unchanged)) || (unchanged && membership !== undefined)) continue;
    facts.push({ id: change.thread_id, seq: change.seq, active: exact ?? membership, unchanged,
      row: exact === true ? rows.get(change.thread_id)?.row : undefined });
  }
  return { ...range, rows, membership: facts.length === hinted.length ? { from, to, facts } : undefined };
}
