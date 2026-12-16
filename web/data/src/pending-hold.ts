import { decodeMessageHeldBy, isObject, type MessageHeldBy } from "./protocol";

export type PendingHoldCut = { sequence: number; complete: boolean; items: ReadonlyMap<string, MessageHeldBy | null> };

export function decodePendingHold(sequence: unknown, items: unknown, complete: boolean): PendingHoldCut | undefined {
  if (typeof sequence !== "number" || !Number.isSafeInteger(sequence) || sequence < 0 || !Array.isArray(items) || items.length > 128) return;
  const holds = new Map<string, MessageHeldBy | null>();
  for (const row of items) {
    if (!isObject(row) || typeof row.message_id !== "string" || !row.message_id || holds.has(row.message_id)) return;
    const raw = row.held_by;
    const hold = raw == null ? null : decodeMessageHeldBy(raw);
    if (hold === undefined) return;
    holds.set(row.message_id, hold);
  }
  return { sequence, complete, items: holds };
}

export function pendingHoldEnvelope(value: unknown, threadId: string) {
  if (!isObject(value) || value.thread_id !== threadId) return;
  const update = value.update;
  return { cut: isObject(update) && update.coverage === "complete"
    ? decodePendingHold(update.read_sequence, update.items, true) : undefined };
}
