// Per-browser preferences. The store is injected, so this module has no browser dependency.
import { decodeReleaseTag } from "../../data/src/protocol";
import { DEFAULT_WEIGHTS, type Weights } from "./analytics";
import { readUnreadRecords, type UnreadRecord } from "./sidebar-unread";
import type { Lang } from "./i18n";
import type { ViewName } from "./route";

export const DEFAULT_CLOSED_SIDEBAR_BANDS: readonly string[] = ["archive"];

export interface Prefs {
  design: string;
  /** Versioned layout JSON text; null records a malformed stored type. */
  layout?: string | null;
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

export interface PrefStore {
  read(): string | null;
  write(value: string): void;
}

export interface DesignChoice {
  name: string;
  themes: readonly { name: string }[];
}

/** Falls back field by field: a removed design or a damaged value never blocks startup. */
export const SIDEBAR_WIDTH_MIN = 220;
export const SIDEBAR_WIDTH_MAX = 420;
export const SIDEBAR_WIDTH_DEFAULT = 260;

export function readSidebarWidth(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(SIDEBAR_WIDTH_MAX, Math.max(SIDEBAR_WIDTH_MIN, v)) : SIDEBAR_WIDTH_DEFAULT;
}

export const RIGHT_PANEL_WIDTH_MIN = 280;
export const RIGHT_PANEL_WIDTH_MAX = 480;
export const RIGHT_PANEL_WIDTH_DEFAULT = 340;

export function readRightPanelWidth(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(RIGHT_PANEL_WIDTH_MAX, Math.max(RIGHT_PANEL_WIDTH_MIN, v)) : RIGHT_PANEL_WIDTH_DEFAULT;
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
  let saved: Partial<Prefs> = {};
  try {
    const parsed: unknown = JSON.parse(store.read() ?? "{}");
    if (typeof parsed === "object" && parsed !== null) saved = parsed as Partial<Prefs>;
  } catch {
    // Unreadable preference: use the defaults.
  }
  const design = designs.find((d) => d.name === saved.design) ?? designs[0];
  if (!design) throw new Error("no design registered");
  const theme = design.themes.find((t) => t.name === saved.theme) ?? design.themes[0];
  if (!theme) throw new Error(`design ${design.name} has no theme`);
  const sidebarKeys = (value: unknown, defaults: readonly string[] = []) => Array.isArray(value) ? [...new Set(value.filter((key): key is string => typeof key === "string" && key.length <= 4096))].slice(0, 1000) : [...defaults];
  const dismissedRelease = decodeReleaseTag(saved.dismissedRelease);
  return { design: design.name, theme: theme.name, ...(Object.hasOwn(saved, "layout") ? { layout: typeof saved.layout === "string" ? saved.layout : null } : {}), ...(isCustomThemeId(saved.layoutFile) ? { layoutFile: saved.layoutFile } : {}), ...(isCustomThemeId(saved.customTheme) ? { customTheme: saved.customTheme } : {}), lang: saved.lang === "ja" ? "ja" : "en", externalImages: saved.externalImages !== false, navCollapsed: saved.navCollapsed === true, panelCollapsed: saved.panelCollapsed === true, sectionNavCollapsed: readSectionNavCollapsed(saved.sectionNavCollapsed), ...(typeof saved.sidebarWidth === "number" && Number.isFinite(saved.sidebarWidth) ? { sidebarWidth: readSidebarWidth(saved.sidebarWidth) } : {}), ...(typeof saved.rightPanelWidth === "number" && Number.isFinite(saved.rightPanelWidth) ? { rightPanelWidth: readRightPanelWidth(saved.rightPanelWidth) } : {}), sidebarClosedBands: sidebarKeys(saved.sidebarClosedBands, DEFAULT_CLOSED_SIDEBAR_BANDS), sidebarOpenParents: sidebarKeys(saved.sidebarOpenParents), sidebarUnread: readUnreadRecords(saved.sidebarUnread), ...(dismissedRelease === undefined ? {} : { dismissedRelease }), analyticsCompare: saved.analyticsCompare === true, ...(validRetainedBytes(saved.retainedDataBudgetBytes) ? { retainedDataBudgetBytes: saved.retainedDataBudgetBytes } : {}), weights: readWeights(saved.weights) };
}

export function savePrefs(store: PrefStore, prefs: Prefs): void {
  try {
    store.write(JSON.stringify(prefs));
  } catch {
    // Storage can be blocked; the choice then lasts for this page only.
  }
}
