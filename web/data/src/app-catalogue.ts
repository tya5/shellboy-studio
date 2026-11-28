/** An app is an artifact, so `name` is its artifact ID and `thread` its owner Thread. */
export interface AppInfo {
  name: string;
  title: string;
  thread: string | undefined;
  instances: readonly string[];
  threadTitle: string | undefined;
}

export interface AppPage {
  readonly apps: readonly AppInfo[];
  readonly next?: string;
}

/** A single portable path component; keep this aligned with bridge validation. */
export const validAppInstance = (name: string): boolean => /^[a-zA-Z0-9_-]{1,40}$/.test(name);

const str = (v: unknown): string | undefined => typeof v === "string" && v !== "" ? v : undefined;

const readInstances = (items: unknown): readonly string[] => Array.isArray(items) ? items.filter((item): item is string => typeof item === "string" && validAppInstance(item)) : [];

const readApp = (v: unknown): AppInfo | undefined => {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const name = str(o.name);
  if (!name) return undefined;
  return { name, title: str(o.title) ?? name, thread: str(o.thread), instances: readInstances(o.instances), threadTitle: str(o.thread_title) };
};

export function decodeAppPage(value: unknown) {
  if (typeof value !== "object" || value === null) return { ok: false, reason: "Invalid Apps page" } as const;
  const { apps, next_cursor } = value as Record<string, unknown>;
  if (!Array.isArray(apps) || (next_cursor != null && str(next_cursor) === undefined)) {
    return { ok: false, reason: "Invalid Apps page or continuation" } as const;
  }
  return { ok: true, value: { apps: apps.flatMap(app => readApp(app) ?? []), next: str(next_cursor) } as AppPage } as const;
}
