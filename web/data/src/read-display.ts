export type DisplayLease = { close(): void; cool(evicted: () => void): void; warm(): void };
export type Replacement = "all" | "none";

/** The composition chooses what was replaced; this helper only transfers leases. */
export function transfer(old: readonly DisplayLease[], incoming: readonly DisplayLease[], replace: Replacement) {
  return replace === "none" ? { leases: [...old, ...incoming], released: [] }
    : { leases: [...incoming], released: old };
}

export function editLeases(previous: ReadonlyMap<string, DisplayLease>, edits: ReadonlyMap<string, DisplayLease | undefined>) {
  const leases = new Map(previous), released: DisplayLease[] = [];
  for (const [key, next] of edits) {
    const old = leases.get(key);
    if (old === next) continue;
    if (old) released.push(old);
    if (next) leases.set(key, next);
    else leases.delete(key);
  }
  return { leases, released };
}
