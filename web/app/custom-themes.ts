import { effect, signal, type ReadonlySignal } from "@preact/signals-core";
import { isCustomThemeId, type CustomThemes, type Prefs, type ThemeFile } from "../ui-core/src";

type Ready = Extract<ThemeFile, { status: "ready" }>;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function catalog(value: unknown): ThemeFile[] {
  if (!record(value) || Object.keys(value).length > 64) throw new Error("invalid theme catalog");
  return Object.entries(value).map(([id, row]) => {
    if (!isCustomThemeId(id) || !record(row)) throw new Error("invalid theme entry");
    if (row.status === "invalid" && typeof row.reason === "string") return { id, status: "invalid", reason: row.reason };
    if (row.status !== "ready" || !record(row.tokens)) throw new Error("invalid theme tokens");
    const tokens: Record<string, string> = Object.create(null);
    for (const [key, token] of Object.entries(row.tokens)) {
      if (!/^[a-z][a-z0-9-]*$/.test(key) || typeof token !== "string") throw new Error("invalid theme token");
      tokens[key] = token;
    }
    return { id, status: "ready", tokens };
  });
}

export function customThemes(root: HTMLElement, prefs: ReadonlySignal<Prefs>, setPrefs: (change: Partial<Prefs>) => void): CustomThemes {
  const files = signal<ThemeFile[]>([]);
  const unavailable = signal(false);
  const preview = signal<Ready>();
  const previewId = signal<string>();
  const applied = signal<Ready>();
  const startup = prefs.peek().customTheme;
  let restore = startup !== undefined;
  let inFlight: Promise<void> | undefined;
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

  return {
    files, unavailable, previewId, cancel,
    refresh() {
      if (inFlight) return inFlight;
      inFlight = (async () => {
        try {
          const response = await fetch("/themes", { cache: "no-store" });
          if (response.status === 401) return;
          if (!response.ok) throw new Error("cannot load themes");
          const rows = catalog(await response.json());
          files.value = rows;
          unavailable.value = false;
          if (restore) {
            restore = false;
            const row = rows.find(row => row.id === startup);
            if (row?.status === "ready" && prefs.peek().customTheme === startup && !applied.peek()) applied.value = row;
          }
          const candidate = preview.peek();
          if (candidate) {
            const current = rows.find(row => row.id === candidate.id);
            if (current?.status !== "ready" || JSON.stringify(current.tokens) !== JSON.stringify(candidate.tokens)) cancel();
          }
        } catch {
          unavailable.value = true;
        }
      })().finally(() => { inFlight = undefined; });
      return inFlight;
    },
    preview(id) {
      const row = files.peek().find(file => file.id === id);
      if (row?.status !== "ready" || unavailable.peek()) return;
      restore = false;
      preview.value = row;
      previewId.value = row.id;
    },
    select() {
      const row = preview.peek();
      if (!row || unavailable.peek()) return;
      // A preview is a validated snapshot, not a filename lookup on Apply.
      applied.value = row;
      setPrefs({ customTheme: row.id });
      cancel();
    },
  };
}
