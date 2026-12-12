import { effect, signal, type ReadonlySignal } from "@preact/signals-core";
import { isCustomThemeId, type CustomThemes, type Prefs, type ThemeFile } from "../ui-core/src";

type Ready = Extract<ThemeFile, { status: "ready" }>;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function catalog(value: unknown): ThemeFile[] {
  if (!record(value) || Object.keys(value).length > 64) throw new Error("invalid theme catalog");
  return Object.entries(value).map(([id, row]) => {
    if (!isCustomThemeId(id) || !record(row)) throw new Error("invalid theme entry");
    if (row.status === "invalid" && typeof row.reason === "string") return { id, status: "invalid", reason: row.reason };
    if (row.status !== "ready" || typeof row.revision !== "string" || !/^[a-f0-9]{64}$/.test(row.revision) || !record(row.tokens)) throw new Error("invalid theme tokens");
    const tokens: Record<string, string> = Object.create(null);
    for (const [key, token] of Object.entries(row.tokens)) {
      if (!/^[a-z][a-z0-9-]*$/.test(key) || typeof token !== "string") throw new Error("invalid theme token");
      tokens[key] = token;
    }
    return { id, status: "ready", revision: row.revision, tokens };
  });
}

export function customThemes(root: HTMLElement, prefs: ReadonlySignal<Prefs>, setPrefs: (change: Partial<Prefs>) => void): CustomThemes & { restoreSaved(): Promise<void> } {
  const files = signal<ThemeFile[]>([]);
  const unavailable = signal(false);
  const preview = signal<Ready>();
  const previewId = signal<string>();
  const applied = signal<Ready>();
  const startup = prefs.peek().customTheme;
  let restore = startup !== undefined;
  let publication = 0;
  let properties: string[] = [];

  effect(() => {
    const settings = prefs.value;
    const selected = applied.value;
    const theme = settings.design === "console" ? (preview.value ?? (selected?.id === settings.customTheme ? selected : undefined)) : undefined;
    for (const key of properties) root.style.removeProperty(`--${key}`);
    root.dataset.ds = theme ? "console" : settings.theme;
    properties = Object.keys(theme?.tokens ?? {});
    for (const [key, value] of Object.entries(theme?.tokens ?? {})) root.style.setProperty(`--${key}`, value);
  });

  function cancel() {
    preview.value = undefined;
    previewId.value = undefined;
  }

  function publish(rows: ThemeFile[]) {
    publication += 1;
    files.value = rows;
    unavailable.value = false;
    if (restore) {
      restore = false;
      const row = rows.find(row => row.id === startup);
      if (row?.status === "ready" && prefs.peek().customTheme === startup) applied.value = row;
    }
    const candidate = preview.peek();
    if (candidate && !rows.some(row => sameRevision(candidate, row))) cancel();
  }

  function failed() {
    publication += 1;
    unavailable.value = true;
    cancel();
  }

  async function read() {
    const response = await fetch("/themes", { cache: "no-store" });
    if (!response.ok) throw new Error("cannot load themes");
    return catalog(await response.json());
  }

  async function restoreSaved() {
    if (!restore) return;
    const before = publication;
    try {
      const rows = await read();
      if (publication === before) publish(rows);
    } catch { /* Appearance reports the source status when it opens. */ }
  }

  return {
    files, unavailable, previewId, cancel, restoreSaved,
    watch() {
      const source = new EventSource("/themes/changes");
      source.onmessage = event => {
        try { publish(catalog(JSON.parse(event.data))); }
        catch { failed(); }
      };
      source.onerror = failed;
      return () => { source.close(); cancel(); };
    },
    preview(id) {
      const row = files.peek().find(file => file.id === id);
      if (row?.status !== "ready" || unavailable.peek()) return;
      restore = false;
      preview.value = row;
      previewId.value = row.id;
    },
    async select() {
      const candidate = preview.peek();
      if (!candidate || unavailable.peek()) return;
      const before = publication;
      try {
        const rows = await read();
        if (preview.peek() !== candidate) return;
        if (publication === before) publish(rows);
        const current = rows.find(row => sameRevision(candidate, row));
        if (preview.peek() !== candidate || !current) return;
        applied.value = candidate;
        setPrefs({ customTheme: candidate.id });
        cancel();
      } catch {
        if (publication === before && preview.peek() === candidate) failed();
      }
    },
  };
}

function sameRevision(candidate: Ready, row: ThemeFile) {
  return row.status === "ready" && row.id === candidate.id && row.revision === candidate.revision;
}
