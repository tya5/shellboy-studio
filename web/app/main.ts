import { browserLanguage, PREF_KEY } from "./browser-language";
import { createKeysClient } from "./keys-client";
import { createHomeClient } from "./home-client";
import { liveFrameBatch } from "../ui-core/src/live-frame-batch";
import { ArrangementRecord } from "../ui-core/src/arrangement-record";
import { HistoryEntries } from "./history-entries";
import { EnrolledAnswers } from "../data/src/enrolled-answers";
import { ENROLLED_TREE, ENROLLED_TREE_HEADER, enrolledTreeHeader } from "../data/src/enrolled-tree-wire";
import type { EnrolledRequest } from "../data/src/enrolled-transport";
import { followEnrolledOwner, OwnerSwitch } from "../ui-core/src/owner-switch";
import { bridgeOpen } from "../ui-core/src/owner-connection";
import { createLayoutFiles } from "./layout-files";
import { handOffDownload } from "../data/src/file-links";
import type { PageFileEffects } from "../data/src/thread-export";
import { parseStandaloneLaunch } from "../ui-core/src/app-launch-route";
import { browserScheduler } from "../ui-core/browser-scheduler";
import { RetainedBudget } from "../data/src/retained-budget";
import { showAuthMode, teamOidc } from "./auth-mode";
import { signOut } from "./team-session";
import { customThemes } from "./custom-themes";
import { createUpdatePreference } from "./update-preference";
// Entry point: session exchange, preferences, routing to the fragment, the selected design.
// The only module that touches browser globals besides the WebSocket transport and the design.
import { batch, computed, effect } from "@preact/signals-core";
import { askPairing, DEFAULT_RETAINED_BYTES, defaultBridgeUrl, SessionCopy, ShellboyData, WebSocketTransport } from "../data/src";
import { DESIGNS } from "../designs/registry";
import { AppModel, parseRoute, Preferences, sameEntry, type DesignContext, type PrefStore } from "../ui-core/src";

const TICK_MS = 1000;

const store: PrefStore = {
  read() {
    return localStorage.getItem(PREF_KEY);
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
  const standalone = location.pathname.startsWith("/standalone/");
  // Install Studio from the origin root even before login; standalone Apps own their manifests.
  if (!standalone) {
    const manifest = document.createElement("link");
    manifest.rel = "manifest";
    manifest.href = "/assets/manifest.webmanifest";
    document.head.append(manifest);
  }
  const bare = !standalone && !location.hash;
  const preferences = new Preferences(store, DESIGNS, browserLanguage());
  const language = computed(() => preferences.value.value.lang);
  document.documentElement.lang = language.value;
  await showAuthMode(language);
  const pair = standalone ? null : /^#pair=([a-f0-9]{64})$/.exec(location.hash);
  if (pair?.[1]) {
    history.replaceState(null, "", location.pathname);
    try { await fetch("/pairing/exchange", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: pair[1] }) }); } catch { /* The normal login prompt remains available. */ }
  }
  const fragment = standalone ? null : /^#token=([^&]+)/.exec(location.hash);
  if (fragment?.[1]) {
    await exchangeToken(decodeURIComponent(fragment[1]));
    history.replaceState(null, "", location.pathname);
  }

  // The browser tells this page when another page of the origin wrote the store; clear() names no key.
  addEventListener("storage", event => { if (event.key === PREF_KEY || event.key === null) preferences.received(); });
  const prefs = preferences.value;
  effect(() => {
    document.documentElement.lang = language.value;
  });

  const scheduler = browserScheduler;
  // Live text is shown once per animation frame, however many frames arrived in between.
  const ownerContext = Object.freeze({ endpoint: defaultBridgeUrl() });
  const data = new ShellboyData({
    ownerContext,
    pageFiles: {
      request: (path, init) => globalThis.fetch(path, init),
      download: handOffDownload,
      get pick() { return (globalThis as { showSaveFilePicker?: PageFileEffects["pick"] }).showSaveFilePicker?.bind(globalThis); },
    },
    retainedBudget: new RetainedBudget(),
    connect: endpoint => new WebSocketTransport({ url: endpoint, askWhy: askPairing }),
    schedule: liveFrameBatch(scheduler.frame),
  });
  effect(() => data.retainedBudget.setLimit(prefs.value.retainedDataBudgetBytes ?? DEFAULT_RETAINED_BYTES));
  const denials = new Set<(endpoint: string) => void>();
  const enrolledRequest: EnrolledRequest = async (path, body, signal) => {
    try {
      const response = await fetch(`/enrolled-read/${path}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
      });
      if (!response.ok) return;
      const value: unknown = await response.json();
      if (path === "changes" && response.headers.get(ENROLLED_TREE_HEADER) === ENROLLED_TREE && value && typeof value === "object") {
        Object.defineProperty(value, enrolledTreeHeader, { value: true });
      }
      return value;
    } catch { return undefined; }
  };
  enrolledRequest.watchDenial = notify => { denials.add(notify); return () => denials.delete(notify); };
  const owners = standalone ? undefined : new OwnerSwitch(data.retainedBudget, enrolledRequest);
  // What the person typed survives a reload of this tab, best effort; page memory stays its owner (Studio #650).
  const copy = new SessionCopy(() => sessionStorage);
  const enrolledAnswers = owners && new EnrolledAnswers(() => owners.remote.value,
    () => owners.session.value?.data, intent => { const owner = owners.remote.peek(); if (owner) owners.enableAwaiting(owner, intent); },
    owners.request, endpoint => { for (const deny of denials) deny(endpoint); },
    () => Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join(""), { copy, denied: () => owners.signInNeeded.value });
  effect(() => { if (bridgeOpen(data)) void showAuthMode(language); });
  const entries = new HistoryEntries(history, hash => location.replace(hash));
  const model = new AppModel({
    scheduler,
    data,
    keys: standalone || teamOidc.peek() ? undefined : createKeysClient(),
    home: standalone || teamOidc.peek() ? undefined : createHomeClient(),
    enrolledAnswers,
    copy,
    lang: prefs.value.lang,
    unreadPreferences: preferences.unreadMarks(() => document.visibilityState === "visible"),
    arrangementRecord: new ArrangementRecord(() => sessionStorage),
    onNavigate: (hash, route, mode) => {
      if (model.homeSelection) model.homeSelection.starting.value = false;
      if (location.hash !== hash || !sameEntry(parseRoute(location.hash, entries.state), route)) entries.write(route, hash, mode);
    },
    back: () => entries.back(),
  });
  effect(() => model.insights.rolling.setComparison(prefs.value.analyticsCompare === true));
  if (!standalone) {
    const home = model.homeSelection;
    entries.arrive(true);
    const applyLocation = () => batch(() => {
      entries.arrive();
      if (home) home.starting.value = false;
      const route = parseRoute(location.hash, entries.state);
      if (!home && route.view === "home") model.navigate({ view: "conversation" }, "replace");
      else model.applyRoute(route);
    });
    if (home && bare && !location.hash) {
      home.starting.value = true;
      model.applyRoute({ view: "home" });
    } else applyLocation();
    if (owners) followEnrolledOwner(data, owners, endpoint => {
      const open = model.route.peek();
      if (open.view !== "enrolled" || open.endpoint !== endpoint) return;
      entries.write({ view: "enrolled", threadId: open.threadId }, location.hash, "replace");
      applyLocation();
    });
    addEventListener("hashchange", applyLocation);
    addEventListener("popstate", applyLocation);
    if (home) {
      let previous: string | undefined, directory: string | undefined;
      effect(() => {
        const route = model.route.value;
        const present = data.bridgeOwnerKey.value;
        const connected = bridgeOpen(data) && !teamOidc.value && present !== undefined;
        const view = route.view === "settings" && route.section === "home" ? "home-settings" : route.view;
        const enteredSettings = view === "home-settings" && previous !== view;
        const firstRead = (previous === undefined || directory !== present) && !home.choice.peek();
        directory = present;
        previous = connected ? view : undefined;
        if (connected && (firstRead || enteredSettings)) void home.read();
      });
      effect(() => {
        const choice = home.choice.value;
        const failed = home.failed.value;
        const starting = home.starting.value;
        if (model.route.value.view !== "home" || !choice && !failed) return;
        if (starting && location.hash) return; // An explicit location is about to be applied.
        if (choice?.kind !== "kept") model.navigate({ view: "conversation" }, "replace");
        else if (starting) model.navigate({ view: "home" }, "replace");
      });
    }
    setInterval(() => model.tick(), TICK_MS);
  }

  effect(() => { model.lang.value = prefs.value.lang; });
  const updatePrefs: DesignContext["updatePrefs"] = change => preferences.update(change);
  const themes = customThemes(document.documentElement, prefs, updatePrefs);
  effect(() => { if (bridgeOpen(data)) void themes.restore(); });
  const layoutFiles = createLayoutFiles(prefs.peek().layoutFile, layoutFile => updatePrefs(() => ({ layoutFile })), async source => (await (DESIGNS.find(design => design.name === prefs.peek().design) ?? DESIGNS[0]!).load()).admitLayout(source));
  effect(() => { if (bridgeOpen(data)) void layoutFiles.restore(); });
  const updates = createUpdatePreference(data);
  const context: DesignContext = {
    scheduler: model.scheduler,
    owners,
    updates,
    model,
    designs: DESIGNS,
    prefs,
    teamSession: { confirmed: teamOidc, signOut: () => signOut(() => { copy.end(); model.apps.end(); }) },
    updatePrefs,
    customThemes: themes,
    layoutFiles,
    async submitToken(token) {
      const ok = await exchangeToken(token.trim());
      if (ok) {
        data.stop();
        data.start();
      }
      return ok;
    },
  };

  const root = document.getElementById("root");
  if (!root) throw new Error("no #root");
  if (standalone) {
    const design = DESIGNS.find(d => d.name === prefs.value.design) ?? DESIGNS[0]!;
    const { mountStandalone } = await design.load();
    const launch = parseStandaloneLaunch(location.pathname, location.hash);
    addEventListener("hashchange", () => location.reload());
    mountStandalone(root, context, launch);
    if (launch) data.start();
    return;
  }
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
