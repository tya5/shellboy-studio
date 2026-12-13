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

interface HistoryChange {
  readonly image?: HistoryOffer;
  readonly end?: AttemptEnd;
}

export function decodeHistoryOffers(raw: unknown, watched: readonly string[]): ReadonlyMap<string, HistoryChange> {
  const offers = new Map<string, HistoryChange>();
  if (!Array.isArray(raw) || raw.length > 64) return offers;
  const seen = new Set<string>();
  for (const offer of raw) {
    if (!record(offer) || !record(offer.change)) continue;
    const { thread_id: id, seq, history: image } = offer.change;
    if (typeof id !== "string" || !watched.includes(id)) continue;
    if (seen.has(id)) { offers.delete(id); continue; }
    seen.add(id);
    if (!uint(seq)) continue;
    let end: AttemptEnd | undefined;
    if (offer.end !== undefined) {
      if (!record(offer.end)) continue;
      const decodedEnd = parseServerFrame(JSON.stringify({ ...offer.end, t: "attempt_end" }));
      if (!decodedEnd.ok || decodedEnd.frame.t !== "attempt_end" || decodedEnd.frame.thread_id !== id
        || decodedEnd.frame.seq > seq) continue;
      end = decodedEnd.frame;
    }
    if (end) offers.set(id, { end });
    if (!record(image)) continue;
    const { base_revision: baseRevision, revision, total, predecessor_node_id: predecessor, row } = image;
    if (!uint(baseRevision) || !uint(revision) || revision <= baseRevision || !uint(total) || total < 1
      || (predecessor !== undefined && (typeof predecessor !== "string" || !predecessor))
      || !record(row) || typeof row.node_id !== "string" || !row.node_id || !record(row.selection)
      || row.selection.ordinal !== total - 1) continue;
    const decoded = HistoryWindowInput.decode({ thread_id: id, revision, total, items: [row] });
    if (!decoded.ok) continue;
    offers.set(id, { image: { baseRevision, revision, total, predecessor, row: decoded.value.items[0]!, end }, end });
  }
  return offers;
}
