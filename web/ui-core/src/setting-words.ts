import { CONNECTION_FIELDS, CONNECTION_SECRETS } from "./config";
import type { MessageKey, Translate } from "./i18n";
import type { ConfigKey } from "./resources";

/**
 * The words the settings page uses for each config key it shows: its section's title and its row's label (Studio
 * issue 658). The settings rows read their label from here, and so does every other place that names a setting (the
 * Core page's restart-pending list), so the two cannot differ. A key changed through another key's row takes that row's
 * words: the connection is chosen in its model's row.
 */
export const SETTING_WORDS = {
  default_connection: { section: "set.models.defaults", label: "set.models.defaultModel" },
  default_model: { section: "set.models.defaults", label: "set.models.defaultModel" },
  "ui.language": { section: "set.models.defaults", label: "set.coreLanguage" },
  "embedding.connection": { section: "set.embed.file", label: "set.conn.model" },
  "embedding.model": { section: "set.embed.file", label: "set.conn.model" },
  "indexing.auto_history": { section: "set.section.index", label: "set.embed.auto" },
  "indexing.auto_kinds": { section: "set.section.index", label: "set.index.kinds" },
  "limits.data_warning_bytes": { section: "set.store.file", label: "set.store.warnBytes" },
  "limits.data_max_bytes": { section: "set.store.file", label: "set.store.maxBytes" },
  "limits.disk_free_min_bytes": { section: "set.store.file", label: "set.store.freeBytes" },
  "limits.attachment_file_bytes": { section: "set.store.file", label: "set.limit.attachment_file_bytes" },
  "limits.attachment_request_bytes": { section: "set.store.file", label: "set.limit.attachment_request_bytes" },
  "limits.shell_raw_bytes": { section: "set.store.file", label: "set.limit.shell_raw_bytes" },
  "limits.tool_excerpt_bytes": { section: "set.store.file", label: "set.limit.tool_excerpt_bytes" },
  "limits.shell_stdin_bytes": { section: "set.store.file", label: "set.limit.shell_stdin_bytes" },
  "limits.draft_bytes": { section: "set.store.file", label: "set.limit.draft_bytes" },
  "retention.tool_raw_days": { section: "set.store.file", label: "set.store.rawDays" },
  "retention.tool_raw_bytes": { section: "set.store.file", label: "set.store.rawBytes" },
  "retention.clipboard_days": { section: "set.store.file", label: "set.store.clipDays" },
  "retention.clipboard_bytes": { section: "set.store.file", label: "set.store.clipBytes" },
} as const satisfies Partial<Record<ConfigKey, { section: MessageKey; label: MessageKey }>>;

/** A config key the settings page shows outside a connection. */
export type ShownConfigKey = keyof typeof SETTING_WORDS;

type ConnectionKey = typeof CONNECTION_FIELDS[number]["key"] | typeof CONNECTION_SECRETS[number]["key"];
const CONNECTION_KEYS: ReadonlySet<string> = new Set([...CONNECTION_FIELDS, ...CONNECTION_SECRETS].map(field => field.key));

/** The label of a connection's row on the settings page. */
export const connectionWords = (key: ConnectionKey) => `config.conn.${key}` as const;

const shown = (field: string): field is ShownConfigKey => field in SETTING_WORDS;

/**
 * A written field (`fieldOf(path)`) named with the settings page's words: "section / row" for a key outside a
 * connection, "connection / row" for a connection's row. Undefined for a field the settings page does not show (only a
 * settings import writes those, and its preview names them by their key).
 */
export function settingWords(t: Translate, field: string): string | undefined {
  if (shown(field)) return `${t(SETTING_WORDS[field].section)} / ${t(SETTING_WORDS[field].label)}`;
  const connection = /^connections\.("(?:[^"\\]|\\.)*"|[A-Za-z0-9_-]+)\.([A-Za-z0-9_]+)$/.exec(field);
  if (!connection || !CONNECTION_KEYS.has(connection[2]!)) return undefined;
  const name = connection[1]!.startsWith('"') ? JSON.parse(connection[1]!) as string : connection[1]!;
  return `${name} / ${t(connectionWords(connection[2] as ConnectionKey))}`;
}
