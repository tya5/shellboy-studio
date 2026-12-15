import type { HistoryViewportRange } from "../../../ui-core/src/history-branch-marks";

/** Saved slot starts in path order. Placed replies can appear in a different display order. */
export function historyBoundaries(slots: readonly { key: string; ordinal: number | undefined; paintsMark: boolean }[]) {
  const starts = new Map<number, string | undefined>();
  for (const { key, ordinal, paintsMark } of slots) {
    if (ordinal === undefined) continue;
    if (!starts.has(ordinal) || (paintsMark && starts.get(ordinal) === undefined)) starts.set(ordinal, paintsMark ? key : undefined);
  }
  return [...starts].sort(([a], [b]) => a - b);
}

export function historyViewportRange(revision: number | undefined, accepted: { first: number; last: number },
  starts: readonly (readonly [number, string | undefined])[], measuredOrdinals: readonly (number | undefined)[]): HistoryViewportRange | undefined {
  if (revision === undefined) return undefined;
  let first = Infinity, lastStart = -Infinity;
  for (const ordinal of measuredOrdinals) {
    if (ordinal === undefined || ordinal < accepted.first || ordinal > accepted.last) continue;
    first = Math.min(first, ordinal);
    lastStart = Math.max(lastStart, ordinal);
  }
  if (first === Infinity) return undefined;
  const next = starts.find(([ordinal]) => ordinal > lastStart)?.[0];
  const last = next === undefined ? accepted.last : Math.min(accepted.last, next - 1);
  const owners: { ordinal: number; rowKey: string }[] = [];
  let preceding: (typeof owners)[number] | undefined;
  for (const [ordinal, rowKey] of starts) {
    if (ordinal > last) break;
    if (ordinal < accepted.first || rowKey === undefined) continue;
    if (ordinal < first) preceding = { ordinal, rowKey };
    else owners.push({ ordinal, rowKey });
  }
  if (preceding) owners.unshift(preceding);
  return { revision, first, last, owners };
}
