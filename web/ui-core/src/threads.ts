import type { Translate } from "./i18n";
// Facts of one saved Thread row. No visual assumptions (row counts, colours).
import { computed, type ReadonlySignal } from "@preact/signals-core";
import type { ShellboyData, ThreadSummary } from "../../data/src";
import { type ActivityStatus } from "../../data/src";
import type { CountEvidence } from "./accepted-page";
import { threadCategory, type StatusKey } from "./status";

export function displayThreadTitle(t: Translate, row: Pick<ThreadSummary, "title" | "title_fallback"> | undefined): string | undefined {
  switch (row?.title_fallback) {
    case "not_sent": return t("threads.unsent");
    case "untitled": return t("threads.untitled");
    case "limited": return t("threads.titleLimited");
    default: return row?.title;
  }
}

/**
 * Per-Thread attention from the Thread's own summary (Studio issue 558, fact #1 and #3). The awaiting
 * count is the owner's `awaiting_named_count` with its own exactness flag; an absent count is unknown,
 * never a count of the loaded human page.
 */
export interface ThreadAttention {
  /** The activity status, from `data/activity.ts`. */
  status: ActivityStatus | undefined;
  category: ReturnType<typeof threadCategory>;
  /** `awaiting` when the owner counts open questions, else the activity status. */
  attention: StatusKey | undefined;
  awaiting: CountEvidence;
}

export function threadAttention(summary: ThreadSummary): ThreadAttention {
  const category = threadCategory(summary.activity);
  const status = category?.mark;
  const count = summary.awaiting_named_count;
  const awaiting = count === undefined ? undefined : { count, exact: summary.awaiting_named_count_exact === true };
  return { status, category, attention: awaiting && awaiting.count > 0 ? "awaiting" : status, awaiting };
}

/**
 * The waiting questions of several owners' cuts together, only while every cut proves its number: a complete page whose
 * every row has an exact count (Studio issue 654). An unknown cut gives no number, never a lower bound.
 */
export function provenAwaitingTotal(cuts: readonly ({ readonly items: readonly ThreadSummary[]; readonly complete: boolean } | undefined)[]): { count: number; exact: true } | undefined {
  let count = 0;
  for (const cut of cuts) {
    if (!cut?.complete) return undefined;
    for (const row of cut.items) {
      const awaiting = threadAttention(row).awaiting;
      if (!awaiting?.exact) return undefined;
      count += awaiting.count;
    }
  }
  return { count, exact: true };
}

export interface ThreadPresentation extends ThreadAttention {
  summary: ThreadSummary;
}

export function projectThread(summary: ThreadSummary): ThreadPresentation {
  return { summary, ...threadAttention(summary) };
}

/** The presentations of the Threads a reader names, by ID (Studio issue 612). */
export type ShownRows = ReadonlyMap<string, ThreadPresentation>;

/**
 * The rows of the named Threads, read from the one row store. A row counts as the same while its summary is the
 * same object, so a change of any field reaches the reader. The map is published again only when a named row
 * changes, arrives or leaves the store; another Thread's commit costs O(named) and notifies no reader.
 */
export function rowsOf(data: Pick<ShellboyData, "threadRows">, ids: () => Iterable<string>): ReadonlySignal<ShownRows> {
  let shown: ShownRows = new Map();
  return computed(() => {
    const next = new Map<string, ThreadPresentation>();
    let same = true;
    for (const id of ids()) {
      const summary = data.threadRows.value.get(id);
      if (!summary || next.has(id)) continue;
      const prior = shown.get(id);
      const row = prior?.summary === summary ? prior : projectThread(summary);
      next.set(id, row);
      same &&= row === prior;
    }
    return same && next.size === shown.size ? shown : shown = next;
  });
}
