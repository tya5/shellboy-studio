import type { Lang, Translate } from "./i18n";
import { threadStatusLabel } from "./status";
import { displayThreadTitle, type ThreadPresentation } from "./threads";

/** Project only the facts the list already holds. A missing row is not a deletion. */
export function projectConversationTab(id: string, row: ThreadPresentation | undefined, deleted: boolean, t: Translate, lang: Lang) {
  const status = deleted ? undefined : row?.attention;
  const mark = status === "running" || status === "error" || status === "awaiting" ? status : undefined;
  const archivedAt = row?.summary.archived_at;
  const word = status === "awaiting" ? t("status.awaiting") : status ? threadStatusLabel(t, lang, status, row?.summary.activity) : undefined;
  const name = displayThreadTitle(t, row?.summary) || id;
  const description = deleted ? undefined : [word, archivedAt !== undefined ? t("convo.tabArchived") : undefined].filter(Boolean).join(", ");
  return { id, name: deleted ? t("convo.deletedTabName", { name }) : name, mark, description, archivedAt, deleted };
}
