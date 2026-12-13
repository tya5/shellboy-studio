import { HistoryWindowInput } from "./history-input";
import { parseServerFrame, type HistoryItem, type ServerFrame } from "./protocol";

export const HISTORY_IMAGE_CAPABILITY = "events.history_image";
type AttemptEnd = Extract<ServerFrame, { t: "attempt_end" }>;
export interface HistoryOffer {
  readonly baseRevision: number;
  readonly revision: number;
  readonly total: number;
  readonly predecessor?: string;
  readonly row: HistoryItem;
  readonly end?: AttemptEnd;
}
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const uint = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function decodeHistoryEnds(raw: unknown, hinted: readonly string[]): ReadonlyMap<string, AttemptEnd[]> {
  const ends = new Map<string, AttemptEnd[]>();
  if (!Array.isArray(raw) || raw.length > 256) return ends;
  for (const fact of raw) {
    if (!record(fact) || typeof fact.thread_id !== "string" || !hinted.includes(fact.thread_id)) continue;
    const decoded = parseServerFrame(JSON.stringify({ ...fact, t: "attempt_end" }));
    if (!decoded.ok || decoded.frame.t !== "attempt_end" || decoded.frame.outcome !== "adopted" || !decoded.frame.reply_id) continue;
    const list = ends.get(fact.thread_id) ?? [];
    if (list.length === 0) ends.set(fact.thread_id, list);
    list.push(decoded.frame);
  }
  return ends;
}

export function decodeHistoryOffers(raw: unknown, hinted: readonly string[], ends: ReadonlyMap<string, AttemptEnd[]>): ReadonlyMap<string, HistoryOffer> {
  const offers = new Map<string, HistoryOffer>();
  if (!Array.isArray(raw) || raw.length > 64) return offers;
  const seen = new Set<string>();
  for (const offer of raw) {
    if (!record(offer)) continue;
    const { thread_id: id, seq, history: image } = offer;
    if (typeof id !== "string" || !hinted.includes(id)) continue;
    if (seen.has(id)) { offers.delete(id); continue; }
    seen.add(id);
    if (!uint(seq) || !record(image)) continue;
    const { base_revision: baseRevision, revision, total, predecessor_node_id: predecessor, row } = image;
    if (!uint(baseRevision) || !uint(revision) || revision <= baseRevision || !uint(total) || total < 1
      || (predecessor !== undefined && (typeof predecessor !== "string" || !predecessor))
      || !record(row) || typeof row.node_id !== "string" || !row.node_id || !record(row.selection)
      || row.selection.ordinal !== total - 1) continue;
    const decoded = HistoryWindowInput.decode({ thread_id: id, revision, total, items: [row] });
    if (!decoded.ok) continue;
    const end = ends.get(id)?.find(end => end.seq <= seq && end.reply_id === row.node_id);
    offers.set(id, { baseRevision, revision, total, predecessor, row: decoded.value.items[0]!, end });
  }
  return offers;
}
