import type { OpError } from "../../data/src";
import type { MessageKey, Translate } from "./i18n";

/**
 * Operation rows of the refusal words (Studio 666 table): an action's own words for a Core code or a Studio kind,
 * where the shared words don't say what to do. Only the Delete rows are built (Studio 653); any other refusal
 * keeps its own message.
 */
const OPERATION_ROWS = {
  "thread.delete": { preview_stale: "refusal.threadDelete.previewStale", unconfirmed: "refusal.threadDelete.unconfirmed" },
} as const satisfies Record<string, Partial<Record<string, MessageKey>>>;

export type RefusalOperation = keyof typeof OPERATION_ROWS;

/** `thread.delete` covers `thread.delete` and `thread.delete_set`. */
export function refusalWords(t: Translate, operation: RefusalOperation, error: OpError): string {
  const rows: Partial<Record<string, MessageKey>> = OPERATION_ROWS[operation];
  const key = rows[error.kind === "owner" ? error.code : error.kind];
  return key ? t(key) : error.message;
}
