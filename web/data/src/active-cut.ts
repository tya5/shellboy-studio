import type { ThreadSummary } from "./protocol";

export const ACTIVE_LIMIT = 200;
export type ActiveRow = ThreadSummary & { active: boolean };
export type ProvedActiveRow = { row: ActiveRow; seq: number };
export type ActiveFact = { id: string; seq: number; active?: boolean; unchanged?: boolean; row?: ActiveRow };
export type ActivePage = { from: string; to: string; facts: readonly ActiveFact[] };
export type ActiveBaseline = { coverage: "incomplete" } | { coverage: "complete"; items: ActiveRow[]; change_cursor: string };

// Interpret only the pinned Core cursor version; the browser never mints a cursor.
export function activePosition(token: string, instance: string): number | undefined {
  if (token.length > 1024 || !/^[\w-]+$/.test(token)) return;
  try {
    const cursor = JSON.parse(atob(token.replace(/-/g, "+").replace(/_/g, "/")));
    if (cursor?.v === 1 && cursor.instance_id === instance && Number.isSafeInteger(cursor.seq) && cursor.seq >= 0) return cursor.seq;
  } catch { /* An unqualified fence cannot cover a page. */ }
}

export function applyActivePage(ids: ReadonlySet<string>, at: number, page: ActivePage, instance: string) {
  const from = activePosition(page.from, instance);
  const to = activePosition(page.to, instance);
  if (from === undefined || to === undefined || from >= to || from > at) return;
  if (to <= at) return { at, ids, rows: [] as ProvedActiveRow[] };
  const next = new Set(ids);
  const rows: ProvedActiveRow[] = [];
  for (const fact of page.facts) {
    if (fact.seq <= from || fact.seq > to) return;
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
