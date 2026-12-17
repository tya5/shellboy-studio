/**
 * The one rule for deciding from a refreshed read (#202, #530): the last accepted page decides.
 * A hint, a read in flight or a superseded read is not a state, so `loading` and `stale` never
 * change the answer. A failed read is a state: it withholds the page. Callers keep their own
 * real refusals (no page, a missing item, a disconnected owner).
 */
export function lastAcceptedPage<T>(read: { readonly value?: T | undefined; readonly error?: unknown } | undefined): T | undefined {
  return read && read.error === undefined ? read.value : undefined;
}
