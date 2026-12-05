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

export type AppLaunchParam = { name: string; label: string; required: boolean } & (
  { kind: "text" | "folder" } | { kind: "choice"; choices: readonly { value: string; label: string }[] }
);

export interface AppLaunchSpec {
  name: string;
  title: string;
  params: readonly AppLaunchParam[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function decodeAppLaunchSpec(value: unknown) {
  const invalid = { ok: false, reason: "Invalid App launch declaration" } as const;
  const spec = record(value);
  if (!spec || typeof spec.name !== "string" || !spec.name || typeof spec.title !== "string" || !Array.isArray(spec.params) || spec.params.length > 16) return invalid;
  const params: AppLaunchParam[] = [];
  for (const entry of spec.params) {
    const param = record(entry);
    if (!param || typeof param.name !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(param.name) || !str(param.label) || typeof param.label !== "string"
      || typeof param.required !== "boolean" || params.some(previous => previous.name === param.name)) return invalid;
    const base = { name: param.name, label: param.label, required: param.required };
    if (param.kind === "text" || param.kind === "folder") {
      if (param.choices !== undefined) return invalid;
      params.push({ ...base, kind: param.kind });
    } else if (param.kind === "choice" && Array.isArray(param.choices) && param.choices.length > 0 && param.choices.length <= 32) {
      const choices: { value: string; label: string }[] = [];
      for (const entry of param.choices) {
        const choice = record(entry);
        if (!choice || typeof choice.value !== "string" || !choice.value || typeof choice.label !== "string" || !choice.label
          || choices.some(previous => previous.value === choice.value)) return invalid;
        choices.push({ value: choice.value, label: choice.label });
      }
      params.push({ ...base, kind: "choice", choices });
    } else return invalid;
  }
  return { ok: true, value: { name: spec.name, title: spec.title, params } as AppLaunchSpec } as const;
}
