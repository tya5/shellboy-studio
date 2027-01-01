import { parseLaunchQuery, formatLaunchQuery } from "./app-launch-route";
// Location of the UI, as a fragment. `#token=` belongs to the entry point, not to routing.
export type ViewName = "conversation" | "inbox" | "analytics" | "settings" | "branches" | "apps" | "setup";
export const SETTINGS_SECTIONS = ["general", "connections", "storage", "index", "instructions", "docs", "appearance", "studio", "core", "shortcuts"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export const ANALYTICS_SECTIONS = ["overview", "tokens", "compaction", "threads", "storage", "memory", "index"] as const;
export type AnalyticsSection = (typeof ANALYTICS_SECTIONS)[number];
/** A question of an Inbox list that has no address of its own, with what names its list: the recipient, or the endpoint and its grant. */
export type InboxRow = { messageId: string } & ({ recipient: string } | { endpoint: string; grant: string });
/** The row of an Inbox list that opened a question: its list (`human`, a recipient or an endpoint) and its question. */
export type InboxOpener = { list: string; id: string };
interface LocalRoute {
  view: ViewName;
  threadId?: string;
  /** Inbox only: an exact human request, never a Thread ID. */
  messageId?: string;
  /** Inbox only, kept by the history entry: the open question that no address names. */
  inboxRow?: InboxRow;
  /** Inbox only, kept by the history entry: the row that opened it from the list, so the list is the screen before it. The next question in its place keeps it. */
  fromList?: InboxOpener | undefined;
  /** Branches only: the point chosen on that Thread's path. */
  nodeId?: string;
  /** Conversation only, kept by the history entry: the page of a Studio without a Thread, which an App opened after it does not replace. */
  empty?: true;
  /** Conversation: the App document shown, instead of a Thread. */
  appName?: string;
  /** Canonical launch query, or the text of an unreadable one. An absent query requests the app card flow. */
  appQuery?: string;
  appRouteInvalid?: boolean;
  /** Settings and Analytics. Absent means the first section. */
  section?: SettingsSection | AnalyticsSection;
  /** Settings Instructions only: focus an accepted global layer. */
  instruction?: string;
  /** Setup only: embeddings or settings import. Absent shows the connection steps. */
  step?: "embedding" | "share";
  endpoint?: never;
}

export type EnrolledRoute = Omit<LocalRoute, "view" | "threadId" | "endpoint"> & { view: "enrolled"; threadId: string; endpoint?: string };
export type Route = LocalRoute | EnrolledRoute;

export function routeEntryState(route: Route) {
  if (route.view === "enrolled") return route.endpoint ? { enrolled: { endpoint: route.endpoint, threadId: route.threadId } } : null;
  if (route.view === "conversation" && route.empty) return { conversation: "empty" };
  if (route.view !== "inbox" || !route.inboxRow && !route.fromList) return null;
  return { inbox: { row: route.inboxRow, fromList: route.fromList } };
}

/** The same address with the same entry state: showing it again is no new visit and needs no entry. */
export const sameEntry = (a: Route, b: Route) => formatRoute(a) === formatRoute(b) && JSON.stringify(routeEntryState(a)) === JSON.stringify(routeEntryState(b));

function inboxEntry(entryState: unknown): Pick<LocalRoute, "inboxRow" | "fromList"> {
  const held = (entryState as { inbox?: { row?: Record<string, unknown>; fromList?: Record<string, unknown> } } | null)?.inbox;
  const { messageId, recipient, endpoint, grant } = held?.row ?? {};
  const row: InboxRow | undefined = typeof messageId !== "string" ? undefined
    : typeof recipient === "string" ? { messageId, recipient }
    : typeof endpoint === "string" && typeof grant === "string" ? { messageId, endpoint, grant } : undefined;
  const { list, id } = held?.fromList ?? {};
  return { ...row && { inboxRow: row }, ...typeof list === "string" && typeof id === "string" && { fromList: { list, id } } };
}

/** The open Settings section, or the first. A section of another view isn't valid here. */
export const settingsSection = (route: Route): SettingsSection => SETTINGS_SECTIONS.find((s) => s === route.section) ?? SETTINGS_SECTIONS[0];
export const analyticsSection = (route: Route): AnalyticsSection => ANALYTICS_SECTIONS.find((s) => s === route.section) ?? ANALYTICS_SECTIONS[0];

/** The prefix of an App document's key in the conversation area; no Thread id has it. */
export const APP_DOCUMENT = "app:";

export const START_ROUTE: Route = { view: "conversation" };

export function parseRoute(hash: string, entryState?: unknown): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  if (parts[0] === "enrolled") {
    let threadId = "";
    try { if (parts.length === 2) threadId = decodeURIComponent(parts[1]!); } catch { /* unavailable */ }
    const binding = (entryState as { enrolled?: { threadId?: unknown; endpoint?: unknown } } | null)?.enrolled;
    const endpoint = threadId && binding?.threadId === threadId && typeof binding.endpoint === "string" ? binding.endpoint : undefined;
    return { view: "enrolled", threadId, endpoint };
  }
  if (parts[0] === "inbox") {
    if (parts[1] === "request" && parts[2] && parts.length === 3) {
      try { return { view: "inbox", messageId: decodeURIComponent(parts[2]), fromList: inboxEntry(entryState).fromList }; } catch { /* use Inbox without a target */ }
    }
    return { view: "inbox", ...inboxEntry(entryState) };
  }
  // Old stored hashes for retired screens land in the surviving Conversation view.
  if (parts[0] === "monitor" || parts[0] === "threads") return START_ROUTE;
  if (parts[0] === "setup") return parts[1] === "embedding" ? { view: "setup", step: "embedding" } : parts[1] === "share" ? { view: "setup", step: "share" } : { view: "setup" };
  if (parts[0] === "apps" || parts[0]?.startsWith("apps/")) {
    const match = /^#\/?apps(?:\/([^/?]+)(?:\?(.*))?)?$/.exec(hash);
    if (!match) return { view: "apps", appRouteInvalid: true };
    if (!match[1]) return { view: "apps" };
    try {
      const appName = decodeURIComponent(match[1]);
      // A named App is a document of the conversation area; `#/apps` alone is the list of all Apps.
      if (match[2] === undefined) return { view: "conversation", appName };
      const parsed = parseLaunchQuery(match[2]);
      // An unreadable address keeps its text: it names its own tab, and stays unreadable when tabs change.
      if (!parsed.ok) return { view: "conversation", appName, appQuery: match[2], appRouteInvalid: true };
      return { view: "conversation", appName, appQuery: formatLaunchQuery(Object.keys(parsed.values).sort(), parsed.values) };
    } catch { return { view: "apps", appRouteInvalid: true }; }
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
    const section = parts[1] === "compaction" ? "connections" : parts[1] === "agent" ? "instructions" : SETTINGS_SECTIONS.find((s) => s === parts[1]);
    if (section === "instructions" && parts[2]) {
      try { return { view: "settings", section, instruction: decodeURIComponent(parts[2]) }; } catch { return { view: "settings", section }; }
    }
    return section ? { view: "settings", section } : { view: "settings" };
  }
  // A conversation address names a Thread only; an App document's address is its own.
  if (parts[0] === "conversation" && parts[1] && !decodeURIComponent(parts[1]).startsWith(APP_DOCUMENT)) return { view: "conversation", threadId: decodeURIComponent(parts[1]) };
  if (parts[0] === "conversation" && (entryState as { conversation?: unknown } | null)?.conversation === "empty") return { ...START_ROUTE, empty: true };
  return START_ROUTE;
}

export function formatRoute(route: Route): string {
  if (route.view === "enrolled") return `#/enrolled/${encodeURIComponent(route.threadId)}`;
  if (route.view === "inbox" && route.messageId) return `#/inbox/request/${encodeURIComponent(route.messageId)}`;
  if (route.view === "conversation" && route.appName) return `#/apps/${encodeURIComponent(route.appName)}${route.appQuery !== undefined ? `?${route.appQuery}` : ""}`;
  if (route.view === "conversation")
    return route.threadId ? `#/conversation/${encodeURIComponent(route.threadId)}` : "#/conversation";
  if (route.view === "branches" && route.threadId) {
    const thread = `#/branches/${encodeURIComponent(route.threadId)}`;
    return route.nodeId ? `${thread}/${encodeURIComponent(route.nodeId)}` : thread;
  }
  if (route.view === "setup" && route.step) return `#/setup/${route.step}`;
  if (route.view === "analytics" && route.section === "compaction" && route.threadId) return `#/analytics/compaction/${encodeURIComponent(route.threadId)}`;
  if (route.view === "settings" && route.section === "instructions" && route.instruction) return `#/settings/instructions/${encodeURIComponent(route.instruction)}`;
  if ((route.view === "settings" || route.view === "analytics") && route.section) return `#/${route.view}/${route.section}`;
  return `#/${route.view}`;
}
