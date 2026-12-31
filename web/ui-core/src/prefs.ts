// Per-browser preferences. The store is injected, so this module has no browser dependency.
import { signal, type ReadonlySignal, type Signal } from "@preact/signals-core";
import { decodeReleaseTag } from "../../data/src/protocol";
import { DEFAULT_WEIGHTS, type Weights } from "./analytics";
import { readUnreadRecords, type UnreadRecord } from "./sidebar-unread";
import type { Lang } from "./i18n";
import type { ViewName } from "./route";

export const DEFAULT_CLOSED_SIDEBAR_BANDS: readonly string[] = ["archive"];

export interface Prefs {
  design: string;
  /** Token file within the design. */
  theme: string;
  /** Custom theme filename stem; theme remains the built-in fallback. */
  customTheme?: string;
  layoutFile?: string;
  lang: Lang;
  /** Allow the browser to load HTTPS images embedded in messages. Defaults on. */
  externalImages?: boolean;
  navCollapsed?: boolean;
  panelCollapsed?: boolean;
  sectionNavCollapsed?: Partial<Record<ViewName, boolean>>;
  sidebarWidth?: number;
  rightPanelWidth?: number;
  sidebarClosedBands?: string[];
  sidebarOpenParents?: string[];
  sidebarUnread?: UnreadRecord[];
  dismissedRelease?: string;
  retainedDataBudgetBytes?: number;
  /** Opt in to the rolling Analytics previous-period read. */
  analyticsCompare?: boolean;
  /** Effective-token weights. The reader's own; they are not prices. */
  weights: Weights;
}

/** Who sees a stored change (Studio issue 611). A shared fact reaches every open page at once; the page's own look
 * and layout change only by an act in that page. A new field does not compile without its answer here. */
export const PREF_SCOPE: { readonly [K in keyof Prefs]-?: "shared" | "page" } = {
  design: "page", theme: "page", customTheme: "page", layoutFile: "page", lang: "page", externalImages: "shared",
  navCollapsed: "page", panelCollapsed: "page", sectionNavCollapsed: "page", sidebarWidth: "page", rightPanelWidth: "page",
  sidebarClosedBands: "page", sidebarOpenParents: "page", sidebarUnread: "shared", dismissedRelease: "shared",
  retainedDataBudgetBytes: "shared", analyticsCompare: "shared", weights: "shared",
};

/** The store has no value: null. A store that cannot be read throws. */
export interface PrefStore {
  read(): string | null;
  write(value: string): void;
}

/** A person's change as an operation (set, toggle, mark): it is applied to this page's value and, separately, to the
 * stored value, so it is right on both. */
export type PrefChange = (prefs: Prefs) => Partial<Prefs>;

/** The page's unread marks as the model reads and changes them. */
export interface UnreadPreferences {
  /** This page's marks, including the ones the person changed in another page. */
  marks(): UnreadRecord[];
  /** The change is an operation on the marks: it applies to this page's marks and to the stored marks. */
  update(change: (marks: UnreadRecord[]) => UnreadRecord[]): void;
  visible(): boolean;
}

export interface DesignChoice {
  name: string;
  themes: readonly { name: string }[];
}

/** Falls back field by field: a removed design or a damaged value never blocks startup. */
export const SIDEBAR_WIDTH_MIN = 220;
export const SIDEBAR_WIDTH_DEFAULT = 260;

export function readSidebarWidth(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(SIDEBAR_WIDTH_MIN, v) : SIDEBAR_WIDTH_DEFAULT;
}

export const RIGHT_PANEL_WIDTH_MIN = 280;
export const RIGHT_PANEL_WIDTH_DEFAULT = 340;

export function readRightPanelWidth(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(RIGHT_PANEL_WIDTH_MIN, v) : RIGHT_PANEL_WIDTH_DEFAULT;
}

const validWeight = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export function readWeights(v: unknown): Weights {
  const o = typeof v === "object" && v !== null ? (v as Partial<Weights>) : {};
  return { cached: validWeight(o.cached) ? o.cached : DEFAULT_WEIGHTS.cached, output: validWeight(o.output) ? o.output : DEFAULT_WEIGHTS.output };
}

export const RETAINED_MIB = 1024 * 1024;

export function parseRetainedBudgetMiB(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return;
  const bytes = Number(value) * RETAINED_MIB;
  if (validRetainedBytes(bytes)) return bytes;
}

function validRetainedBytes(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= RETAINED_MIB && value % RETAINED_MIB === 0;
}

function readSectionNavCollapsed(value: unknown): Prefs["sectionNavCollapsed"] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([, collapsed]) => typeof collapsed === "boolean"));
}

export function isCustomThemeId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,31}$/.test(value);
}

export function loadPrefs(store: PrefStore, designs: readonly DesignChoice[]): Prefs {
  const saved = parsePrefs(store.read(), designs);
  return { ...saved, lang: saved.lang ?? "en" };
}

type StoredPrefs = Omit<Prefs, "lang"> & { lang?: Lang };

function readSaved(raw: string | null): Partial<Prefs> {
  let saved: Partial<Prefs> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    if (typeof parsed === "object" && parsed !== null) saved = parsed as Partial<Prefs>;
  } catch {
    // Unreadable preference: use the defaults.
  }
  return saved;
}

const validLanguage = (lang: unknown): Lang | undefined => lang === "en" || lang === "ja" ? lang : undefined;
export const savedLanguage = (raw: string | null): Lang | undefined => validLanguage(readSaved(raw).lang);

function parsePrefs(raw: string | null, designs: readonly DesignChoice[]): StoredPrefs {
  const saved = readSaved(raw);
  const design = designs.find((d) => d.name === saved.design) ?? designs[0];
  if (!design) throw new Error("no design registered");
  const theme = design.themes.find((t) => t.name === saved.theme) ?? design.themes[0];
  if (!theme) throw new Error(`design ${design.name} has no theme`);
  const sidebarKeys = (value: unknown, defaults: readonly string[] = []) => Array.isArray(value) ? [...new Set(value.filter((key): key is string => typeof key === "string" && key.length <= 4096))].slice(0, 1000) : [...defaults];
  const dismissedRelease = decodeReleaseTag(saved.dismissedRelease);
  return { design: design.name, theme: theme.name, ...(isCustomThemeId(saved.layoutFile) ? { layoutFile: saved.layoutFile } : {}), ...(isCustomThemeId(saved.customTheme) ? { customTheme: saved.customTheme } : {}), lang: validLanguage(saved.lang), externalImages: saved.externalImages !== false, navCollapsed: saved.navCollapsed === true, panelCollapsed: saved.panelCollapsed === true, sectionNavCollapsed: readSectionNavCollapsed(saved.sectionNavCollapsed), ...(typeof saved.sidebarWidth === "number" && Number.isFinite(saved.sidebarWidth) ? { sidebarWidth: readSidebarWidth(saved.sidebarWidth) } : {}), ...(typeof saved.rightPanelWidth === "number" && Number.isFinite(saved.rightPanelWidth) ? { rightPanelWidth: readRightPanelWidth(saved.rightPanelWidth) } : {}), sidebarClosedBands: sidebarKeys(saved.sidebarClosedBands, DEFAULT_CLOSED_SIDEBAR_BANDS), sidebarOpenParents: sidebarKeys(saved.sidebarOpenParents), sidebarUnread: readUnreadRecords(saved.sidebarUnread), ...(dismissedRelease === undefined ? {} : { dismissedRelease }), analyticsCompare: saved.analyticsCompare === true, ...(validRetainedBytes(saved.retainedDataBudgetBytes) ? { retainedDataBudgetBytes: saved.retainedDataBudgetBytes } : {}), weights: readWeights(saved.weights) };
}

const SHARED = (Object.keys(PREF_SCOPE) as (keyof Prefs)[]).filter(key => PREF_SCOPE[key] === "shared");

/** The one owner of the preferences and their one write (Studio issue 611). This page's value comes from the store
 * only at load and, for the shared fields, when another page wrote; never from a write of this page. */
export class Preferences {
  private readonly page: Signal<Prefs>;
  readonly value: ReadonlySignal<Prefs>;

  constructor(private readonly store: PrefStore, private readonly designs: readonly DesignChoice[], private readonly browserLang: Lang = "en") {
    const saved = this.stored() ?? parsePrefs(null, designs);
    this.page = signal({ ...saved, lang: saved.lang ?? browserLang });
    this.value = this.page;
  }

  update(change: PrefChange): void {
    const shown = change(this.page.peek());
    if (Object.keys(shown).length) this.page.value = { ...this.page.peek(), ...shown };
    // A store that cannot be read is never replaced by a default; a failed write keeps the old value. The choice
    // then lasts for this page, and the person's next change tries again for that change only.
    const stored = this.stored();
    if (!stored) return;
    const written = change({ ...stored, lang: stored.lang ?? this.browserLang });
    if (!Object.keys(written).length) return;
    try {
      this.store.write(JSON.stringify({ ...stored, ...written }));
    } catch {
      // Storage can be blocked or full.
    }
  }

  unreadMarks(visible: () => boolean): UnreadPreferences {
    return {
      marks: () => this.page.value.sidebarUnread ?? [],
      update: change => this.update(prefs => {
        const marks = prefs.sidebarUnread ?? [];
        const next = change(marks);
        return next === marks ? {} : { sidebarUnread: next };
      }),
      visible,
    };
  }

  /** Another page wrote the store: its shared facts apply here; this page's own look stays. */
  received(): void {
    const stored = this.stored();
    if (!stored) return;
    const page = this.page.peek();
    const arrived = SHARED.filter(key => JSON.stringify(page[key]) !== JSON.stringify(stored[key]));
    if (arrived.length) this.page.value = { ...page, ...Object.fromEntries(arrived.map(key => [key, stored[key]])) };
  }

  private stored(): StoredPrefs | undefined {
    let raw: string | null;
    try {
      raw = this.store.read();
    } catch {
      return undefined;
    }
    return parsePrefs(raw, this.designs);
  }
}
