import { RetainedBudget } from "../data/src/retained-budget";
import { showAuthMode, teamOidc } from "./auth-mode";
import { signOut } from "./team-session";
// Entry point: session exchange, preferences, routing to the fragment, the selected design.
// The only module that touches browser globals besides the WebSocket transport and the design.
import { effect, signal } from "@preact/signals-core";
import { DEFAULT_RETAINED_BYTES, defaultBridgeUrl, ShellboyData, WebSocketTransport } from "../data/src";
import { DESIGNS } from "../designs/registry";
import { AppModel, loadPrefs, parseRoute, savePrefs, type DesignContext, type Prefs, type PrefStore } from "../ui-core/src";

const PREF_KEY = "shellboy-studio.prefs";
const TICK_MS = 1000;

const store: PrefStore = {
  read() {
    try {
      return localStorage.getItem(PREF_KEY);
    } catch {
      return null;
    }
  },
  write(value) {
    localStorage.setItem(PREF_KEY, value);
  },
};

async function exchangeToken(token: string): Promise<boolean> {
  try {
    const res = await fetch("/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  await showAuthMode();
  const pair = /^#pair=([a-f0-9]{64})$/.exec(location.hash);
  if (pair?.[1]) {
    history.replaceState(null, "", location.pathname);
    try { await fetch("/pairing/exchange", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: pair[1] }) }); } catch { /* The normal login prompt remains available. */ }
  }
  const fragment = /^#token=([^&]+)/.exec(location.hash);
  if (fragment?.[1]) {
    await exchangeToken(decodeURIComponent(fragment[1]));
    history.replaceState(null, "", location.pathname);
  }

  const prefs = signal<Prefs>(loadPrefs(store, DESIGNS));
  async function readGuidePreference(): Promise<void> {
    model.guidePreference.value = null;
    try {
      const response = await fetch("/guide-preference", { credentials: "same-origin" });
      if (!response.ok) return;
      const value: unknown = await response.json();
      if (typeof value !== "object" || value === null || !("enabled" in value) || typeof value.enabled !== "boolean") return;
      model.guidePreference.value = { enabled: value.enabled, busy: false };
    } catch { /* Leave the desktop control unavailable. */ }
  }
  effect(() => {
    document.documentElement.dataset.ds = prefs.value.theme;
    document.documentElement.lang = prefs.value.lang;
  });

  // Live text is shown once per animation frame, however many frames arrived in between.
  const data = new ShellboyData({
    retainedBudget: new RetainedBudget(),
    transport: new WebSocketTransport({ url: defaultBridgeUrl }),
    schedule: (callback) => void requestAnimationFrame(() => callback()),
  });
  effect(() => data.retainedBudget.setLimit(prefs.value.retainedDataBudgetBytes ?? DEFAULT_RETAINED_BYTES));
  effect(() => { if (data.connection.value === "open") void showAuthMode(); });
  const model = new AppModel({
    data,
    lang: prefs.value.lang,
    unreadPreferences: {
      read: () => prefs.value.sidebarUnread ?? [],
      write: sidebarUnread => {
        const next = { ...prefs.peek(), sidebarUnread };
        prefs.value = next;
        savePrefs(store, next);
      },
      visible: () => document.visibilityState === "visible",
    },
    onNavigate: (hash) => {
      if (location.hash !== hash) location.hash = hash;
    },
  });
  await readGuidePreference();
  effect(() => model.insights.rolling.setComparison(prefs.value.analyticsCompare === true));
  model.applyRoute(parseRoute(location.hash));
  addEventListener("hashchange", () => model.applyRoute(parseRoute(location.hash)));
  setInterval(() => model.tick(), TICK_MS);

  const updateState = signal<{ enabled: boolean; version: string | null }>();
  const updateBusy = signal(false);
  const updateFailed = signal(false);
  async function readUpdates() {
    try {
      const response = await fetch("/release-notice");
      if (!response.ok) return;
      const { enabled, version } = await response.json();
      if (typeof enabled === "boolean" && (version === null || (typeof version === "string" && /^v\d+\.\d+\.\d+$/.test(version)))) {
        updateState.value = { enabled, version };
      }
    } catch { /* The optional notice never blocks Studio. */ }
  }
  void readUpdates();
  const context: DesignContext = {
    updates: { state: updateState, busy: updateBusy, failed: updateFailed, async setEnabled(enabled) {
      const current = updateState.peek();
      if (!current || updateBusy.peek()) return;
      updateBusy.value = true;
      updateFailed.value = false;
      try {
        const response = await fetch("/release-notice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
        if (!response.ok) throw new Error("update preference not saved");
        updateState.value = { ...current, enabled };
      } catch { updateFailed.value = true; }
      finally { updateBusy.value = false; }
    } },
    model,
    designs: DESIGNS,
    prefs,
    teamSession: { confirmed: teamOidc, signOut },
    setGuideEnabled(enabled) {
      const confirmed = model.guidePreference.peek();
      if (!confirmed || confirmed.busy) return;
      const pending = { enabled: confirmed.enabled, busy: true };
      model.guidePreference.value = pending;
      void fetch("/guide-preference", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) }).then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        model.guidePreference.value = { enabled, busy: false };
      }).catch((error: unknown) => {
        model.guidePreference.value = { enabled: confirmed.enabled, busy: false, error: error instanceof Error ? error.message : String(error) };
      });
    },
    setPrefs(change) {
      const next = { ...prefs.value, ...change };
      prefs.value = next;
      model.lang.value = next.lang;
      savePrefs(store, next);
    },
    async submitToken(token) {
      const ok = await exchangeToken(token.trim());
      if (ok) {
        await readGuidePreference();
        void readUpdates();
        data.stop();
        data.start();
      }
      return ok;
    },
  };

  const root = document.getElementById("root");
  if (!root) throw new Error("no #root");
  let unmount: (() => void) | undefined;
  let mounted: string | undefined;
  // Switching design replaces it in place. Its folder is fetched once, on selection.
  effect(() => {
    const name = prefs.value.design;
    if (name === mounted) return;
    mounted = name;
    const design = DESIGNS.find((d) => d.name === name) ?? DESIGNS[0]!;
    void design.load().then((module) => {
      if (mounted !== name) return;
      unmount?.();
      unmount = module.mount(root, context);
    });
  });
  model.start();
}

void main();
