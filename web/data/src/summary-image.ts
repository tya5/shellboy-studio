import { decodeSummaryImage } from "./operations";
import type { ThreadSummary } from "./protocol";

export const SUMMARY_IMAGE_CAPABILITY = "events.thread_summary";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate message evidence without knowing any cut, view or lease. */
export function summaryImages(raw: unknown, hinted: readonly string[]) {
  if (!record(raw) || typeof raw.from !== "string" || !raw.from || typeof raw.to !== "string" || !raw.to
    || raw.from === raw.to || !Array.isArray(raw.changes) || raw.changes.length !== hinted.length || hinted.length > 64) return undefined;
  const expected = new Set(hinted);
  const rows = new Map<string, ThreadSummary>();
  for (const change of raw.changes as unknown[]) {
    if (!record(change) || typeof change.thread_id !== "string" || !expected.delete(change.thread_id)) return undefined;
    const row = decodeSummaryImage(change.summary);
    if (row?.thread_id === change.thread_id) rows.set(row.thread_id, row);
  }
  return { from: raw.from, to: raw.to, rows };
}

export function acceptSummaryImage(page: NonNullable<ReturnType<typeof summaryImages>>, id: string, baseline: string | undefined) {
  return baseline === page.from ? page.rows.get(id) : undefined;
}
