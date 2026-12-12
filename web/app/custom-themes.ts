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

export function customThemes(root: HTMLElement, prefs: ReadonlySignal<Prefs>, setPrefs: (change: Partial<Prefs>) => void): CustomThemes & { connect(): () => void } {
  const files = signal<ThemeFile[]>([]);
  const unavailable = signal(false);
  type Attempt = { row: Ready; stage: "preview" | "checking" | "failed" } | { row: Ready; stage: "receipt"; sequence: number; confirmed: boolean };
  const attempt = signal<Attempt>();
  const previewId = computed(() => attempt.value?.row.id);
  const verificationFailed = computed(() => attempt.value?.stage === "failed");
  const verifying = computed(() => attempt.value?.stage === "checking" || attempt.value?.stage === "receipt");
  const applied = signal<Ready>();
  const startup = prefs.peek().customTheme;
  let restore = startup !== undefined;
  let sequence = 0;
  let minimumSequence = 0;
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

  function cancel() { attempt.value = undefined; }

  function settle() {
    const answer = attempt.peek();
    if (answer?.stage !== "receipt" || sequence < answer.sequence) return;
    if (answer.confirmed && files.peek().some(row => sameRevision(answer.row, row))) {
      applied.value = answer.row;
      setPrefs({ customTheme: answer.row.id });
    }
    cancel();
  }

  function publish(value: unknown) {
    if (!record(value) || typeof value.sequence !== "number" || !Number.isSafeInteger(value.sequence)) throw new Error("invalid publication");
    if (value.sequence <= sequence || value.sequence < minimumSequence) return;
    sequence = value.sequence;
    if (value.files === null) { failed(); return; }
    const rows = catalog(value.files);
    files.value = rows;
    unavailable.value = false;
    if (restore) {
      restore = false;
      const row = rows.find(row => row.id === startup);
      if (row?.status === "ready" && prefs.peek().customTheme === startup) applied.value = row;
    }
    const candidate = attempt.peek()?.row;
    if (candidate && !rows.some(row => sameRevision(candidate, row))) cancel();
    settle();
  }

  function failed() {
    unavailable.value = true;
    cancel();
  }

  return {
    files, unavailable, previewId, cancel, verifying, verificationFailed,
    connect() {
      sequence = minimumSequence = 0;
      const source = new EventSource("/themes/changes");
      source.onmessage = event => {
        try { publish(JSON.parse(event.data)); }
        catch { failed(); }
      };
      source.onerror = () => { sequence = minimumSequence = 0; failed(); };
      return () => { source.close(); failed(); };
    },
    preview(id) {
      const row = files.peek().find(file => file.id === id);
      if (row?.status !== "ready" || unavailable.peek() || sequence < minimumSequence) return;
      restore = false;
      attempt.value = { row, stage: "preview" };
    },
    async select() {
      const action = attempt.peek();
      if (!action || (action.stage !== "preview" && action.stage !== "failed") || unavailable.peek()) return;
      const candidate = action.row;
      const checking = { row: candidate, stage: "checking" } as const;
      attempt.value = checking;
      try {
        const response = await fetch("/themes/verify", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: candidate.id, revision: candidate.revision }),
        });
        if (!response.ok) throw new Error("cannot verify theme");
        const answer: unknown = await response.json();
        if (attempt.peek() !== checking) return;
        if (!record(answer) || typeof answer.sequence !== "number" || !Number.isSafeInteger(answer.sequence) || typeof answer.confirmed !== "boolean") throw new Error("invalid receipt");
        minimumSequence = Math.max(minimumSequence, answer.sequence);
        attempt.value = { stage: "receipt", sequence: answer.sequence, confirmed: answer.confirmed, row: candidate };
        settle();
      } catch {
        if (attempt.peek() === checking) attempt.value = { row: candidate, stage: "failed" };
      }
    },
  };
}

function sameRevision(candidate: Ready, row: ThemeFile) {
  return row.status === "ready" && row.id === candidate.id && row.revision === candidate.revision;
}
