// Apps: the list, the open tabs, and what an app's page reports. Tabs live here, so an app keeps
// running while other views show. Everything an app sends is treated as text from an untrusted page.
import { computed, signal, type Signal } from "@preact/signals-core";
import { peekOwnerScope, scopeInfo, type OwnerScope } from "./owner-connection";
import { Cancel, type Operations, type OpError, type ShellboyData } from "../../data/src";
import type { PageTransport } from "../../data/src/store";
import { LIST_READ_SCOPE } from "../../data/src/read-cache";
import { PageRun, pageContinuationBlock } from "../../data/src/page-run";
import { formatLaunchQuery, parseLaunchQuery, type LaunchValues } from "./app-launch-route";

import type { AppInfo, AppLaunchSpec, AppPage } from "../../data/src/app-catalogue";

export interface AppListState {
  loading: boolean;
  loaded: boolean;
  complete: boolean;
  emptyAllowed: boolean;
  unavailable: boolean;
  /** The Thread these apps were read for. */
  thread: string | undefined;
  apps: AppInfo[];
  /** Core's cursor for the next page of this Thread's artifacts; undefined when all were read. */
  next: string | undefined;
  /** Why the list cannot be read again now: the owner is out of reach, or the list's own read runs. Refresh and Retry. */
  readBlock: "unavailable" | "busy" | undefined;
  /** The lifecycle's own answer for the next page (`pageContinuationBlock`): it also refuses More on an unconfirmed cut. */
  moreBlock: "unavailable" | "busy" | undefined;
  /** The shown rows are the current instance's: loaded, not kept unconfirmed, and readable now (Studio #679). */
  confirmed: boolean;
  error: OpError | undefined;
}

export interface AppErrorReport {
  kind: string;
  message: string;
  where: string | undefined;
}

export type AppSendState = { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string };

type OwnerFact = OwnerScope;
export type AppLinkTarget = { name: string; folderKey: string };
/** The connected owner a link was resolved on; a captured scope. */
export type AppLinkOwner = OwnerScope;
export type AppLinkResolution =
  | { kind: "unique"; owner: AppLinkOwner; target: AppLinkTarget }
  | { kind: "duplicate"; owner: AppLinkOwner; candidates: readonly (AppLinkTarget & { title: string; thread: string })[] }
  | { kind: "disconnected" | "retired" | "missing" }
  | { kind: "failed"; message: string };
type LaunchRefusal = { message: string; field?: string; expiredLink?: boolean };
export type LaunchSettlement = { kind: "accepted"; tab: OpenApp } | { kind: "refused"; refusal: LaunchRefusal } | { kind: "retired" };
const retired: LaunchSettlement = { kind: "retired" };
const refused = (message: string, field?: string): LaunchSettlement => ({ kind: "refused", refusal: { message, field } });
const canonicalQuery = (values: LaunchValues) => formatLaunchQuery(Object.keys(values).sort(), values);

export interface AppLaunchState {
  name: string;
  draft: LaunchValues;
  spec?: AppLaunchSpec;
  busy: boolean;
  /** The shown spec was read by the current instance; only then does Open start the App (Studio #679). */
  confirmed: boolean;
  error?: string;
  field?: string;
}

export interface OpenApp {
  id: number;
  reloading?: boolean;
  launchRefusal?: LaunchRefusal;
  owner: OwnerFact;
  name: string;
  query?: string;
  title: string;
  params: LaunchValues;
  url: string;
  viewerSession?: string;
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

type LaunchAsk = { cancel: Cancel; owner: OwnerScope };
/** The open detail of one App route: kept over a loss and a new instance, asked again once on their return (Studio #679). */
type LaunchScope = { name: string; query: string | undefined; malformed: boolean; activate(tab: OpenApp): void; retire?: () => void; asked: boolean; ask?: LaunchAsk; owed: boolean; stop?: () => void };
const MALFORMED_LAUNCH = "This bookmark could not be read. Choose launch values below.";

export class AppsModel {
  private readonly catalogue: PageRun<CataloguePage>;
  /** The owner-wide catalogue is one kept run for its whole life; a Thread's follows that Thread's owner instance. */
  private scope?: { thread: string | undefined; owner: string | null | undefined };
  readonly list = computed<AppListState>(() => {
    const page = this.catalogue.state.value;
    const thread = page.context?.threadId;
    const busy = page.refreshing || page.loadingMore || (page.loading && !page.loaded);
    return {
      thread, unavailable: page.transportReady === false, emptyAllowed: page.emptyAllowed === true, loaded: !!page.loaded, complete: page.complete === true, loading: !!page.refreshing || (page.loading && !page.loaded),
      get apps() {
        const apps = new Map<string, AppInfo>();
        for (const part of page.items) for (const app of part.apps) if (!apps.has(app.name)) apps.set(app.name, app);
        return [...apps.values()];
      },
      next: page.cursor, error: page.error,
      readBlock: page.transportReady !== true ? "unavailable" : busy ? "busy" : undefined,
      moreBlock: pageContinuationBlock(page),
      confirmed: page.loaded === true && page.stale !== true && page.transportReady === true,
    };
  });
  readonly tabs: Signal<readonly OpenApp[]> = signal([]);
  private nextTabId = 0;
  private opening = new Map<string, { owner: OwnerFact; cancel?: Cancel }>();
  /** Cancels an app's outstanding calls when its tab closes or reloads. */
  private calls = new Map<string, { cancel: Cancel; count: number }>();


  constructor(private readonly ops: Operations, private readonly data: ShellboyData) {
    this.catalogue = new PageRun(data, page => page.cursor ?? "", "App catalogue continuation did not advance",
      undefined, pages => pages.every(page => page.apps.length === 0));
  }

  leaveCatalogue(): void {
    this.catalogue.close();
    this.scope = undefined;
  }

  ensure(thread: string | undefined, owner: string | null | undefined): void {
    const current = this.scope;
    // The owner-wide run is kept: a loss, a new instance and a move are its boundary's to settle (Studio #668, #679).
    const key = thread === undefined ? undefined : owner;
    if (current && current.thread === thread && current.owner === key) return;
    this.scope = { thread, owner: key };
    const context = thread === undefined ? undefined : this.data.threadContext(thread);
    this.catalogue.observe(context ?? (notify => {
      const unsubscribe = this.data.listHint.subscribe(notify);
      return { close: unsubscribe };
    }), async (cursor, cancel, lease) => {
      const out = await this.ops.appsList(context, cursor, { retain: { scope: thread ?? LIST_READ_SCOPE, lease }, cancel });
      return out.ok ? { ok: true, value: { page: { items: [{ ...out.value, cursor }], next_cursor: out.value.next } } } : out;
    }, { keep: thread === undefined });
  }

  /** A card opens only a row the current instance has confirmed (Studio #679); the card shows this same answer. */
  admits(name: string): boolean {
    const list = this.list.peek();
    return list.confirmed && list.apps.some(app => app.name === name);
  }

  /** Exact layout admission follows the same Thread catalogue invalidation as the paged view. */
  watchCatalogue(thread: string, notify: () => void) {
    return this.data.watchHints(thread, kind => { if (kind === "data") notify(); });
  }

  refresh(): Promise<void> {
    return this.list.peek().readBlock === undefined ? this.catalogue.refresh() : Promise.resolve();
  }

  /** The lifecycle refuses More on an unconfirmed cut itself; this only spares a request it would refuse. */
  more(): Promise<void> { const list = this.list.peek(); return list.next !== undefined && list.moreBlock === undefined ? this.catalogue.more() : Promise.resolve(); }

  readonly launch = signal<AppLaunchState>();
  private launchScope?: LaunchScope;

  leaveLaunch(): void {
    const scope = this.launchScope;
    this.launchScope = undefined;
    scope?.ask?.cancel.cancel();
    scope?.stop?.();
    this.launch.value = undefined;
  }

  /**
   * The open detail of an App route. It follows the owner's transport, not the connection: a loss cancels its ask and
   * keeps the spec and the draft; a return or a new instance asks once again; another data directory drops both first.
   * With `retire`, the launch belongs to the owner it first asked instead: any later change of that owner ends it and
   * calls `retire` (the standalone page stops rather than reopening on a successor).
   */
  showLaunch(name: string, query: string | undefined, malformed: boolean, activate: (tab: OpenApp) => void, retire?: () => void): void {
    const previous = this.launchScope;
    if (previous?.name === name && previous.query === query && previous.malformed === malformed && previous.retire === retire) return;
    this.leaveLaunch();
    const scope: LaunchScope = { name, query, malformed, activate, retire, asked: false, owed: false };
    this.launchScope = scope;
    this.launch.value = this.freshLaunch(scope);
    let binding = true;
    const stop = this.data.observePageTransport(event => {
      if (this.launchScope !== scope) return;
      if (binding) {
        binding = false;
        if (event === "unavailable") scope.owed = true;
        else void this.startLaunch(scope);
      } else this.followLaunch(scope, event);
    });
    if (this.launchScope === scope) scope.stop = stop;
    else stop();
  }

  private freshLaunch(scope: LaunchScope): AppLaunchState {
    const parsed = parseLaunchQuery(scope.query ?? "");
    return { name: scope.name, draft: parsed.ok ? parsed.values : {}, busy: true, confirmed: false };
  }

  private followLaunch(scope: LaunchScope, event: PageTransport): void {
    if (scope.retire && scope.asked) {
      this.leaveLaunch();
      scope.retire();
      return;
    }
    const state = this.launch.peek();
    if (event === "unavailable") {
      scope.ask?.cancel.cancel();
      scope.ask = undefined;
      scope.owed = true;
      if (state) this.launch.value = { ...state, busy: false, confirmed: false };
      return;
    }
    // The same instance again with nothing open: the shown detail stays as it was confirmed.
    if (event === "returned" && !scope.owed && !scope.ask) return;
    scope.ask?.cancel.cancel();
    scope.ask = undefined;
    scope.owed = false;
    if (event === "owner-moved" || !state) {
      // Another data directory's App is another App: its spec and draft go before anything is asked.
      if (event === "owner-moved") this.launch.value = this.freshLaunch(scope);
      void this.startLaunch(scope);
    } else if (state.spec) {
      this.launch.value = { ...state, busy: false, confirmed: false };
      void this.ask(scope, ask => this.readLaunchSpec(scope, ask));
    } else {
      this.launch.value = { ...state, busy: true, confirmed: false };
      void this.startLaunch(scope);
    }
  }

  private startLaunch(scope: LaunchScope): Promise<void> {
    const parsed = parseLaunchQuery(scope.query ?? "");
    return this.ask(scope, ask => scope.query !== undefined && parsed.ok ? this.runLaunch(scope, ask, parsed.values)
      : this.readLaunchSpec(scope, ask, scope.malformed ? { message: MALFORMED_LAUNCH } : undefined, !scope.malformed));
  }

  private ask(scope: LaunchScope, run: (ask: LaunchAsk) => Promise<void>): Promise<void> {
    scope.ask?.cancel.cancel();
    const ask = { cancel: new Cancel(), owner: peekOwnerScope(this.data) };
    scope.ask = ask;
    scope.asked = true;
    return run(ask).finally(() => { if (scope.ask === ask) scope.ask = undefined; });
  }

  /** The answer belongs to the detail still shown, asked of the owner still current. */
  private current(scope: LaunchScope, ask: LaunchAsk): boolean {
    return this.launchScope === scope && scope.ask === ask && !ask.cancel.cancelled && peekOwnerScope(this.data) === ask.owner;
  }

  editLaunch(key: string, value: string): void {
    const state = this.launch.peek();
    if (state?.spec && !state.busy) this.launch.value = { ...state, draft: { ...state.draft, [key]: value }, error: undefined, field: undefined };
  }

  /** Refused until the current instance has read this App's spec: a kept detail starts nothing (Studio #679). */
  submitLaunch(): Promise<void> | undefined {
    const scope = this.launchScope;
    const state = this.launch.peek();
    if (!scope || !state?.spec || state.busy || !state.confirmed) return;
    const keys = state.spec.params.map(param => param.name).filter(key => Object.hasOwn(state.draft, key) && state.draft[key] !== "").sort();
    const values = Object.fromEntries(keys.map(key => [key, state.draft[key]!]));
    this.launch.value = { ...state, busy: true, error: undefined, field: undefined };
    return this.ask(scope, ask => this.runLaunch(scope, ask, values));
  }

  private async readLaunchSpec(scope: LaunchScope, ask: LaunchAsk, refusal?: LaunchRefusal, allowDirect = false): Promise<void> {
    const out = await this.ops.appsLaunchSpec(scope.name, { cancel: ask.cancel });
    if (!this.current(scope, ask)) return;
    const state = this.launch.peek()!;
    if (!out.ok || out.value.name !== scope.name) {
      this.launch.value = { ...state, busy: false, confirmed: false, error: out.ok ? "Invalid app declaration" : out.error.message };
    } else if (allowDirect && !out.value.params.length) {
      this.launch.value = { ...state, spec: out.value, confirmed: true };
      await this.runLaunch(scope, ask, {});
    } else this.launch.value = { ...state, busy: false, spec: out.value, confirmed: true, error: refusal?.message, field: refusal?.field };
  }

  private async runLaunch(scope: LaunchScope, ask: LaunchAsk, values: LaunchValues): Promise<void> {
    const result = await this.admitOpen(scope.name, values, ask.cancel);
    if (!this.current(scope, ask)) return;
    if (result.kind === "accepted") {
      this.launch.value = undefined;
      scope.activate(result.tab);
    } else if (result.kind === "refused") {
      const state = this.launch.peek()!;
      if (state.spec) this.launch.value = { ...state, busy: false, error: result.refusal.message, field: result.refusal.field };
      else await this.readLaunchSpec(scope, ask, result.refusal);
    } else if (this.launch.peek()) this.launch.value = { ...this.launch.peek()!, busy: false };
  }

  async resolveLink(folder: string, cancel: Cancel): Promise<AppLinkResolution> {
    const owner = peekOwnerScope(this.data);
    const instance = scopeInfo(owner)?.instance_id;
    if (!instance) return { kind: "disconnected" } as const;
    const out = await this.ops.appsResolveLink(folder, { cancel, selectedInstance: instance });
    if (cancel.cancelled || owner !== peekOwnerScope(this.data)) return { kind: "retired" } as const;
    if (out.ok) {
      const name = str(out.value.name);
      const folderKey = str(out.value.folder_key);
      return name && folderKey ? { kind: "unique", owner, target: { name, folderKey } } as const : { kind: "failed", message: "Invalid app resolution" } as const;
    }
    if (out.error.kind === "owner" && out.error.code === "unknown_app") return { kind: "missing" } as const;
    if (out.error.kind === "owner" && out.error.code === "duplicate_app") {
      const details = out.error.details;
      const rows = details && typeof details === "object" && "candidates" in details ? details.candidates : undefined;
      if (Array.isArray(rows)) {
        const candidates = rows.flatMap(row => row && typeof row.name === "string" && typeof row.title === "string" && typeof row.thread === "string" && typeof row.folder_key === "string" && row.folder_key.length > 0
          ? [{ name: row.name as string, title: row.title as string, thread: row.thread as string, folderKey: row.folder_key as string }] : []);
        if (candidates.length > 1 && candidates.length === rows.length) return { kind: "duplicate", owner, candidates } as const;
      }
    }
    return { kind: "failed", message: out.error.message } as const;
  }

  openResolvedLink(owner: AppLinkOwner, target: AppLinkTarget, values: LaunchValues, cancel: Cancel): Promise<LaunchSettlement> {
    const instance = scopeInfo(owner)?.instance_id;
    return instance && owner === peekOwnerScope(this.data) && !cancel.cancelled
      ? this.admitOpen(target.name, values, cancel, { instance, folderKey: target.folderKey }) : Promise.resolve(retired);
  }

  open(name: string, query?: string): Promise<LaunchSettlement> {
    const parsed = parseLaunchQuery(query ?? "");
    return parsed.ok ? this.admitOpen(name, parsed.values) : Promise.resolve(refused("Invalid launch values"));
  }

  async reload(id: number): Promise<LaunchSettlement> {
    const owner = peekOwnerScope(this.data);
    const tab = this.tabs.peek().find(candidate => candidate.id === id && candidate.owner === owner);
    if (!tab || tab.reloading) return retired;
    this.tabs.value = this.tabs.peek().map(candidate => candidate.id === id ? { ...candidate, reloading: true } : candidate);
    const settled = await this.mint(owner, tab.name, tab.params, undefined, id);
    if (owner !== peekOwnerScope(this.data) || !this.tabs.peek().some(candidate => candidate.id === id)) {
      if (settled.kind === "accepted") this.retireViewer(settled.tab);
      return retired;
    }
    if (settled.kind === "accepted") {
      this.cancelCalls(appTabKey(tab.name, tab.query));
      this.retireViewer(tab);
    }
    this.tabs.value = this.tabs.peek().map(candidate => candidate.id !== id ? candidate : settled.kind === "accepted"
      ? settled.tab : { ...candidate, reloading: false, launchRefusal: settled.kind === "refused" ? settled.refusal : undefined });
    return settled;
  }

  private async admitOpen(name: string, values: LaunchValues, cancel?: Cancel, portable?: { instance: string; folderKey: string }): Promise<LaunchSettlement> {
    const owner = peekOwnerScope(this.data);
    let query: string;
    try { query = canonicalQuery(values); }
    catch { return refused("Invalid launch values"); }
    if (query.length > 4096) return refused("Launch values are too large for a bookmark");
    const find = (query: string) => this.tabs.peek().find(tab => tab.owner === owner && tab.name === name && tab.query === query);
    const tab = find(query);
    if (tab && !portable) return { kind: "accepted", tab };
    const key = appTabKey(name, query);
    const pending = this.opening.get(key);
    if (pending?.owner === owner && !pending.cancel?.cancelled) return retired;
    const admission = { owner, cancel };
    this.opening.set(key, admission);
    try {
      if (portable && tab) {
        const checked = await this.ops.appsOpen(name, values, { cancel, selectedInstance: portable.instance }, { ...portable, focusOnly: true });
        if (owner !== peekOwnerScope(this.data) || cancel?.cancelled) return retired;
        if (!checked.ok) return this.launchFailure(checked.error);
        if (checked.value.name !== name || checked.value.folder_key !== portable.folderKey) return refused("Studio returned invalid folder validation");
        const existing = find(query);
        return existing?.id === tab.id ? { kind: "accepted", tab: existing } : retired;
      }
      const settled = await this.mint(owner, name, values, cancel, ++this.nextTabId, portable);
      if (owner !== peekOwnerScope(this.data) || cancel?.cancelled) return retired;
      if (settled.kind !== "accepted") return settled;
      const existing = find(settled.tab.query ?? "");
      if (existing) return { kind: "accepted", tab: existing };
      this.tabs.value = [...this.tabs.peek().filter(tab => tab.owner === owner), settled.tab];
      return settled;
    } finally {
      if (this.opening.get(key) === admission) this.opening.delete(key);
    }
  }

  private launchFailure(error: import("../../data/src").OpError): LaunchSettlement {
    if (error.kind === "owner" && error.code === "app_link_expired") return { kind: "refused", refusal: { message: error.message, expiredLink: true } };
    const details = error.kind === "owner" && error.code === "invalid_params" ? error.details : undefined;
    const field = details && typeof details === "object" && "parameter" in details ? str(details.parameter) : undefined;
    return refused(error.message, field);
  }

  private async mint(owner: OwnerFact, name: string, values: LaunchValues, cancel: Cancel | undefined, id: number, portable?: { instance: string; folderKey: string }): Promise<LaunchSettlement> {
    const out = await (portable ? this.ops.appsOpen(name, values, { cancel, selectedInstance: portable.instance }, portable)
      : this.ops.appsOpen(name, values, { cancel }));
    if (cancel?.cancelled || owner !== peekOwnerScope(this.data)) return retired;
    if (!out.ok) return this.launchFailure(out.error);
    const url = str(out.value.url);
    if (!url) return refused("Studio returned no address");
    const raw = out.value.params;
    if (out.value.name !== name || !raw || typeof raw !== "object" || Array.isArray(raw) || Object.entries(raw).some(([key, value]) => !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) || typeof value !== "string")) return refused("Studio returned invalid launch values");
    const accepted = Object.freeze(Object.fromEntries(Object.entries(raw))) as LaunchValues;
    const query = canonicalQuery(accepted);
    const thread = str(out.value.thread);
    const made: OpenApp = { id, owner, name, title: str(out.value.title) ?? name, query, params: accepted, url, viewerSession: str(out.value.viewer_session), thread, threadTitle: undefined, threadState: thread ? "ok" : "unbound", errors: [], send: { kind: "idle" } };
    if (thread) {
      const got = await this.data.operations.threadGet(this.data.threadContext(thread));
      if (got.ok) {
        made.threadTitle = got.value.title;
        if (got.value.archived_at) made.threadState = "archived";
      } else if (got.error.kind === "owner") made.threadState = "missing";
    }
    return !cancel?.cancelled && owner === peekOwnerScope(this.data) ? { kind: "accepted", tab: made } : retired;
  }

  /**
   * One API call from an app's page. The caller matched the message to this tab by its frame, so the page
   * can't speak for another app. The bridge's app API replies with `{ok, result}` or `{ok, error}`.
   */
  async call(name: string, op: string, args: unknown, query?: string): Promise<{ ok: boolean; result?: unknown; error?: unknown }> {
    if (op === "file.retire") return { ok: false, error: { code: "unknown_call", message: "Unknown app call" } };
    const key = appTabKey(name, query);
    let state = this.calls.get(key);
    if (!state) {
      state = { cancel: new Cancel(), count: 0 };
      this.calls.set(key, state);
    }
    if (state.count >= MAX_APP_CALLS) return { ok: false, error: { code: "busy", message: "Too many calls are waiting" } };
    let session: string | undefined;
    let selectedInstance: string | undefined;
    if (op === "file.read") {
      const tab = this.tabs.peek().find(tab => appTabKey(tab.name, tab.query) === key);
      const owner = peekOwnerScope(this.data);
      selectedInstance = tab?.owner === owner ? scopeInfo(owner)?.instance_id ?? undefined : undefined;
      session = tab?.viewerSession;
      if (!session || !selectedInstance) return { ok: false, error: { code: "file_unavailable", message: "Viewer launch is no longer current" } };
    }
    state.count++;
    const out = await this.ops.appsCall(name, op, args, { cancel: state.cancel, waits: WAITING_OPS.has(op), selectedInstance }, session);
    state.count--;
    if (out.ok) return out.value as { ok: boolean };
    return { ok: false, error: { code: out.error.kind === "owner" ? out.error.code : out.error.kind, message: out.error.message } };
  }

  private retireViewer(tab: OpenApp): void {
    const owner = peekOwnerScope(this.data);
    const instance = scopeInfo(owner)?.instance_id;
    if (tab?.viewerSession && tab.owner === owner && instance) {
      void this.ops.appsCall(tab.name, "file.retire", {}, { selectedInstance: instance }, tab.viewerSession);
    }
  }

  private cancelCalls(name: string): void {
    this.calls.get(name)?.cancel.cancel();
    this.calls.delete(name);
  }

  close(name: string, query?: string): void {
    const key = appTabKey(name, query);
    this.cancelCalls(key);
    const tab = this.tabs.peek().find(candidate => appTabKey(candidate.name, candidate.query) === key);
    if (tab) this.retireViewer(tab);
    this.tabs.value = this.tabs.peek().filter((t) => t.name !== name || t.query !== (query ?? ""));
  }

  private patch(name: string, change: (t: OpenApp) => OpenApp, query?: string): void {
    this.tabs.value = this.tabs.peek().map((t) => (t.name === name && t.query === (query ?? "") ? change(t) : t));
  }

  report(name: string, error: AppErrorReport, query?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [...t.errors, error].slice(-MAX_APP_ERRORS), send: { kind: "idle" } }), query);
  }

  dismissErrors(name: string, query?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [], send: { kind: "idle" } }), query);
  }

  /** On a person's press, so it's recorded as from them. */
  async sendErrors(name: string, query?: string): Promise<void> {
    const tab = this.tabs.peek().find((t) => t.name === name && t.query === (query ?? ""));
    if (!tab?.thread || tab.errors.length === 0) return;
    this.patch(name, (t) => ({ ...t, send: { kind: "sending" } }), query);
    const out = await this.ops.messageSend({ thread_id: tab.thread, text: errorReportText(tab, tab.errors) });
    this.patch(name, (t) => ({ ...t, ...(out.ok ? { errors: [], send: { kind: "sent" } as const } : { send: { kind: "failed", message: out.error.message } as const }) }), query);
  }
}
