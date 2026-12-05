import { batch, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type GuideSource, type OpError, type ShellboyData } from "../../data/src";
import { RetainedMap, retainedStringBytes } from "../../data/src/retained-budget";
import type { Route } from "./route";

const registry = "guide-registry";
const visible = new Set([registry]);
const hidden = new Set<string>();

/** One owner read for the Guides page and every open path picker. */
export class GuideSources {
  private readonly cut: RetainedMap<string, readonly GuideSource[]>;
  private readonly error = signal<OpError>();
  private readonly pickers = signal(0);
  private instance?: string;
  private hint?: number;
  private readonly read = signal<Cancel>();
  readonly dispose: () => void;

  constructor(private readonly data: ShellboyData, route: ReadonlySignal<Route>) {
    this.cut = new RetainedMap(data.retainedBudget, () => {
      if (!this.read.peek()) this.hint = undefined;
    }, true);
    const stop = effect(() => {
      const instance = this.owner();
      const hint = data.configChanged.value;
      const current = route.value;
      const active = this.pickers.value > 0 || current.view === "settings" && current.section === "agent";
      this.read.value;
      untracked(() => batch(() => {
        if (this.instance !== instance) {
          this.read.peek()?.cancel(); this.read.value = undefined;
          this.instance = instance; this.hint = undefined;
          this.cut.delete(registry);
          this.error.value = undefined;
        }
        this.cut.select(active && instance ? visible : hidden);
        if (active && instance && !this.read.peek() && this.hint !== hint) void this.load(instance, hint);
      }));
    });
    this.dispose = () => { stop(); this.read.peek()?.cancel(); this.cut.clear(); };
  }

  get value() {
    return { rows: this.cut.get(registry), error: this.error.value };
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
    this.hint = hint;
    const cancel = this.read.value = new Cancel();
    const result = await this.data.operations.guideSources({ cancel, selectedInstance: instance });
    if (cancel.cancelled || this.read.peek() !== cancel) return;
    batch(() => {
      if (result.ok) {
        const bytes = result.value.reduce((size, row) => size + 64 + retainedStringBytes(row.name) + retainedStringBytes(row.path), 32);
        this.cut.set(registry, result.value, bytes);
        this.error.value = undefined;
      } else if (result.error.kind !== "cancelled") {
        this.error.value = result.error;
      }
      // Settlement wakes the same admission effect as a config hint or a demand change.
      this.read.value = undefined;
    });
  }
}
