import type { OpError } from "./errors";

export type PageStep<C> = { kind: "admitted"; next?: C } | { kind: "pressure" } | { kind: "failed"; error: OpError } | { kind: "cancelled" };
export type PageRead<C> = { kind: "prefix"; length: number; next?: C; pressure: boolean } | Extract<PageStep<C>, { kind: "failed" | "cancelled" }>;

/** Cursors belong to the source; only an admitted page advances the walk. */
export function readPages<C>(first: C | undefined, limit: number, step: (cursor: C | undefined, index: number) => PageStep<C> | Promise<PageStep<C>>, invalidContinuation: OpError): PageRead<C> | Promise<PageRead<C>> {
  const seen = new Set<C>();
  const walk = (start: number, input: C | undefined): PageRead<C> | Promise<PageRead<C>> => {
    let cursor = input;
    for (let index = start; index < limit; index++) {
      if (cursor !== undefined) seen.add(cursor);
      const finish = (page: PageStep<C>): PageRead<C> | undefined => {
        if (page.kind === "pressure") return { kind: "prefix", length: index, next: cursor, pressure: true };
        if (page.kind !== "admitted") return page;
        cursor = page.next;
        if (cursor === undefined) return { kind: "prefix", length: index + 1, pressure: false };
        if (seen.has(cursor)) return { kind: "failed", error: invalidContinuation };
      };
      const work = step(cursor, index);
      if (!("kind" in work)) return work.then(page => finish(page) ?? walk(index + 1, cursor));
      const end = finish(work);
      if (end) return end;
    }
    return { kind: "prefix", length: limit, next: cursor, pressure: false };
  };
  return walk(0, first);
}
