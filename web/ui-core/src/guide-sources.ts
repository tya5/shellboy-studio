import { effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import { Cancel, type GuideSource, type OpError, type ShellboyData } from "../../data/src";
import type { Route } from "./route";

/** One owner read for the Guides page and every open path picker. */
export class GuideSources {
  private readonly state = signal<{ rows?: readonly GuideSource[]; error?: OpError }>({});
  readonly value: ReadonlySignal<{ rows?: readonly GuideSource[]; error?: OpError }> = this.state;
  private readonly pickers = signal(0);
  private instance?: string;
  private hint?: number;
  private read?: Cancel;
  readonly dispose: () => void;

  constructor(private readonly data: ShellboyData, route: ReadonlySignal<Route>) {
    const stop = effect(() => {
      const instance = this.owner();
      const hint = data.configChanged.value;
      const current = route.value;
      const active = this.pickers.value > 0 || current.view === "settings" && current.section === "agent";
      untracked(() => {
        if (this.instance !== instance) {
          this.read?.cancel(); this.read = undefined;
          this.instance = instance; this.hint = undefined;
          this.state.value = {};
        }
        if (active && instance && this.hint !== hint) void this.load(instance, hint);
      });
    });
    this.dispose = () => { stop(); this.read?.cancel(); };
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
    this.read?.cancel();
    const cancel = this.read = new Cancel();
    this.hint = hint;
    const result = await this.data.operations.guideSources({ cancel, selectedInstance: instance });
    if (cancel.cancelled || this.owner() !== instance) return;
    this.read = undefined;
    this.state.value = result.ok ? { rows: result.value } : { ...this.state.peek(), error: result.error };
  }
}
