import { batch, computed, effect, signal, type ReadonlySignal } from "@preact/signals-core";
import { catalogueFiles, isCustomThemeId, type CustomThemes, type PrefChange, type Prefs, type ThemeCatalogue, type ThemeFile } from "../ui-core/src";

type ThemeBase = "console" | "light" | "terminal";
type Applied = { id: string; base: ThemeBase; tokens: Readonly<Record<string, string>> };
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function catalog(value: unknown): ThemeFile[] {
  if (!record(value)) throw new Error("invalid theme catalog");
  return Object.entries(value).map(([id, row]) => {
    if (!isCustomThemeId(id) || !record(row)) throw new Error("invalid theme entry");
    if (row.status === "invalid" && typeof row.reason === "string") return { id, status: "invalid", reason: row.reason };
    if (row.status !== "ready" || !validRevision(row.revision)) throw new Error("invalid theme revision");
    return { id, status: "ready", revision: row.revision };
  });
}

function validRevision(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function compiledTokens(value: unknown): Record<string, string> {
  if (!record(value)) throw new Error("invalid theme tokens");
  const tokens: Record<string, string> = Object.create(null);
  for (const [key, token] of Object.entries(value)) {
    if (!/^[a-z][a-z0-9-]*$/.test(key) || typeof token !== "string") throw new Error("invalid theme token");
    tokens[key] = token;
  }
  return tokens;
}

export function customThemes(root: HTMLElement, prefs: ReadonlySignal<Prefs>, updatePrefs: (change: PrefChange) => void): CustomThemes & { restore(): Promise<void> } {
  const catalogue = signal<ThemeCatalogue>({ status: "loading" });
  const attempt = signal<{ pending: boolean; rejection?: { id: string; reason: string } }>({ pending: false });
  const verifying = computed(() => attempt.value.pending);
  const rejection = computed(() => attempt.value.rejection);
  const applied = signal<Applied>();
  const active = computed(() => {
    const settings = prefs.value;
    const selected = applied.value;
    return settings.design === "console" && selected?.id === settings.customTheme ? selected : undefined;
  });
  const frameTheme = computed(() => {
    const theme = active.value;
    return theme ? { theme: theme.base, tokens: theme.tokens } : { theme: prefs.value.theme };
  });
  const appliedId = computed(() => active.value?.id);
  let restoreId = prefs.peek().customTheme;
  let scan: AbortController | undefined;
  let properties: string[] = [];

  effect(() => {
    const { theme, tokens } = frameTheme.value;
    for (const key of properties) root.style.removeProperty(`--${key}`);
    root.dataset.ds = theme;
    properties = Object.keys(tokens ?? {});
    for (const [key, value] of Object.entries(tokens ?? {})) root.style.setProperty(`--${key}`, value);
  });

  function closeCatalogue() {
    scan?.abort();
    scan = undefined;
  }

  async function verify(id: string, revision?: string) {
    const response = await fetch("/themes/verify", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, revision }),
    });
    if (!response.ok) throw new Error("cannot verify theme");
    const answer: unknown = await response.json();
    if (record(answer) && answer.status === "rejected" && typeof answer.reason === "string") return { reason: answer.reason };
    if (!record(answer) || answer.status !== "confirmed" || !validRevision(answer.revision)
      || (revision !== undefined && revision !== answer.revision)) throw new Error("invalid receipt");
    const { base } = answer;
    if (base !== "console" && base !== "light" && base !== "terminal") throw new Error("invalid theme base");
    return { row: { id, base, tokens: compiledTokens(answer.tokens) } satisfies Applied };
  }

  async function apply(id: string, revision?: string) {
    const request = { pending: true, rejection: rejection.peek() };
    attempt.value = request;
    try {
      const answer = await verify(id, revision);
      if (attempt.peek() !== request) return;
      if (answer.row) {
        batch(() => {
          applied.value = answer.row;
          if (revision !== undefined) updatePrefs(() => ({ customTheme: id }));
          attempt.value = { pending: false };
        });
      } else {
        attempt.value = { pending: false, rejection: { id, reason: answer.reason } };
      }
    } catch {
      if (attempt.peek() === request) attempt.value = { pending: false, rejection: { id, reason: "verification" } };
    }
  }

  return {
    catalogue, frameTheme, appliedId, rejection, verifying, closeCatalogue,
    async refresh() {
      closeCatalogue();
      const request = new AbortController();
      scan = request;
      try {
        const response = await fetch("/themes", { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error("cannot read themes");
        const files = catalog(await response.json());
        if (scan === request) catalogue.value = { status: "complete", files };
      } catch {
        if (scan === request) catalogue.value = { status: "failed", files: catalogueFiles(catalogue.peek()) };
      } finally {
        if (scan === request) scan = undefined;
      }
    },
    async restore() {
      const id = restoreId;
      restoreId = undefined;
      if (id) await apply(id);
    },
    async select(id) {
      const list = catalogue.peek();
      const row = catalogueFiles(list).find(file => file.id === id);
      if (row?.status !== "ready" || verifying.peek()) return;
      restoreId = undefined;
      await apply(id, row.revision);
    },
    selectBuiltin(theme) {
      restoreId = undefined;
      batch(() => {
        attempt.value = { pending: false };
        applied.value = undefined;
        updatePrefs(() => ({ theme, customTheme: undefined }));
      });
    },
  };
}
