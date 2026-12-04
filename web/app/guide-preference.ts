import type { AppModel } from "../ui-core/src";

export function createGuidePreference(preference: AppModel["guidePreference"], request: typeof fetch = fetch) {
  async function read(): Promise<void> {
    preference.value = null;
    try {
      const response = await request("/guide-preference", { credentials: "same-origin" });
      if (!response.ok) return;
      const value: unknown = await response.json();
      if (typeof value !== "object" || value === null || !("enabled" in value) || typeof value.enabled !== "boolean") return;
      preference.value = { enabled: value.enabled, busy: false };
    } catch { /* Leave the desktop control unavailable. */ }
  }
  function setEnabled(enabled: boolean) {
    const confirmed = preference.peek();
    if (!confirmed || confirmed.busy) return;
    const pending = { enabled: confirmed.enabled, busy: true };
    preference.value = pending;
    void request("/guide-preference", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      preference.value = { enabled, busy: false };
    }).catch((error: unknown) => {
      preference.value = { enabled: confirmed.enabled, busy: false, error: error instanceof Error ? error.message : String(error) };
    });
  }
  return { read, setEnabled };
}
