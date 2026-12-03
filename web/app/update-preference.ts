import { computed, effect, signal } from "@preact/signals-core";
import type { ShellboyData } from "../data/src";

export function createUpdatePreference({ releaseNotice, link }: Pick<ShellboyData, "releaseNotice" | "link">) {
  const pending = signal<object | null>(null);
  const failed = signal(false);
  const dispose = effect(() => {
    if (link.connection.value !== "open") {
      pending.value = null;
      failed.value = false;
    }
  });
  return {
    busy: computed(() => pending.value !== null),
    failed,
    dispose,
    async setEnabled(enabled: boolean) {
      if (pending.peek() || !releaseNotice.peek() || link.connection.peek() !== "open") return;
      const request = {};
      pending.value = request;
      failed.value = false;
      const reply = await link.call("bridge.release_preference.set", { enabled }, { mutation: true }).promise;
      if (pending.peek() !== request) return;
      const result = reply.ok && reply.response.ok ? reply.response.result : null;
      failed.value = !result || typeof result !== "object" || !("enabled" in result) || typeof result.enabled !== "boolean";
      pending.value = null;
    },
  };
}
