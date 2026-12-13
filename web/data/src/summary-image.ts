import type { ActiveFact, ActiveRow } from "./active-cut";
import { decodeSummaryImage } from "./operations";
import type { ThreadSummary } from "./protocol";

export const SUMMARY_IMAGE_CAPABILITY = "events.thread_summary";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function summaryRange(raw: unknown) {
  if (!record(raw) || typeof raw.from !== "string" || !raw.from || typeof raw.to !== "string" || !raw.to || raw.from === raw.to) return;
  return { from: raw.from, to: raw.to };
}

/** Validate message evidence without knowing any cut, view or lease. */
export function summaryImages(raw: unknown, hinted: readonly string[]) {
  const range = summaryRange(raw);
  if (!range || !record(raw) || raw.coverage_lost === true || !Array.isArray(raw.changes) || raw.changes.length !== hinted.length || hinted.length > 64) return undefined;
  const expected = new Set(hinted);
  const rows = new Map<string, ThreadSummary>();
  const facts: ActiveFact[] = [];
  let activeValid = true;
  for (const change of raw.changes as unknown[]) {
    if (!record(change) || typeof change.thread_id !== "string" || !expected.delete(change.thread_id)) return undefined;
    const row = decodeSummaryImage(change.summary);
    if (row?.thread_id === change.thread_id) rows.set(row.thread_id, row);
    const exact = row?.thread_id === change.thread_id && record(change.summary) && typeof change.summary.active === "boolean"
      ? row as ActiveRow : undefined;
    const membership = typeof change.active === "boolean" ? change.active : undefined;
    const unchanged = change.active_unchanged === true;
    if (typeof change.seq !== "number" || !Number.isSafeInteger(change.seq) || change.seq < 0
      || (change.summary !== undefined && !exact) || (change.active !== undefined && membership === undefined)
      || (change.active_unchanged !== undefined && typeof change.active_unchanged !== "boolean")
      || (exact && (membership !== undefined || unchanged)) || (unchanged && membership !== undefined)) activeValid = false;
    else facts.push({ id: change.thread_id, seq: change.seq, active: exact?.active ?? membership, unchanged, row: exact });
  }
  return { ...range, rows, activePage: activeValid ? { ...range, facts } : undefined };
}

export function acceptSummaryImage(page: NonNullable<ReturnType<typeof summaryImages>>, id: string, baseline: string | undefined) {
  return baseline === page.from ? page.rows.get(id) : undefined;
}
