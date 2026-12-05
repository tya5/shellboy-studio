import { validAppInstance } from "../../data/src/app-catalogue";
export { validAppInstance };
// Location of the UI, as a fragment. `#token=` belongs to the entry point, not to routing.
export type ViewName = "conversation" | "inbox" | "analytics" | "settings" | "branches" | "apps" | "setup";
export const SETTINGS_SECTIONS = ["general", "connections", "storage", "index", "agent", "appearance", "studio", "core"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export const ANALYTICS_SECTIONS = ["overview", "tokens", "compaction", "threads", "storage", "memory", "index"] as const;
export type AnalyticsSection = (typeof ANALYTICS_SECTIONS)[number];
export interface Route {
  view: ViewName;
  threadId?: string;
  /** Branches only: the point chosen on that Thread's path. */
  nodeId?: string;
  /** Apps only: the open tab. Absent shows the list. */
  appName?: string;
  /** Optional named instance of an app. */
  appInstance?: string;
  /** Settings and Analytics. Absent means the first section. */
  section?: SettingsSection | AnalyticsSection;
  /** Setup only: embeddings or settings import. Absent shows the connection steps. */
  step?: "embedding" | "share";
}

/** The open Settings section, or the first. A section of another view isn't valid here. */
export const settingsSection = (route: Route): SettingsSection => SETTINGS_SECTIONS.find((s) => s === route.section) ?? SETTINGS_SECTIONS[0];
export const analyticsSection = (route: Route): AnalyticsSection => ANALYTICS_SECTIONS.find((s) => s === route.section) ?? ANALYTICS_SECTIONS[0];

export const START_ROUTE: Route = { view: "conversation" };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  if (parts[0] === "inbox") return { view: "inbox" };
  // Old stored hashes for retired screens land in the surviving Conversation view.
  if (parts[0] === "monitor" || parts[0] === "threads") return START_ROUTE;
  if (parts[0] === "setup") return parts[1] === "embedding" ? { view: "setup", step: "embedding" } : parts[1] === "share" ? { view: "setup", step: "share" } : { view: "setup" };
  if (parts[0] === "apps") {
    try {
      if (!parts[1] || parts.length > 3) return { view: "apps" };
      const appName = decodeURIComponent(parts[1]);
      if (!parts[2]) return { view: "apps", appName };
      const appInstance = decodeURIComponent(parts[2]);
      return validAppInstance(appInstance) ? { view: "apps", appName, appInstance } : { view: "apps" };
    } catch { return { view: "apps" }; }
  }
  if (parts[0] === "branches") {
    if (!parts[1]) return { view: "branches" };
    const threadId = decodeURIComponent(parts[1]);
    return parts[2] ? { view: "branches", threadId, nodeId: decodeURIComponent(parts[2]) } : { view: "branches", threadId };
  }
  if (parts[0] === "analytics") {
    const section = ANALYTICS_SECTIONS.find((s) => s === parts[1]);
    if (!section) return { view: "analytics" };
    if (section !== "compaction" || !parts[2]) return { view: "analytics", section };
    try { return { view: "analytics", section, threadId: decodeURIComponent(parts[2]) }; }
    catch { return { view: "analytics", section }; }
  }
  if (parts[0] === "settings") {
    const section = parts[1] === "compaction" ? "connections" : SETTINGS_SECTIONS.find((s) => s === parts[1]);
    return section ? { view: "settings", section } : { view: "settings" };
  }
  if (parts[0] === "conversation" && parts[1]) return { view: "conversation", threadId: decodeURIComponent(parts[1]) };
  return START_ROUTE;
}

export function formatRoute(route: Route): string {
  if (route.view === "conversation")
    return route.threadId ? `#/conversation/${encodeURIComponent(route.threadId)}` : "#/conversation";
  if (route.view === "apps" && route.appName) return `#/apps/${encodeURIComponent(route.appName)}${route.appInstance && validAppInstance(route.appInstance) ? `/${encodeURIComponent(route.appInstance)}` : ""}`;
  if (route.view === "branches" && route.threadId) {
    const thread = `#/branches/${encodeURIComponent(route.threadId)}`;
    return route.nodeId ? `${thread}/${encodeURIComponent(route.nodeId)}` : thread;
  }
  if (route.view === "setup" && route.step) return `#/setup/${route.step}`;
  if (route.view === "analytics" && route.section === "compaction" && route.threadId) return `#/analytics/compaction/${encodeURIComponent(route.threadId)}`;
  if ((route.view === "settings" || route.view === "analytics") && route.section) return `#/${route.view}/${route.section}`;
  return `#/${route.view}`;
}
