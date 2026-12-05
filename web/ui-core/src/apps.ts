// Apps: the list, the open tabs, and what an app's page reports. Tabs live here, so an app keeps
// running while other views show. Everything an app sends is treated as text from an untrusted page.
import { computed, signal, type Signal } from "@preact/signals-core";
import { Cancel, type Operations, type OpError, type ShellboyData } from "../../data/src";
import { LIST_READ_SCOPE } from "../../data/src/read-cache";
import { PageRun } from "../../data/src/page-run";
import { AppLinkResolutions } from "./app-link-resolutions";
import { formatLaunchQuery, parseLaunchQuery, type LaunchValues } from "./app-launch-route";

import type { AppInfo, AppLaunchSpec, AppPage } from "../../data/src/app-catalogue";

export interface AppListState {
  loading: boolean;
  loaded: boolean;
  complete: boolean;
  /** The Thread these apps were read for. */
  thread: string | undefined;
  apps: AppInfo[];
  /** Core's cursor for the next page of this Thread's artifacts; undefined when all were read. */
  next: string | undefined;
  canRefresh: boolean;
  canShowMore: boolean;
  error: OpError | undefined;
}

export interface AppErrorReport {
  kind: string;
  message: string;
  where: string | undefined;
}

export type AppSendState = { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string };

type OwnerFact = ReturnType<ShellboyData["owner"]["peek"]>;
type LaunchRefusal = { message: string; field?: string };

export interface AppLaunchState {
  name: string;
  draft: LaunchValues;
  spec?: AppLaunchSpec;
  busy: boolean;
  error?: string;
  field?: string;
}

export interface OpenApp {
  owner: OwnerFact;
  name: string;
  query?: string;
  title: string;
  params: LaunchValues;
  url: string;
  thread: string | undefined;
  threadTitle: string | undefined;
  /** The bound Thread: the app stays readable either way. */
  threadState: "unbound" | "ok" | "archived" | "missing";
  errors: AppErrorReport[];
  send: AppSendState;
}

/** Kept per tab. An app in a loop can't grow this. */
export const MAX_APP_ERRORS = 20;
/** API calls one open app can have outstanding. Past this, a call is refused with code `busy`. */
export const MAX_APP_CALLS = 64;
/** These wait on hints and hold no owner connection, so they don't take an ordinary call slot. */
const WAITING_OPS = new Set(["events.wait", "data.wait"]);
const MAX_REPORT_CHARS = 8000;

export const appTabKey = (name: string, query?: string): string => `${name}\0${query ?? ""}`;

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** A file's address holds the app's file session, which has no place in a message to a Thread. */
const withoutSession = (text: string): string => text.replace(/https?:\/\/[^\s/]+\/a\/[0-9a-f]{32}\//g, "");

/** A message from an app's page. Anything else is ignored. */
export function readAppMessage(data: unknown): { type: "ready" } | { type: "call"; id: number; op: string; args: unknown } | ({ type: "error" } & AppErrorReport) | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const o = data as Record<string, unknown>;
  if (o.shellboy !== true) return undefined;
  if (o.type === "ready") return { type: "ready" };
  if (o.type === "call" && typeof o.id === "number" && typeof o.op === "string") return { type: "call", id: o.id, op: o.op, args: o.args ?? {} };
  if (o.type === "error" && typeof o.message === "string") return { type: "error", kind: str(o.kind)?.slice(0, 40) ?? "script", message: withoutSession(o.message).slice(0, 2000), where: str(o.where) === undefined ? undefined : withoutSession(o.where as string).slice(0, 400) };
  return undefined;
}

export function errorReportText(app: Pick<OpenApp, "name" | "title">, errors: readonly AppErrorReport[]): string {
  const lines = errors.map((e) => `- ${e.kind}: ${e.message}${e.where ? ` (${e.where})` : ""}`);
  const text = `The app ${app.title} (artifact ${app.name}) reported errors. Please look into them:\n${lines.join("\n")}`;
  return text.length > MAX_REPORT_CHARS ? text.slice(0, MAX_REPORT_CHARS) : text;
}

type CataloguePage = AppPage & { cursor: string | undefined };

export class AppsModel {
  private readonly catalogue: PageRun<CataloguePage>;
  private readonly scope = signal<{ thread: string | undefined; owner: ReturnType<ShellboyData["owner"]["peek"]> } | undefined>(undefined);
  readonly list = computed<AppListState>(() => {
    const page = this.catalogue.state.value;
    const thread = this.scope.value?.thread;
    const busy = page.refreshing || page.loadingMore || (page.loading && !page.loaded);
    return {
      thread, loaded: !!page.loaded, complete: page.complete === true, loading: !!page.refreshing || (page.loading && !page.loaded),
      get apps() {
        const apps = new Map<string, AppInfo>();
        for (const part of page.items) for (const app of part.apps) if (!apps.has(app.name)) apps.set(app.name, app);
        return [...apps.values()];
      },
      next: page.cursor, error: page.error,
      canRefresh: thread !== undefined && !busy, canShowMore: page.cursor !== undefined && !busy,
    };
  });
  readonly tabs: Signal<readonly OpenApp[]> = signal([]);
  readonly openError: Signal<{ name: string; query?: string; message: string; field?: string } | undefined> = signal(undefined);
  private opening = new Map<string, { owner: OwnerFact; cancel?: Cancel; result: Promise<OpenApp | undefined> }>();
  /** Cancels an app's outstanding calls when its tab closes or reloads. */
  private calls = new Map<string, { cancel: Cancel; count: number }>();

  readonly links: AppLinkResolutions;

  constructor(private readonly ops: Operations, private readonly data: ShellboyData) {
    this.links = new AppLinkResolutions(ops, data);
    this.catalogue = new PageRun(data, page => page.cursor ?? "", "App catalogue continuation did not advance");
  }

  leaveCatalogue(): void {
    this.catalogue.close();
    this.scope.value = undefined;
  }

  ensure(thread: string | undefined, owner: ReturnType<ShellboyData["owner"]["peek"]>): void {
    const current = this.scope.peek();
    if (current && current.thread === thread && current.owner === owner) return;
    this.leaveCatalogue();
    this.scope.value = { thread, owner };
    this.catalogue.observe(thread ?? (notify => {
      const unsubscribe = this.data.listHint.subscribe(notify);
      return { close: unsubscribe };
    }), async (cursor, cancel, lease, refresh) => {
      if (refresh) this.data.reads.invalidate(thread ?? LIST_READ_SCOPE);
      const out = await this.ops.appsList(thread, cursor, { retain: { scope: thread ?? LIST_READ_SCOPE, lease }, cancel });
      return out.ok ? { ok: true, value: { page: { items: [{ ...out.value, cursor }], next_cursor: out.value.next } } } : out;
    });
  }

  refresh(thread: string): Promise<void> {
    const list = this.list.peek();
    if (list.thread !== thread || !list.canRefresh) return Promise.resolve();
    return this.catalogue.refresh();
  }

  more(): Promise<void> { return this.list.peek().canShowMore ? this.catalogue.more() : Promise.resolve(); }

  readonly launch = signal<AppLaunchState>();
  private launchScope?: { cancel: Cancel; name: string; query: string | undefined; malformed: boolean; owner: ReturnType<ShellboyData["owner"]["peek"]>; activate(tab: OpenApp): void };

  leaveLaunch(): void {
    this.launchScope?.cancel.cancel();
    this.launchScope = undefined;
    this.launch.value = undefined;
  }

  showLaunch(name: string, query: string | undefined, malformed: boolean, activate: (tab: OpenApp) => void): void {
    const owner = this.data.owner.peek();
    const previous = this.launchScope;
    if (previous?.name === name && previous.query === query && previous.malformed === malformed && previous.owner === owner) return;
    this.leaveLaunch();
    const scope = { cancel: new Cancel(), name, query, malformed, owner, activate };
    this.launchScope = scope;
    const parsed = parseLaunchQuery(query ?? "");
    this.launch.value = { name, draft: parsed.ok ? parsed.values : {}, busy: true };
    if (query !== undefined && parsed.ok) void this.runLaunch(scope, query);
    else void this.readLaunchSpec(scope, malformed ? { message: "This bookmark could not be read. Choose launch values below." } : undefined, !malformed);
  }

  editLaunch(key: string, value: string): void {
    const state = this.launch.peek();
    if (state?.spec && !state.busy) this.launch.value = { ...state, draft: { ...state.draft, [key]: value }, error: undefined, field: undefined };
  }

  submitLaunch(): Promise<void> | undefined {
    const scope = this.launchScope;
    const state = this.launch.peek();
    if (!scope || !state?.spec || state.busy) return;
    const keys = state.spec.params.map(param => param.name).filter(key => Object.hasOwn(state.draft, key) && state.draft[key] !== "").sort();
    let query: string;
    try { query = formatLaunchQuery(keys, state.draft); }
    catch { this.launch.value = { ...state, error: "Invalid launch values" }; return; }
    if (!parseLaunchQuery(query).ok) { this.launch.value = { ...state, error: "Launch values are too large for a bookmark" }; return; }
    this.launch.value = { ...state, busy: true, error: undefined, field: undefined };
    return this.runLaunch(scope, query);
  }

  private async readLaunchSpec(scope: NonNullable<AppsModel["launchScope"]>, refusal?: LaunchRefusal, allowDirect = false): Promise<void> {
    const out = await this.ops.appsLaunchSpec(scope.name, { cancel: scope.cancel });
    if (this.launchScope !== scope || this.data.owner.peek() !== scope.owner) return;
    const state = this.launch.peek()!;
    if (!out.ok || out.value.name !== scope.name) {
      this.launch.value = { ...state, busy: false, error: out.ok ? "Invalid app declaration" : out.error.message };
    } else if (allowDirect && !out.value.params.length) {
      this.launch.value = { ...state, spec: out.value };
      await this.runLaunch(scope, "");
    } else this.launch.value = { ...state, busy: false, spec: out.value, error: refusal?.message, field: refusal?.field };
  }

  private async runLaunch(scope: NonNullable<AppsModel["launchScope"]>, query: string): Promise<void> {
    const tab = await this.open(scope.name, query, scope.cancel);
    if (this.launchScope !== scope || this.data.owner.peek() !== scope.owner) return;
    if (tab) {
      this.launch.value = undefined;
      scope.activate(tab);
      return;
    }
    const failed = this.openError.peek();
    const refusal: LaunchRefusal = failed?.name === scope.name && failed.query === query ? failed : { message: "Launch not accepted" };
    const state = this.launch.peek()!;
    if (state.spec) this.launch.value = { ...state, busy: false, error: refusal.message, field: refusal.field };
    else await this.readLaunchSpec(scope, refusal);
  }

  /** An exact admitted launch (including reload) owns its settlement. */
  open(name: string, query?: string, cancel?: Cancel): Promise<OpenApp | undefined> {
    return this.admitOpen(name, query, false, cancel);
  }

  async reload(name: string, query?: string): Promise<void> {
    await this.admitOpen(name, query, true);
  }

  private admitOpen(name: string, query: string | undefined, reload: boolean, cancel?: Cancel): Promise<OpenApp | undefined> {
    const owner = this.data.owner.peek();
    const key = appTabKey(name, query);
    const pending = this.opening.get(key);
    if (pending?.owner === owner && !pending.cancel?.cancelled) return pending.result;
    const tab = this.tabs.peek().find(tab => tab.owner === owner && tab.name === name && tab.query === query);
    if (reload ? !tab : !!tab) return Promise.resolve(tab);
    if (reload) this.cancelCalls(key);
    const result = this.mint(name, query, cancel).then(made => {
      if (!made || owner !== this.data.owner.peek() || cancel?.cancelled) return;
      const tabs = this.tabs.peek();
      if (reload && !tabs.includes(tab!)) return;
      const existing = tabs.find(candidate => candidate.owner === owner && candidate.name === name && candidate.query === made.query);
      if (reload) this.tabs.value = tabs.map(candidate => candidate === tab ? made : candidate);
      else if (!existing) this.tabs.value = [...tabs.filter(candidate => candidate.owner === owner), made];
      this.openError.value = undefined;
      return reload ? made : existing ?? made;
    }).finally(() => {
      if (this.opening.get(key)?.result === result) this.opening.delete(key);
    });
    this.opening.set(key, { owner, cancel, result });
    return result;
  }

  private async mint(name: string, query?: string, cancel?: Cancel): Promise<OpenApp | undefined> {
    const parsed = parseLaunchQuery(query ?? "");
    if (!parsed.ok) return undefined;
    const owner = this.data.owner.peek();
    const out = await this.ops.appsOpen(name, parsed.values, { cancel });
    if (cancel?.cancelled || owner !== this.data.owner.peek()) return undefined;
    if (!out.ok) {
      const details = out.error.kind === "owner" && out.error.code === "invalid_params" ? out.error.details : undefined;
      const field = details && typeof details === "object" && "parameter" in details ? str(details.parameter) : undefined;
      this.openError.value = { name, query, message: out.error.message, field };
      return undefined;
    }
    const url = str(out.value.url);
    if (!url) {
      this.openError.value = { name, query, message: "Studio returned no address" };
      return undefined;
    }
    const raw = out.value.params;
    if (out.value.name !== name || !raw || typeof raw !== "object" || Array.isArray(raw) || Object.entries(raw).some(([key, value]) => !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) || typeof value !== "string")) {
      this.openError.value = { name, query, message: "Studio returned invalid launch values" };
      return undefined;
    }
    const accepted = Object.freeze(Object.fromEntries(Object.entries(raw))) as LaunchValues;
    const canonical = formatLaunchQuery(Object.keys(accepted).sort(), accepted);
    const thread = str(out.value.thread);
    const made: OpenApp = { owner, name, title: str(out.value.title) ?? name, query: canonical || (query !== undefined ? canonical : undefined), params: accepted, url, thread, threadTitle: undefined, threadState: thread ? "ok" : "unbound", errors: [], send: { kind: "idle" } };
    if (thread) {
      const got = await this.ops.threadGet(thread);
      if (got.ok) {
        made.threadTitle = got.value.title;
        if (got.value.archived_at) made.threadState = "archived";
      } else if (got.error.kind === "owner") made.threadState = "missing";
    }
    return !cancel?.cancelled && owner === this.data.owner.peek() ? made : undefined;
  }

  /**
   * One API call from an app's page. The caller matched the message to this tab by its frame, so the page
   * can't speak for another app. The bridge's app API replies with `{ok, result}` or `{ok, error}`.
   */
  async call(name: string, op: string, args: unknown, query?: string): Promise<{ ok: boolean; result?: unknown; error?: unknown }> {
    const key = appTabKey(name, query);
    let state = this.calls.get(key);
    if (!state) {
      state = { cancel: new Cancel(), count: 0 };
      this.calls.set(key, state);
    }
    if (state.count >= MAX_APP_CALLS) return { ok: false, error: { code: "busy", message: "Too many calls are waiting" } };
    state.count++;
    const out = await this.ops.appsCall(name, op, args, { cancel: state.cancel, waits: WAITING_OPS.has(op) });
    state.count--;
    if (out.ok) return out.value as { ok: boolean };
    return { ok: false, error: { code: out.error.kind === "owner" ? out.error.code : out.error.kind, message: out.error.message } };
  }

  private cancelCalls(name: string): void {
    this.calls.get(name)?.cancel.cancel();
    this.calls.delete(name);
  }

  close(name: string, query?: string): void {
    this.cancelCalls(appTabKey(name, query));
    this.tabs.value = this.tabs.peek().filter((t) => t.name !== name || t.query !== query);
  }

  private patch(name: string, change: (t: OpenApp) => OpenApp, query?: string): void {
    this.tabs.value = this.tabs.peek().map((t) => (t.name === name && t.query === query ? change(t) : t));
  }

  report(name: string, error: AppErrorReport, query?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [...t.errors, error].slice(-MAX_APP_ERRORS), send: { kind: "idle" } }), query);
  }

  dismissErrors(name: string, query?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [], send: { kind: "idle" } }), query);
  }

  /** On a person's press, so it's recorded as from them. */
  async sendErrors(name: string, query?: string): Promise<void> {
    const tab = this.tabs.peek().find((t) => t.name === name && t.query === query);
    if (!tab?.thread || tab.errors.length === 0) return;
    this.patch(name, (t) => ({ ...t, send: { kind: "sending" } }), query);
    const out = await this.ops.messageSend({ thread_id: tab.thread, text: errorReportText(tab, tab.errors) });
    this.patch(name, (t) => ({ ...t, ...(out.ok ? { errors: [], send: { kind: "sent" } as const } : { send: { kind: "failed", message: out.error.message } as const }) }), query);
  }
}
