import type { Cancel } from "./operations";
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

/** Hold the admitted prefix until the adapter can publish it under its current lease. */
export function pageStage<K>(cancel: Cancel) {
  const keys: K[] = [];
  const releases: ((published: boolean) => void)[] = [];
  let published = false;
  const release = () => { for (const dispose of releases.splice(0)) dispose(published); };
  const off = cancel.add(release);
  return {
    add(key: K, dispose: (published: boolean) => void) { keys.push(key); releases.push(dispose); },
    publish(commit: (prefix: K[]) => boolean | void) { return published = commit(keys) !== false; },
    discard: release,
    close() { off(); release(); },
  };
}

/** Only the hint generation captured by a committed owner read is consumed. */
export class PageQualification {
  private consumed = 0;
  constructor(private readonly source: () => number = () => this.issued) {}
  private issued = 0;
  invalidate(): void { this.issued++; }
  capture(): number { return this.source(); }
  pending(at = this.consumed): boolean { return at !== this.source(); }
  commit(at: number): void { this.consumed = at; }
}
