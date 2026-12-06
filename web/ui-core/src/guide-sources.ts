import { batch, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type GuideSource, type OpError, type ShellboyData } from "../../data/src";
import { RetainedMap, retainedStringBytes } from "../../data/src/retained-budget";
import type { Route } from "./route";

const registry = "guide-registry";
const visible = new Set([registry]);
const hidden = new Set<string>();

export function guideDestinationKey(source: GuideSource): string {
  return JSON.stringify([source.name, source.path]);
}

/** Only a qualified publication can authorize the selected writable destination. */
export function writableGuideDestination(rows: readonly GuideSource[] | undefined, key: string): GuideSource | undefined {
  return rows?.find(row => !row.readOnly && guideDestinationKey(row) === key);
}

/** One owner read for the Guides page and every open path picker. */
export class GuideSources {
  private readonly cut: RetainedMap<string, readonly GuideSource[]>;
  private readonly error = signal<OpError>();
  private readonly pickers = signal(0);
  private instance?: string;
  private active = false;
  private published?: number;
  private attempted?: { hint: number; outcome: "retained" | "retention-refused" | "failed" | "cancelled" };
  private readonly read = signal<Cancel>();
  readonly dispose: () => void;

  constructor(private readonly data: ShellboyData, route: ReadonlySignal<Route>) {
    this.cut = new RetainedMap(data.retainedBudget, undefined, true);
    const stop = effect(() => {
      const instance = this.owner();
      const hint = data.configChanged.value;
      const current = route.value;
      const active = this.pickers.value > 0 || current.view === "settings" && current.section === "docs";
      this.read.value;
      this.cut.get(registry);
      untracked(() => batch(() => {
        if (this.instance !== instance) {
          this.read.peek()?.cancel(); this.read.value = undefined;
          this.instance = instance;
          this.published = undefined; this.attempted = undefined;
          this.cut.delete(registry);
          this.error.value = undefined;
        }
        this.cut.select(active && instance ? visible : hidden);
        const renewed = active && !this.active;
        this.active = active;
        if (this.cut.peek(registry) === undefined) this.published = undefined;
        if (!active || !instance || this.read.peek() || this.published === hint) return;
        const attempt = this.attempted;
        // A settled refusal waits for renewed demand or a newer generation; eviction reopens retained success.
        if (attempt?.hint !== hint || attempt.outcome === "retained" ||
          (renewed && attempt.outcome === "retention-refused")) void this.load(instance, hint);
      }));
    });
    this.dispose = () => { stop(); this.read.peek()?.cancel(); this.cut.clear(); };
  }

  get value() {
    return { rows: this.cut.get(registry), error: this.error.value };
  }

  /** Retained rows can remain visible while a config hint is being resolved. */
  pickerRows(instance: string): readonly GuideSource[] | undefined {
    const rows = this.cut.get(registry);
    const hint = this.data.configChanged.value;
    return this.owner() === instance && this.instance === instance && this.published === hint ? rows : undefined;
  }

  owner() {
    const owner = this.data.owner.value;
    return this.data.connection.value === "open" && this.data.coreManagement.value && owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  }

  watchPicker() {
    this.pickers.value++;
    return () => { this.pickers.value--; };
  }

  private async load(instance: string, hint: number) {
    const cancel = this.read.value = new Cancel();
    const result = await this.data.operations.guideSources({ cancel, selectedInstance: instance });
    if (cancel.cancelled || this.read.peek() !== cancel) return;
    batch(() => {
      if (result.ok) {
        const bytes = result.value.reduce((size, row) => size + 64 + retainedStringBytes(row.name) + retainedStringBytes(row.path), 32);
        if (this.cut.set(registry, result.value, bytes)) {
          this.published = hint;
          this.attempted = { hint, outcome: "retained" };
          this.error.value = undefined;
        } else {
          this.attempted = { hint, outcome: "retention-refused" };
        }
      } else if (result.error.kind === "cancelled") {
        this.attempted = { hint, outcome: "cancelled" };
      } else {
        this.attempted = { hint, outcome: "failed" };
        this.error.value = result.error;
      }
      // Settlement wakes the same admission effect as a config hint or a demand change.
      this.read.value = undefined;
    });
  }
}
