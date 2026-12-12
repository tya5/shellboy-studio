export type DisplayLease = { close(): void; cool(evicted: () => void): void; warm(): void };
export type Replacement = "all" | "first" | "none";

/** The composition chooses what was replaced; this helper only transfers leases. */
export function transfer(old: readonly DisplayLease[], incoming: readonly DisplayLease[], replace: Replacement) {
  const count = replace === "all" ? old.length : replace === "first" ? 1 : 0;
  return { leases: replace === "none" ? [...old, ...incoming] : [...incoming, ...old.slice(count)], released: old.slice(0, count) };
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
