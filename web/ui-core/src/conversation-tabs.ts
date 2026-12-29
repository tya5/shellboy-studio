import type { Lang, Translate } from "./i18n";
import { threadStatusLabel } from "./status";
import type { ThreadPresentation } from "./threads";
import type { Route } from "./route";

export type ConversationTabs = { readonly ids: readonly string[]; readonly selected: string };
export type TabAct = { kind: "place" | "reveal" | "close"; id: string };

/** An arrangement starts only on explicit placement. A lone surviving slot remains the current target. */
export function reduceConversationTabs(tabs: ConversationTabs | undefined, current: string | undefined, act: TabAct): ConversationTabs | undefined {
  if (!tabs) return act.kind === "place" && current && current !== act.id
    ? { ids: [current, act.id], selected: act.id } : undefined;
  const { ids, selected } = tabs;
  const at = ids.indexOf(act.id);
  if (act.kind === "close") {
    if (at < 0 || ids.length === 1) return tabs;
    return { ids: ids.filter(id => id !== act.id), selected: act.id === selected ? (ids[at+1] ?? ids[at-1])! : selected };
  }
  if (act.id === selected) return tabs;
  return { ids: at >= 0 ? ids : act.kind === "place" ? [...ids, act.id] : ids.map(id => id === selected ? act.id : id), selected: act.id };
}

/** External address replay selects or replaces; an unqualified Conversation keeps the current slot. */
export function revealConversationAddress(tabs: ConversationTabs | undefined, route: Route) {
  if (!tabs || route.view !== "conversation") return { tabs, route };
  if (!route.threadId) return { tabs, route: { ...route, threadId: tabs.selected } };
  return { tabs: reduceConversationTabs(tabs, undefined, { kind: "reveal", id: route.threadId }), route };
}

const recordKey = "shellboy.conversation-tabs";
const id = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && !/[\uD800-\uDFFF]/u.test(value);

export class ConversationTabRecord {
  constructor(private readonly storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">) {}

  read(directory: string): ConversationTabs | undefined {
    try {
      const raw = this.storage().getItem(recordKey);
      if (!raw) return;
      const value = JSON.parse(raw);
      if (value?.version !== 1 || value.directory !== directory || !Array.isArray(value.ids) || value.ids.length < 2 ||
          !value.ids.every(id) || new Set(value.ids).size !== value.ids.length || !value.ids.includes(value.selected)) return;
      return { ids: value.ids, selected: value.selected };
    } catch { /* The address stands on its own if this browser cannot read the record. */ }
  }

  write(directory: string, tabs: ConversationTabs | undefined): void {
    try {
      if (!tabs || tabs.ids.length < 2) this.storage().removeItem(recordKey);
      else this.storage().setItem(recordKey, JSON.stringify({ version: 1, directory, ids: tabs.ids, selected: tabs.selected }));
    } catch { /* Page state remains authoritative. */ }
  }
}

/** Project only the facts the list already holds. A missing row is not a deletion. */
export function projectConversationTab(id: string, row: ThreadPresentation | undefined, deleted: boolean, t: Translate, lang: Lang) {
  const status = deleted ? undefined : row?.attention;
  const mark = status === "running" || status === "error" || status === "awaiting" ? status : undefined;
  const archivedAt = row?.summary.archived_at;
  const word = status === "awaiting" ? t("status.awaiting") : status ? threadStatusLabel(t, lang, status, row?.summary.activity) : undefined;
  const name = row?.summary.title || id;
  const description = deleted ? undefined : [word, archivedAt !== undefined ? t("convo.tabArchived") : undefined].filter(Boolean).join(", ");
  return { id, name: deleted ? t("convo.deletedTabName", { name }) : name, mark, description, archivedAt, deleted };
}
