import { computed, effect, signal, type ReadonlySignal } from "@preact/signals-core";
import type { ReleaseNoticeState } from "../data/src/protocol";

export function createUpdatePreference(
  confirmed: ReadonlySignal<ReleaseNoticeState | null>,
  persist: (enabled: boolean) => Promise<boolean>,
) {
  const pending = signal<{ enabled: boolean } | null>(null);
  const failed = signal(false);
  const dispose = effect(() => {
    const snapshot = confirmed.value;
    if (snapshot === null) {
      pending.value = null;
      failed.value = false;
    } else if (pending.peek()?.enabled === snapshot.enabled) {
      pending.value = null;
    }
  });
  return {
    busy: computed(() => pending.value !== null),
    failed,
    dispose,
    async setEnabled(enabled: boolean) {
      const snapshot = confirmed.peek();
      if (pending.peek() || !snapshot || snapshot.enabled === enabled) return;
      const request = { enabled };
      pending.value = request;
      failed.value = false;
      try {
        // A positive HTTP response acknowledges the write; only the bridge event confirms the view.
        if (await persist(enabled)) return;
      } catch { /* The request failed without confirming a preference. */ }
      if (pending.peek() === request) {
        failed.value = true;
        pending.value = null;
      }
    },
  };
}
