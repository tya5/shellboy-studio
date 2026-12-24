// The contract between the entry point and a design. A design receives this and draws.
import type { OwnerSwitch } from "./owner-switch";
import type { AppModel } from "./model";
import type { PrefChange, Prefs } from "./prefs";
import type { ReadonlySignal } from "@preact/signals-core";

export interface ThemeManifest {
  name: string;
  title: string;
}

export interface DesignManifest {
  name: string;
  title: string;
  themes: readonly ThemeManifest[];
}

export interface DesignScheduler {
  timeout(callback: () => void, ms: number): () => void;
  frame(callback: (timestamp: number) => void): () => void;
}

export type ThemeFile = { id: string } & ({ status: "ready"; revision: string } | { status: "invalid"; reason: string });

/**
 * A Studio file list read from the bridge (theme files, layout files). A refresh in flight is not a
 * display state (#202): a failed re-read keeps the files the last scan listed, and only the first
 * failed read has none.
 */
export type FileCatalogue<T> =
  | { status: "loading" }
  | { status: "failed"; files?: readonly T[] }
  | { status: "complete"; files: readonly T[] };

/** The files a catalogue lists now: the last scan's, also after a failed re-read. */
export function catalogueFiles<T>(catalogue: FileCatalogue<T>): readonly T[] {
  return catalogue.status === "loading" ? [] : catalogue.files ?? [];
}

export type ThemeCatalogue = FileCatalogue<ThemeFile>;

export interface CustomThemes {
  catalogue: ReadonlySignal<ThemeCatalogue>;
  frameTheme?: ReadonlySignal<{theme: string; tokens?: Readonly<Record<string, string>>}>;
  appliedId: ReadonlySignal<string | undefined>;
  /** The last refused selection: the file and the owner's reason code. */
  rejection: ReadonlySignal<{ readonly id: string; readonly reason: string } | undefined>;
  verifying: ReadonlySignal<boolean>;
  refresh(): Promise<void>;
  closeCatalogue(): void;
  select(id: string): Promise<void>;
  selectBuiltin(theme: string): void;
}

export interface LayoutFiles {
  catalogue: ReadonlySignal<FileCatalogue<{ id: string; revision: string | null }>>;
  arrangement: ReadonlySignal<import("./layout").ConsoleLayout | undefined>;
  selected: ReadonlySignal<string | undefined>;
  rejection: ReadonlySignal<import("./layout").LayoutRejection | undefined>;
  busy: ReadonlySignal<boolean>;
  refresh(): Promise<void>;
  closeCatalogue(): void;
  select(id: string, revision: string | null): Promise<void>;
  reset(): void;
}

export interface DesignContext {
  scheduler?: DesignScheduler;
  model: AppModel;
  owners?: OwnerSwitch;
  designs: readonly DesignManifest[];
  prefs: ReadonlySignal<Prefs>;
  customThemes?: CustomThemes;
  layoutFiles?: LayoutFiles;
  /** The one write of the per-browser preferences (Studio issue 611). A theme switch needs no reload. */
  updatePrefs(change: PrefChange): void;
  /** Change the bridge-owned instruction preference, not browser settings. */
  /** Present only for designs mounted with the browser team front. */
  teamSession?: { confirmed: ReadonlySignal<boolean>; signOut(): Promise<boolean> };
  updates?: { busy: ReadonlySignal<boolean>; failed: ReadonlySignal<boolean>; setEnabled(enabled: boolean): Promise<void> };
  /** Exchange a pasted token for a session and reconnect. False when the bridge rejects it. */
  submitToken(token: string): Promise<boolean>;
}

/** What a design's entry module exports. The return value unmounts it. */
export interface DesignModule {
  mount(target: unknown, context: DesignContext): () => void;
}
