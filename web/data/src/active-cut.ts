import type { ThreadSummary } from "./protocol";

export const ACTIVE_LIMIT = 200;
export type ProvedActiveRow = { row: ThreadSummary; seq: number };
export type ActiveFact = { id: string; seq: number; active?: boolean; unchanged?: boolean; row?: ThreadSummary };
export type ActivePage = { from: number; to: number; facts: readonly ActiveFact[] };
export type ActiveBaseline = { coverage: "incomplete" } | { coverage: "complete"; at: number; rows: ProvedActiveRow[] };

// Interpret only the pinned Core cursor version; the browser never mints a cursor.
export function activePosition(token: string, instance: string): number | undefined {
  if (token.length > 1024 || !/^[\w-]+$/.test(token)) return;
  try {
    const cursor = JSON.parse(atob(token.replace(/-/g, "+").replace(/_/g, "/")));
    if (cursor?.v === 1 && cursor.instance_id === instance && Number.isSafeInteger(cursor.seq) && cursor.seq >= 0) return cursor.seq;
  } catch { /* An unqualified fence cannot cover a page. */ }
}

/**
 * One rule for a change chain that ends at `at` (Active membership, Studio issue 646; the summary chain,
 * Studio issue 593): a page that ends at or before it adds nothing, one that starts at or before it extends
 * it, and one that starts after it leaves a gap.
 */
export function chainStep(at: number | undefined, from: number, to: number): "start" | "stale" | "extends" | "gap" {
  if (at === undefined) return "start";
  if (to <= at) return "stale";
  return from <= at ? "extends" : "gap";
}

export function applyActivePage(ids: ReadonlySet<string>, at: number, page: ActivePage) {
  const { from, to } = page;
  const step = chainStep(at, from, to);
  if (step === "gap") return;
  if (step === "stale") return { at, ids, rows: [] as ProvedActiveRow[] };
  const next = new Set(ids);
  const rows: ProvedActiveRow[] = [];
  for (const fact of page.facts) {
    if (fact.seq <= at) continue;
    if (fact.unchanged) continue;
    if (fact.active === undefined) return;
    if (fact.active) {
      next.add(fact.id);
      if (fact.row) rows.push({ row: fact.row, seq: fact.seq });
    } else next.delete(fact.id);
  }
  if (next.size <= ACTIVE_LIMIT) return { at: to, ids: next, rows };
}
