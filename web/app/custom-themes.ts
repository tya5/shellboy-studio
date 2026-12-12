import { computed, effect, signal, type ReadonlySignal } from "@preact/signals-core";
import { isCustomThemeId, type CustomThemes, type Prefs, type ThemeFile } from "../ui-core/src";

type Ready = Extract<ThemeFile, { status: "ready" }>;
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function catalog(value: unknown): ThemeFile[] {
  if (!record(value)) throw new Error("invalid theme catalog");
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

export function customThemes(root: HTMLElement, prefs: ReadonlySignal<Prefs>, setPrefs: (change: Partial<Prefs>) => void): CustomThemes & { restore(): Promise<void> } {
  const files = signal<ThemeFile[]>([]);
  const unavailable = signal(false);
  type Attempt = { row: Ready; stage: "preview" | "checking" | "failed" };
  const attempt = signal<Attempt>();
  const previewId = computed(() => attempt.value?.row.id);
  const verificationFailed = computed(() => attempt.value?.stage === "failed");
  const verifying = computed(() => attempt.value?.stage === "checking");
  const rejection = signal<string>();
  const applied = signal<Ready>();
  let restoreId = prefs.peek().customTheme;
  let scan: AbortController | undefined;
  let properties: string[] = [];

  effect(() => {
    const settings = prefs.value;
    const selected = applied.value;
    const theme = settings.design === "console" ? (attempt.value?.row ?? (selected?.id === settings.customTheme ? selected : undefined)) : undefined;
    for (const key of properties) root.style.removeProperty(`--${key}`);
    root.dataset.ds = theme ? "console" : settings.theme;
    properties = Object.keys(theme?.tokens ?? {});
    for (const [key, value] of Object.entries(theme?.tokens ?? {})) root.style.setProperty(`--${key}`, value);
  });

  function cancel() {
    attempt.value = undefined;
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
    const [row] = catalog({ [id]: record(answer) && answer.status === "confirmed" ? { ...answer, status: "ready" } : null });
    if (row?.status !== "ready" || (revision !== undefined && revision !== row.revision)) throw new Error("invalid receipt");
    return { row };
  }

  return {
    files, unavailable, previewId, cancel, verifying, verificationFailed, rejection,
    async refresh() {
      cancel();
      rejection.value = undefined;
      const request = new AbortController();
      scan = request;
      try {
        const response = await fetch("/themes", { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error("cannot read themes");
        const rows = catalog(await response.json());
        if (scan !== request) return;
        files.value = rows;
        unavailable.value = false;
      } catch {
        if (scan === request) unavailable.value = true;
      } finally {
        if (scan === request) scan = undefined;
      }
    },
    async restore() {
      const id = restoreId;
      if (!id) return;
      restoreId = undefined;
      try {
        const answer = await verify(id);
        if (prefs.peek().customTheme !== id || applied.peek()) return;
        if (answer.row) applied.value = answer.row;
        else rejection.value = answer.reason;
      } catch {
        if (prefs.peek().customTheme === id && !applied.peek()) rejection.value = "unavailable";
      }
    },
    preview(id) {
      const row = files.peek().find(file => file.id === id);
      if (row?.status !== "ready" || unavailable.peek() || scan) return;
      restoreId = undefined;
      rejection.value = undefined;
      attempt.value = { row, stage: "preview" };
    },
    async select() {
      const action = attempt.peek();
      if (!action || action.stage === "checking" || unavailable.peek()) return;
      const candidate = action.row;
      const checking = { row: candidate, stage: "checking" } as const;
      attempt.value = checking;
      try {
        const answer = await verify(candidate.id, candidate.revision);
        if (attempt.peek() !== checking) return;
        if (answer.row) {
          applied.value = answer.row;
          setPrefs({ customTheme: answer.row.id });
        } else {
          rejection.value = answer.reason;
          files.value = files.peek().map(row => row.id === candidate.id
            ? { id: row.id, status: "invalid", reason: answer.reason } : row);
        }
        cancel();
      } catch {
        if (attempt.peek() === checking) attempt.value = { row: candidate, stage: "failed" };
      }
    },
  };
}
