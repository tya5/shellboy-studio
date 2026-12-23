import { computed, effect, signal } from "@preact/signals-core";
import { bridgeOpen, type ScreenData } from "../ui-core/src/owner-connection";

export function createUpdatePreference(data: ScreenData) {
  const { releaseNotice, bridge } = data;
  const pending = signal<object | null>(null);
  const failed = signal(false);
  const dispose = effect(() => {
    if (!bridgeOpen(data)) {
      pending.value = null;
      failed.value = false;
    }
  });
  return {
    busy: computed(() => pending.value !== null),
    failed,
    dispose,
    async setEnabled(enabled: boolean) {
      if (pending.peek() || !releaseNotice.peek() || !bridgeOpen(data)) return;
      const request = {};
      pending.value = request;
      failed.value = false;
      const reply = await bridge.setReleasePreference(enabled);
      if (pending.peek() !== request) return;
      const result = reply.ok && reply.response.ok ? reply.response.result : null;
      failed.value = !result || typeof result !== "object" || !("enabled" in result) || typeof result.enabled !== "boolean";
      pending.value = null;
    },
  };
}
