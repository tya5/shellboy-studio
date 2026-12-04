import { batch, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type GuideSource, type OpError, type ShellboyData } from "../../data/src";
import { RetainedMap, retainedStringBytes } from "../../data/src/retained-budget";
import type { Route } from "./route";

type RegistryCut = { rows: readonly GuideSource[]; hint: number };
const registry = "guide-registry";
const visible = new Set([registry]);
const hidden = new Set<string>();

/** One owner read for the Guides page and every open path picker. */
export class GuideSources {
  private readonly cut: RetainedMap<string, RegistryCut>;
  private readonly error = signal<OpError>();
  private readonly pickers = signal(0);
  private instance?: string;
  private hint?: number;
  private read?: Cancel;
  readonly dispose: () => void;

  constructor(private readonly data: ShellboyData, route: ReadonlySignal<Route>) {
    this.cut = new RetainedMap(data.retainedBudget, () => {
      if (!this.read) this.hint = undefined;
    }, true);
    const stop = effect(() => {
      const instance = this.owner();
      const hint = data.configChanged.value;
      const current = route.value;
      const active = this.pickers.value > 0 || current.view === "settings" && current.section === "agent";
      untracked(() => batch(() => {
        if (this.instance !== instance) {
          this.read?.cancel(); this.read = undefined;
          this.instance = instance; this.hint = undefined;
          this.cut.delete(registry);
          this.error.value = undefined;
        }
        this.cut.select(active && instance ? visible : hidden);
        if (active && instance && this.hint !== hint) void this.load(instance, hint);
      }));
    });
    this.dispose = () => { stop(); this.read?.cancel(); this.cut.clear(); };
  }

  get value() {
    const cut = this.cut.get(registry);
    return { rows: cut?.rows, acceptedHint: cut?.hint, error: this.error.value };
  }

  owner() {
    const owner = this.data.owner.value;
    return this.data.connection.value === "open" && this.data.coreManagement.value && owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;
  }

  hintAtDispatch() { return this.data.configChanged.peek(); }

  watchPicker() {
    this.pickers.value++;
    return () => { this.pickers.value--; };
  }

  private async load(instance: string, hint: number) {
    this.read?.cancel();
    const cancel = this.read = new Cancel();
    this.hint = hint;
    const result = await this.data.operations.guideSources({ cancel, selectedInstance: instance });
    if (cancel.cancelled || this.owner() !== instance) return;
    this.read = undefined;
    batch(() => {
      if (!result.ok) { this.error.value = result.error; return; }
      const bytes = result.value.reduce((size, row) => size + 64 + retainedStringBytes(row.name) + retainedStringBytes(row.path), 32);
      if (!this.cut.set(registry, { rows: result.value, hint }, bytes)) this.hint = undefined;
      this.error.value = undefined;
    });
  }
}
