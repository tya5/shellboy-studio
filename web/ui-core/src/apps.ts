import type { ThreadAttention } from "./threads";
import { refusalGeneral, refusalWords } from "./refusal-words";
import type { Translate as RefusalTranslate } from "./i18n";
// Apps: the list, the open tabs, and what an app's page reports. Tabs live here, so an app keeps
// running while other views show. Everything an app sends is treated as text from an untrusted page.
import { batch, computed, effect, signal, untracked, type Signal } from "@preact/signals-core";
import { peekOwnerScope, recordInfo, scopeInfo, type OwnerScope } from "./owner-connection";
import { lostConnection } from "../../data/src/errors";
import { Cancel, type Operations, type OpError, type ShellboyData } from "../../data/src";
import { followTransport, initialLifecycle, readActivity, ReadLifecycle, type Lifecycle, type ReadResult, type Request } from "../../data/src/read-lifecycle";
import { readFailed } from "./accepted-page";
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
const launchEnded = { ok: false, error: { code: "app_ended", message: "This App's launch has ended. Reopen the App." } };
const refused = (message: string, field?: string): LaunchSettlement => ({ kind: "refused", refusal: { message, field } });
const canonicalQuery = (values: LaunchValues) => formatLaunchQuery(Object.keys(values).sort(), values);

export interface AppLaunchState {
  name: string;
  /** With `name`, the address asked: its launch values, or the text of an unreadable one. */
  query: string | undefined;
  /** Open refused the address's own values: the pane says why, and Retry asks the same again. */
  refused?: string;
  draft: LaunchValues;
  /** The App's declared launch values, shown in the sheet: the spec read's last accepted cut. */
  spec?: AppLaunchSpec;
  /** The Open action is pending: the only busy the action has. */
  opening: boolean;
  /** The spec read runs: the lifecycle's own activity. */
  reading: boolean;
  /** The current instance confirmed the shown spec: only then does Open start the App (Studio #679). */
  confirmed: boolean;
  error?: string;
  /** `error` is the spec read's refusal, which Retry asks again; an Open's refusal has none: the person presses Open again. */
  readFailed: boolean;
  field?: string;
}

export interface OpenApp {
  id: number;
  reloading?: boolean;
  launchRefusal?: LaunchRefusal;
  /** Studio's last word on the launch, when it is not that it stands: the page stays, and the person's Reopen asks for a new one. */
  launch?: "ended" | "unconfirmed";
  name: string;
  query?: string;
  title: string;
  params: LaunchValues;
  /** The launch values in the words of the form, from the declaration that accepted them. */
  labels: readonly string[];
  url: string;
  /** The launch's file session, which Studio serves until it is retired. */
  session: string;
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

/** An open App's name: its title, and the launch values the person chose. */
export const appTabName = (tab: Pick<OpenApp, "title" | "labels">): string => tab.labels.length ? `${tab.title}: ${tab.labels.join(", ")}` : tab.title;

export const appTabKey = (name: string, query?: string): string => `${name}\0${query ?? ""}`;

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** A file's address holds the app's file session, which has no place in a message to a Thread. */
const withoutSession = (text: string): string => text.replace(/https?:\/\/[^\s/]+\/a\/[0-9a-f]{32}\//g, "");

export type AppScreen = { state: "none" } | { state: "opening"; thread_id?: string }
  | { state: "unavailable"; thread_id: string }
  | { state: "ready"; thread_id: string; title: string; status?: NonNullable<ThreadAttention["status"]>;
      attention?: NonNullable<ThreadAttention["attention"]>; awaiting?: NonNullable<ThreadAttention["awaiting"]> };

/** A message from an app's page. Anything else is ignored. */
export function readAppMessage(data: unknown): { type: "ready" } | { type: "screen" } | { type: "call"; id: number; op: string; args: unknown } | ({ type: "error" } & AppErrorReport) | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const o = data as Record<string, unknown>;
  if (o.shellboy !== true) return undefined;
  if (o.type === "ready" || o.type === "screen") return { type: o.type };
  if (o.type === "call" && typeof o.id === "number" && typeof o.op === "string") return { type: "call", id: o.id, op: o.op, args: o.args ?? {} };
  if (o.type === "error" && typeof o.message === "string") return { type: "error", kind: str(o.kind)?.slice(0, 40) ?? "script", message: withoutSession(o.message).slice(0, 2000), where: str(o.where) === undefined ? undefined : withoutSession(o.where as string).slice(0, 400) };
  return undefined;
}

export function errorReportText(app: Pick<OpenApp, "name" | "title">, errors: readonly AppErrorReport[]): string {
  return formatErrorReport(app, errors).text;
}

function formatErrorReport(app: Pick<OpenApp, "name" | "title">, errors: readonly AppErrorReport[]) {
  const heading = `The app ${app.title} (artifact ${app.name}) reported errors. Please look into them:`;
  const lines = [heading];
  const carried = new Set<AppErrorReport>();
  let length = heading.length;
  for (const error of errors) {
    const line = `- ${error.kind}: ${error.message}${error.where ? ` (${error.where})` : ""}`;
    if (length + 1 + line.length > MAX_REPORT_CHARS) break;
    length += 1 + line.length;
    lines.push(line);
    carried.add(error);
  }
  return { text: carried.size ? lines.join("\n") : "", carried };
}

type CataloguePage = AppPage & { cursor: string | undefined };

/** One App route's detail: its spec read lives on `AppsModel`'s lifecycle; its Open actions end with `cancel`. */
type LaunchScope = { name: string; query: string | undefined; malformed: boolean; activate(tab: OpenApp): void; admit?: () => boolean; cancel: Cancel; stop?: () => void };
/**
 * What the route wants of its App, outside the read: its `spec`, to open it at once when it declares no launch values;
 * its launch `sheet`, with the draft; or the App open with these values, for each owner lifetime. `opening` is the
 * pending Open action and the owner it asked.
 */
type LaunchView = { draft: LaunchValues; wants: "spec" | "sheet" | { open: LaunchValues }; opening?: { owner: OwnerScope }; refusal?: LaunchRefusal };
const MALFORMED_LAUNCH = "This bookmark could not be read. Choose launch values.";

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

  constructor(private readonly ops: Operations, private readonly data: ShellboyData, private readonly translate: () => RefusalTranslate) {
    this.catalogue = new PageRun(data, page => page.cursor ?? "", "App catalogue continuation did not advance",
      undefined, pages => pages.every(page => page.apps.length === 0));
    data.observePageTransport(event => {
      if (event === "owner-replaced") this.cancelAllCalls();
      // Another data directory is another Studio process, so no old session is left to end.
      if (event === "owner-moved") this.end();
    });
    data.ownerConnection.subscribe(connection => { if (connection) void this.confirmLaunches(connection.serial); });
  }

  /** Another data directory, or the person signed out: no page of the earlier session stays. */
  end(): void {
    this.cancelAllCalls();
    this.tabs.value = [];
  }

  private readonly launchCheck = signal<number | undefined>(undefined);

  private async awaitStanding(session: string, after: number | undefined, cancel: Cancel) {
    let stopWatching = () => {}, stopCancel = () => {};
    try {
      return await new Promise<number | undefined>(resolve => {
        stopWatching = effect(() => {
          const tab = this.tabs.value.find(tab => tab.session === session);
          if (!tab || tab.launch === "ended") return resolve(undefined);
          const checked = this.launchCheck.value;
          if (checked !== undefined && checked !== after && tab.launch !== "unconfirmed"
            && this.data.ownerConnection.value?.serial === checked && this.data.availability.value === "connected") resolve(checked);
        });
        stopCancel = cancel.add(() => resolve(undefined));
      });
    } finally { stopWatching(); stopCancel(); }
  }

  /**
   * Only Studio knows which launches still stand, so each confirmed connection asks it once, for the pages kept over
   * the gap. Only the current connection's check counts; one that fails leaves its launches unconfirmed.
   */
  private async confirmLaunches(serial: number): Promise<void> {
    const shown = this.tabs.peek().filter(tab => tab.launch !== "ended").map(tab => tab.session);
    if (!shown.length) return;
    let standing: readonly unknown[] | undefined;
    // A resync retires the read, not its answer.
    await this.ops.appsLaunches(shown, { onFreshValue: value => { standing = value as readonly unknown[]; } });
    if (this.data.ownerConnection.peek()?.serial !== serial || this.data.availability.peek() !== "connected") return;
    batch(() => {
      this.settleLaunches(shown, session => !standing ? "unconfirmed" : standing.includes(session) ? undefined : "ended");
      this.launchCheck.value = serial;
    });
  }

  /** An ended launch stays ended, whichever answer comes last: only Reopen makes another. */
  private settleLaunches(asked: readonly string[], launch: (session: string) => OpenApp["launch"]): void {
    this.tabs.value = this.tabs.peek().map(tab => asked.includes(tab.session) && tab.launch !== "ended" ? { ...tab, launch: launch(tab.session) } : tab);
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

  private launchScope?: LaunchScope;
  private readonly launchView = signal<{ scope: LaunchScope; view: LaunchView }>();
  /** The detail's spec read: kept over a loss and a new instance, dropped by a move, on the #668 boundary (Studio #679). */
  private readonly specLife = signal<Lifecycle<AppLaunchSpec>>(initialLifecycle());
  private readonly specReads = new ReadLifecycle<AppLaunchSpec>(life => { this.specLife.value = life; });
  readonly launch = computed<AppLaunchState | undefined>(() => {
    const shown = this.launchView.value;
    if (!shown) return undefined;
    const { view } = shown, life = this.specLife.value;
    const failure = life.failure?.error;
    const spec = view.wants === "sheet" ? life.cut?.value : undefined;
    const refused = typeof view.wants === "object" ? view.refusal?.message : undefined;
    return { name: shown.scope.name, query: shown.scope.query, ...(refused !== undefined && { refused }), draft: view.draft, spec,
      opening: view.opening !== undefined, reading: readActivity(life, () => false).loading,
      confirmed: !!life.cut && !life.cut.unconfirmed && life.mode.readiness === "ready" && !failure,
      // An Open's refusal belongs to the form it refused, so it comes with the form.
      error: failure ? refusalWords(this.translate(), "read", failure) : spec && view.refusal?.message, readFailed: failure !== undefined, field: failure ? undefined : view.refusal?.field };
  });

  /** Ends the launch, or only the one of this address. */
  leaveLaunch(name?: string, query?: string): void {
    const scope = this.launchScope;
    if (name !== undefined && (scope?.name !== name || scope.query !== query)) return;
    this.launchScope = undefined;
    scope?.cancel.cancel();
    if (scope) this.endSpec(scope);
    this.launchView.value = undefined;
  }

  /**
   * The open detail of an App route, asked again for each owner lifetime; a new route is a new scope. `admit`: asked at
   * the answer, before a new tab is published; false ends the session the answer made.
   */
  showLaunch(name: string, query: string | undefined, malformed: boolean, activate: (tab: OpenApp) => void, admit?: () => boolean): void {
    const previous = this.launchScope;
    if (previous?.name !== name || previous.query !== query || previous.malformed !== malformed) {
      this.leaveLaunch();
      const scope: LaunchScope = { name, query, malformed, activate, admit, cancel: new Cancel() };
      this.launchScope = scope;
      const view = this.firstView(scope);
      this.launchView.value = { scope, view };
      if (typeof view.wants === "string") this.demandSpec(scope);
    }
    const scope = this.launchScope!, view = this.launchView.peek()!.view;
    if (typeof view.wants === "string" || this.data.availability.peek() !== "connected") return;
    if (view.opening?.owner !== peekOwnerScope(this.data)) void this.openLaunch(scope, view.wants.open);
  }

  private firstView(scope: LaunchScope): LaunchView {
    const parsed = parseLaunchQuery(scope.query ?? "");
    const draft = parsed.ok ? parsed.values : {};
    if (scope.malformed) return { draft, wants: "sheet", refusal: { message: MALFORMED_LAUNCH } };
    return { draft, wants: scope.query !== undefined && parsed.ok ? { open: parsed.values } : "spec" };
  }

  /** Binds the route's spec read, once: the transport's own answer to this subscription starts it. */
  private demandSpec(scope: LaunchScope): void {
    if (scope.stop) return;
    this.specReads.dispatch({ type: "demand", newScope: true, available: false, request: this.specRequest(scope) });
    scope.stop = this.data.observePageTransport(event => {
      if (this.launchScope !== scope) return;
      // Another data directory's App is another App: the route starts over, its draft too, before anything is asked.
      if (event === "owner-moved") this.launchView.value = { scope, view: this.firstView(scope) };
      this.specReads.dispatch(followTransport(event, this.specRequest(scope), { keep: true, unconfirmOnLoss: true }));
    });
  }

  private specRequest(scope: LaunchScope): Request<AppLaunchSpec> {
    return { intent: "reconcile", execute: cancel => this.readSpec(scope, cancel), done: spec => { if (spec) this.specAccepted(scope, spec); } };
  }

  /** The sheet's Retry after a refused spec read: the same read again. The draft and the refusal stay until it is accepted. */
  retrySpec(): void {
    if (this.launchScope) this.specReads.dispatch({ type: "demand", request: { ...this.specRequest(this.launchScope), action: "retry" } });
  }

  private async readSpec(scope: LaunchScope, cancel: Cancel): Promise<ReadResult<AppLaunchSpec>> {
    const out = await this.ops.appsLaunchSpec(scope.name, { cancel });
    if (cancel.cancelled) return { kind: "cancelled" };
    // A read the connection ended is no result: the cut stays and the transport's next ready asks again (#668).
    if (!out.ok) return readFailed(out.error) ? { kind: "failed", error: out.error } : { kind: "cancelled" };
    if (out.value.name !== scope.name) return { kind: "failed", error: { kind: "invalid_response", diagnosticText: "Invalid app declaration" } };
    return { kind: "accepted", value: out.value, depth: 1, complete: true, leases: [], replace: "all" };
  }

  /** The route needs no spec now: an App it opens has no read, and so no failure to show over it. */
  private endSpec(scope: LaunchScope): void {
    scope.stop?.();
    scope.stop = undefined;
    this.specReads.dispatch({ type: "retire" });
  }

  /** The route wanted the spec: an App without launch values opens at once, any other shows its sheet. */
  private specAccepted(scope: LaunchScope, spec: AppLaunchSpec): void {
    if (this.launchScope !== scope || this.launchView.peek()?.view.wants !== "spec") return;
    if (spec.params.length) this.patchLaunch(scope, view => ({ ...view, wants: "sheet" }));
    else {
      this.patchLaunch(scope, view => ({ ...view, wants: { open: {} } }));
      this.endSpec(scope);
      void this.openLaunch(scope, {});
    }
  }

  private patchLaunch(scope: LaunchScope, change: (view: LaunchView) => LaunchView): void {
    const shown = this.launchView.peek();
    if (shown?.scope === scope) this.launchView.value = { scope, view: change(shown.view) };
  }

  /** The Open action, outside the read: it asks the owner itself, and only its own pending state is busy. */
  private async openLaunch(scope: LaunchScope, values: LaunchValues): Promise<void> {
    const opening = { owner: peekOwnerScope(this.data) };
    this.patchLaunch(scope, view => ({ ...view, opening, refusal: undefined }));
    const result = await this.admitOpen(scope.name, values, scope.cancel, undefined, scope.admit);
    // A later owner's Open, or the route starting over, has taken this one's place.
    if (this.launchScope !== scope || this.launchView.peek()?.view.opening !== opening) return;
    if (result.kind === "accepted") {
      this.patchLaunch(scope, view => ({ ...view, wants: { open: result.tab.params }, opening: undefined }));
      this.endSpec(scope);
      scope.activate(result.tab);
    } else if (result.kind === "refused" && !result.refusal.field && scope.query !== undefined) {
      // The address's own values were refused: its pane says why, and the sheet stays for choosing values.
      this.patchLaunch(scope, view => ({ ...view, opening: undefined, refusal: result.refusal }));
    } else if (result.kind === "refused") {
      this.patchLaunch(scope, view => ({ ...view, wants: "sheet", opening: undefined, refusal: result.refusal }));
      this.demandSpec(scope);
    } else this.patchLaunch(scope, view => ({ ...view, opening: undefined }));
  }

  /** Retry of a refused address: the same Open again. */
  retryLaunch(): void {
    const scope = this.launchScope, view = this.launchView.peek()?.view;
    if (scope && view && typeof view.wants === "object" && view.refusal && !view.opening) void this.openLaunch(scope, view.wants.open);
  }

  editLaunch(key: string, value: string): void {
    const state = this.launch.peek(), scope = this.launchScope;
    if (scope && state?.spec && !state.opening) this.patchLaunch(scope, view => ({ ...view, draft: { ...view.draft, [key]: value }, refusal: undefined }));
  }

  /** Refused until the current instance has confirmed this App's spec: a kept detail starts nothing (Studio #679). */
  submitLaunch(): Promise<void> | undefined {
    const scope = this.launchScope;
    const state = this.launch.peek();
    if (!scope || !state?.spec || state.opening || !state.confirmed) return;
    const keys = state.spec.params.map(param => param.name).filter(key => Object.hasOwn(state.draft, key) && state.draft[key] !== "").sort();
    return this.openLaunch(scope, Object.fromEntries(keys.map(key => [key, state.draft[key]!])));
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
    return { kind: "failed", message: refusalWords(this.translate(), "read", out.error) } as const;
  }

  openResolvedLink(owner: AppLinkOwner, target: AppLinkTarget, values: LaunchValues, cancel: Cancel, admit?: () => boolean): Promise<LaunchSettlement> {
    const instance = scopeInfo(owner)?.instance_id;
    return instance && owner === peekOwnerScope(this.data) && !cancel.cancelled
      ? this.admitOpen(target.name, values, cancel, { instance, folderKey: target.folderKey }, admit) : Promise.resolve(retired);
  }

  open(name: string, query?: string): Promise<LaunchSettlement> {
    const parsed = parseLaunchQuery(query ?? "");
    return parsed.ok ? this.admitOpen(name, parsed.values) : Promise.resolve(refused("Invalid launch values"));
  }

  async reload(id: number): Promise<LaunchSettlement> {
    const tab = this.tabs.peek().find(candidate => candidate.id === id);
    if (!tab || tab.reloading) return retired;
    this.tabs.value = this.tabs.peek().map(candidate => candidate.id === id ? { ...candidate, reloading: true } : candidate);
    const minted = await this.mint(peekOwnerScope(this.data), tab.name, tab.params, undefined, id, made => {
      if (!this.tabs.peek().some(candidate => candidate.id === id)) return retired;
      this.cancelCalls(appTabKey(tab.name, tab.query));
      this.retire(tab);
      this.tabs.value = this.tabs.peek().map(candidate => candidate.id === id ? made : candidate);
      return { kind: "accepted", tab: made };
    });
    if (minted.kind === "accepted" || !this.tabs.peek().some(candidate => candidate.id === id)) return minted;
    // The connection it asked on is gone: the page stays, and the person hears why it did not change.
    const settled = minted.kind === "retired" ? refused(refusalGeneral(this.translate(), "app.open")) : minted;
    this.tabs.value = this.tabs.peek().map(candidate => candidate.id !== id ? candidate
      : { ...candidate, reloading: false, launchRefusal: settled.kind === "refused" ? settled.refusal : undefined });
    return settled;
  }

  private async admitOpen(name: string, values: LaunchValues, cancel?: Cancel, portable?: { instance: string; folderKey: string }, admit?: () => boolean): Promise<LaunchSettlement> {
    const owner = peekOwnerScope(this.data);
    let query: string;
    try { query = canonicalQuery(values); }
    catch { return refused("Invalid launch values"); }
    if (query.length > 4096) return refused("Launch values are too large for a bookmark");
    const find = (query: string) => this.tabs.peek().find(tab => tab.name === name && tab.query === query);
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
      return await this.mint(owner, name, values, cancel, ++this.nextTabId, made => {
        const existing = find(made.query ?? "");
        if (!existing && admit && !admit()) return retired;
        if (!existing) this.tabs.value = [...this.tabs.peek(), made];
        return { kind: "accepted", tab: existing ?? made };
      }, portable);
    } finally {
      if (this.opening.get(key) === admission) this.opening.delete(key);
    }
  }

  private launchFailure(error: import("../../data/src").OpError): LaunchSettlement {
    if (error.kind === "owner" && error.code === "app_link_expired") return { kind: "refused", refusal: { message: refusalWords(this.translate(), "app.open", error), expiredLink: true } };
    const details = error.kind === "owner" && error.code === "invalid_params" ? error.details : undefined;
    const field = details && typeof details === "object" && "parameter" in details ? str(details.parameter) : undefined;
    return refused(refusalWords(this.translate(), "app.open", error), field);
  }

  /** Asks for a page and has `place` put it in a tab. Whatever its answer, however late: its session is in a tab, or is ended here. */
  private async mint(owner: OwnerFact, name: string, values: LaunchValues, cancel: Cancel | undefined, id: number, place: (made: OpenApp) => LaunchSettlement, portable?: { instance: string; folderKey: string }): Promise<LaunchSettlement> {
    let session: string | undefined;
    // The request is not cancelled with its launch: only its answer names the session to end.
    const made = await this.accept(await this.ops.appsOpen(name, values, { selectedInstance: portable?.instance,
      onFreshValue: value => { session = str((value as Record<string, unknown>).session); } }, portable), owner, name, cancel, id);
    const settled = made.kind !== "accepted" ? made : cancel?.cancelled || owner !== peekOwnerScope(this.data) ? retired : place(made.tab);
    if (!this.tabs.peek().some(tab => tab.session === session)) this.retire({ name, session });
    return settled;
  }

  private async accept(out: Awaited<ReturnType<Operations["appsOpen"]>>, owner: OwnerFact, name: string, cancel: Cancel | undefined, id: number): Promise<LaunchSettlement> {
    if (!out.ok) return this.launchFailure(out.error);
    if (cancel?.cancelled || owner !== peekOwnerScope(this.data)) return retired;
    const url = str(out.value.url), session = str(out.value.session);
    if (!url || !session) return refused("Studio returned no address");
    const raw = out.value.params;
    if (out.value.name !== name || !raw || typeof raw !== "object" || Array.isArray(raw) || Object.entries(raw).some(([key, value]) => !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(key) || typeof value !== "string")) return refused("Studio returned invalid launch values");
    const labels: unknown = out.value.labels;
    if (!Array.isArray(labels) || labels.length !== Object.keys(raw).length || !labels.every(label => typeof label === "string")) return refused("Studio returned invalid launch labels");
    const accepted = Object.freeze(Object.fromEntries(Object.entries(raw))) as LaunchValues;
    const query = canonicalQuery(accepted);
    const thread = str(out.value.thread);
    const made: OpenApp = { id, name, title: str(out.value.title) ?? name, query, params: accepted, labels, url, session, thread, threadTitle: undefined, threadState: thread ? "ok" : "unbound", errors: [], send: { kind: "idle" } };
    if (thread) {
      const got = await this.data.operations.threadGet(this.data.threadContext(thread));
      if (got.ok) {
        made.threadTitle = got.value.title;
        if (got.value.archived_at) made.threadState = "archived";
      } else if (got.error.kind === "owner") made.threadState = "missing";
    }
    return { kind: "accepted", tab: made };
  }

  /**
   * One API call from an app's page. The caller matched the message to this tab by its frame, so the page
   * can't speak for another app. The bridge's app API replies with `{ok, result}` or `{ok, error}`.
   */
  async call(name: string, op: string, args: unknown, query?: string): Promise<{ ok: boolean; result?: unknown; error?: unknown }> {
    if (op === "file.retire") return { ok: false, error: { code: "unknown_call", message: "Unknown app call" } };
    const key = appTabKey(name, query);
    const tab = this.tabs.peek().find(tab => appTabKey(tab.name, tab.query) === key);
    if (!tab || tab.launch === "ended") return launchEnded;
    let state = this.calls.get(key);
    if (!state) {
      state = { cancel: new Cancel(), count: 0 };
      this.calls.set(key, state);
    }
    if (state.count >= MAX_APP_CALLS) return { ok: false, error: { code: "busy", message: "Too many calls are waiting" } };
    const selectedInstance = op === "file.read" ? this.instance() : undefined;
    state.count++;
    const request = () => this.ops.appsCall(name, tab.session, op, args, { cancel: state.cancel, waits: WAITING_OPS.has(op), selectedInstance });
    let serial = this.data.ownerConnection.peek()?.serial;
    let out = await request();
    while (op === "app.info" && !out.ok && !state.cancel.cancelled && (lostConnection(out.error)
      || out.error.kind === "cancelled" && (this.data.availability.peek() !== "connected" || this.data.ownerConnection.peek()?.serial !== serial))) {
      serial = await this.awaitStanding(tab.session, serial, state.cancel);
      if (serial === undefined || state.cancel.cancelled) {
        state.count--;
        return launchEnded;
      }
      out = await request();
    }
    state.count--;
    if (out.ok) {
      const reply = out.value as { ok: boolean; error?: { code?: unknown } };
      if (!reply.ok && reply.error?.code === launchEnded.error.code) this.settleLaunches([tab.session], () => "ended");
      return reply;
    }
    return { ok: false, error: { code: out.error.kind === "owner" ? out.error.code : out.error.kind, message: refusalWords(this.translate(), "app.call", out.error) } };
  }

  /** Ends a session no page shows. Sent once: when the connection loses it, Studio's bound on sessions is the limit. */
  private retire({ name, session }: { name: string; session: string | undefined }): void {
    const selectedInstance = this.instance();
    if (session && selectedInstance) void this.ops.appsCall(name, session, "file.retire", {}, { selectedInstance });
  }

  private instance(): string | undefined {
    return untracked(() => recordInfo(this.data)?.instance_id ?? undefined);
  }

  private cancelAllCalls(): void {
    for (const key of [...this.calls.keys()]) this.cancelCalls(key);
  }

  private cancelCalls(name: string): void {
    this.calls.get(name)?.cancel.cancel();
    this.calls.delete(name);
  }

  close(name: string, query?: string): void {
    const key = appTabKey(name, query);
    this.cancelCalls(key);
    const tab = this.tabs.peek().find(candidate => appTabKey(candidate.name, candidate.query) === key);
    if (tab) this.retire(tab);
    this.tabs.value = this.tabs.peek().filter((t) => t.name !== name || t.query !== (query ?? ""));
  }

  private patch(name: string, change: (t: OpenApp) => OpenApp, query?: string): void {
    this.tabs.value = this.tabs.peek().map((t) => (t.name === name && t.query === (query ?? "") ? change(t) : t));
  }

  report(name: string, error: AppErrorReport, query?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [...t.errors, { ...error }].slice(-MAX_APP_ERRORS), send: t.send.kind === "sending" ? t.send : { kind: "idle" } }), query);
  }

  dismissErrors(name: string, query?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [], send: t.send.kind === "sending" ? t.send : { kind: "idle" } }), query);
  }

  /** The person dismisses the result of their own Reload or Send. */
  dismissResult(id: number): void {
    this.tabs.value = this.tabs.peek().map(t => t.id !== id ? t : { ...t, launchRefusal: undefined, send: t.send.kind === "sending" ? t.send : { kind: "idle" } });
  }

  /** On a person's press, so it's recorded as from them. */
  async sendErrors(name: string, query?: string): Promise<void> {
    const tab = this.tabs.peek().find((t) => t.name === name && t.query === (query ?? ""));
    if (!tab?.thread || tab.errors.length === 0 || tab.send.kind === "sending") return;
    const sending = { kind: "sending" } as const;
    const { text, carried } = formatErrorReport(tab, tab.errors);
    if (!carried.size) return;
    this.patch(name, (t) => ({ ...t, send: sending }), query);
    const out = await this.ops.messageSend({ thread_id: tab.thread, text });
    this.patch(name, (t) => {
      // A reopened App, even under the same tab ID, does not own this attempt.
      if (t.send !== sending) return t;
      if (!out.ok) return { ...t, send: { kind: "failed", message: refusalWords(this.translate(), "draft.submit", out.error) } };
      const errors = t.errors.filter(error => !carried.has(error));
      return { ...t, errors, send: { kind: errors.length ? "idle" : "sent" } };
    }, query);
  }
}
