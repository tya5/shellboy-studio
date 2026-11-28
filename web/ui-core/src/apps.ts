// Apps: the list, the open tabs, and what an app's page reports. Tabs live here, so an app keeps
// running while other views show. Everything an app sends is treated as text from an untrusted page.
import { signal, type Signal } from "@preact/signals-core";
import { Cancel, type Operations, type OpError, type Outcome, type ShellboyData, type HintWatch } from "../../data/src";
import { LIST_READ_SCOPE, ReadLease } from "../../data/src/read-cache";
import { validAppInstance } from "./route";

/** An app is an artifact, so `name` is its artifact ID and `thread` its owner Thread. */
export interface AppInfo {
  name: string;
  title: string;
  thread: string | undefined;
  instances: readonly string[];
  threadTitle: string | undefined;
}

export interface AppListState {
  loading: boolean;
  loaded: boolean;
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

export interface OpenApp {
  name: string;
  instance?: string;
  title: string;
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

export const appTabKey = (name: string, instance?: string): string => `${name}\0${instance ?? ""}`;

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

const readInstances = (items: unknown): readonly string[] => Array.isArray(items) ? items.filter((item): item is string => typeof item === "string" && validAppInstance(item)) : [];

const readApp = (v: unknown): AppInfo | undefined => {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const name = str(o.name);
  if (!name) return undefined;
  return { name, title: str(o.title) ?? name, thread: str(o.thread), instances: readInstances(o.instances), threadTitle: str(o.thread_title) };
};

const readApps = (value: Record<string, unknown>): AppInfo[] => (Array.isArray(value.apps) ? value.apps.flatMap((a) => readApp(a) ?? []) : []);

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

function acceptCataloguePage(out: Outcome<Record<string, unknown>>, apps: Map<string, AppInfo>, cursors: Set<string>): Outcome<string | undefined> {
  if (!out.ok) return out;
  const next = str(out.value.next_cursor);
  if (next !== undefined) {
    if (cursors.has(next)) return { ok: false, error: { kind: "invalid_response", message: "App catalogue continuation did not advance" } };
    cursors.add(next);
  }
  for (const app of readApps(out.value)) if (!apps.has(app.name)) apps.set(app.name, app);
  return { ok: true, value: next };
}

type CatalogReader = {
  thread?: string; hint?: number; busy: boolean; dirty: boolean; wantMore: boolean;
  depth: number; cursors: Set<string>; leases: ReadLease[]; cancel: Cancel; watch?: HintWatch; pending?: ReadLease;
};
const emptyCatalogue = (thread: string | undefined): AppListState => ({ loading: false, loaded: false, thread, apps: [], next: undefined, canRefresh: false, canShowMore: false, error: undefined });

export class AppsModel {
  readonly list: Signal<AppListState> = signal(emptyCatalogue(undefined));
  readonly tabs: Signal<readonly OpenApp[]> = signal([]);
  readonly openError: Signal<{ name: string; message: string } | undefined> = signal(undefined);
  /** One bounded page of folders, owned by the new-app panel and cancelled when it closes. */
  readonly folders = signal<{ names: string[]; loading: boolean; truncated?: boolean; error?: string }>({ names: [], loading: false });
  private folderCancel = new Cancel();
  private folderGeneration = 0;
  async loadFolders(): Promise<void> {
    this.leaveFolders();
    const generation = ++this.folderGeneration;
    const cancel = this.folderCancel = new Cancel();
    this.folders.value = { names: [], loading: true };
    const out = await this.ops.threadCwds({ limit: 200 }, { cancel });
    if (generation !== this.folderGeneration) return;
    this.folders.value = out.ok ? { names: out.value.items, loading: false, truncated: out.value.next_cursor !== undefined } : { names: [], loading: false, error: out.error.message };
  }
  leaveFolders(): void { this.folderGeneration++; this.folderCancel.cancel(); }
  private opening = new Set<string>();
  /** Cancels an app's outstanding calls when its tab closes or reloads. */
  private calls = new Map<string, { cancel: Cancel; count: number }>();

  private reader?: CatalogReader;

  constructor(private readonly ops: Operations, private readonly data: ShellboyData) {}

  leaveCatalogue(): void {
    const reader = this.reader;
    if (!reader) return;
    this.reader = undefined;
    reader.watch?.close();
    reader.cancel.cancel();
    reader.pending?.close();
    for (const lease of reader.leases) lease.close();
    this.list.value = emptyCatalogue(undefined);
  }

  ensure(thread: string | undefined, hint?: number): void {
    const current = this.reader;
    if (current && current.thread === thread) {
      if (current.hint !== hint) {
        current.hint = hint;
        void this.queueCatalogue(current);
      }
      return;
    }
    this.leaveCatalogue();
    const reader: CatalogReader = { thread, hint, busy: false, dirty: false, wantMore: false, depth: 0, cursors: new Set(), leases: [], cancel: new Cancel() };
    this.reader = reader;
    if (thread !== undefined) reader.watch = this.data.watchHints(thread, () => void this.queueCatalogue(reader));
    this.list.value = emptyCatalogue(thread);
    void this.queueCatalogue(reader);
  }

  async refresh(thread: string): Promise<void> {
    const reader = this.reader;
    if (!reader || reader.thread !== thread || reader.busy) return;
    this.data.reads.invalidate(thread);
    await this.queueCatalogue(reader, 1);
  }

  async more(): Promise<void> {
    const reader = this.reader;
    if (!reader || reader.busy || this.list.peek().next === undefined) return;
    reader.wantMore = true;
    await this.drain(reader);
  }

  private queueCatalogue(reader: CatalogReader, depth?: number): Promise<void> {
    reader.dirty = true;
    return this.drain(reader, depth);
  }

  private async drain(reader: CatalogReader, depth?: number): Promise<void> {
    if (reader.busy || this.reader !== reader) return;
    reader.busy = true;
    let pagingError: OpError | undefined;
    do {
      const append = !reader.dirty && reader.wantMore;
      const wanted = reader.wantMore;
      reader.dirty = false;
      const before = this.list.peek();
      const target = append ? 1 : Math.max(1, depth ?? reader.depth) + Number(wanted);
      depth = undefined;
      this.list.value = { ...before, loading: !append, canRefresh: false, canShowMore: false, error: pagingError };
      const apps = new Map(append ? before.apps.map(app => [app.name, app] as const) : []);
      const cursors = new Set(append ? reader.cursors : []);
      const lease = reader.pending = new ReadLease();
      let next = append ? before.next : undefined;
      let pages = 0;
      let error: OpError | undefined;
      do {
        const out = await this.ops.appsList(reader.thread, next, { retain: { scope: reader.thread ?? LIST_READ_SCOPE, lease, preserveFailure: true }, cancel: reader.cancel });
        if (this.reader !== reader) { lease.close(); return; }
        const page = acceptCataloguePage(out, apps, cursors);
        if (!page.ok) { error = page.error; break; }
        next = page.value;
        pages++;
      } while (next !== undefined && pages < target && !reader.dirty);
      reader.pending = undefined;
      if (reader.dirty && (!error || error.kind === "cancelled")) { lease.close(); continue; }
      reader.wantMore = false;
      if (error) {
        lease.close();
        if (wanted) pagingError = error;
        this.list.value = { ...this.list.peek(), error };
      } else {
        if (!append) {
          for (const old of reader.leases) old.close();
          reader.leases = [];
        }
        reader.leases.push(lease);
        reader.depth = (append ? reader.depth : 0) + pages;
        reader.cursors = cursors;
        this.list.value = { loading: false, loaded: true, thread: reader.thread, apps: [...apps.values()], next, canRefresh: false, canShowMore: false, error: pagingError };
      }
    } while (reader.dirty);
    reader.busy = false;
    const state = this.list.peek();
    this.list.value = { ...state, loading: false, canRefresh: reader.thread !== undefined, canShowMore: state.next !== undefined };
  }

  async createInstance(name: string, instance: string): Promise<boolean> {
    if (!validAppInstance(instance)) return false;
    const out = await this.ops.appsCreateInstance(name, instance);
    if (!out.ok) { this.openError.value = { name, message: out.error.message }; return false; }
    if (out.value.changed) {
      this.data.reads.invalidate(out.value.thread);
      this.data.reads.invalidate(LIST_READ_SCOPE);
      if (this.reader && (this.reader.thread === undefined || this.reader.thread === out.value.thread)) void this.queueCatalogue(this.reader);
    }
    return true;
  }

  /** Opening what's already open only shows it: its page isn't reloaded. */
  async open(name: string, instance?: string): Promise<void> {
    if (instance !== undefined && !validAppInstance(instance)) return;
    const key = appTabKey(name, instance);
    if (this.tabs.peek().some((t) => t.name === name && t.instance === instance) || this.opening.has(key)) return;
    this.opening.add(key);
    try {
      if (instance !== undefined && !(await this.createInstance(name, instance))) return;
      const made = await this.mint(name);
      if (made) {
        if (instance !== undefined) made.instance = instance;
        this.tabs.value = [...this.tabs.peek(), made];
        this.openError.value = undefined;
      }
    } finally {
      this.opening.delete(key);
    }
  }

  /** A fresh ticket, for when the session ended. */
  async reload(name: string, instance?: string): Promise<void> {
    const key = appTabKey(name, instance);
    if (this.opening.has(key) || !this.tabs.peek().some((tab) => tab.name === name && tab.instance === instance)) return;
    this.opening.add(key);
    try {
      this.cancelCalls(key);
      const made = await this.mint(name);
      if (made && this.tabs.peek().some((tab) => tab.name === name && tab.instance === instance)) {
        if (instance !== undefined) made.instance = instance;
        this.tabs.value = this.tabs.peek().map((t) => (t.name === name && t.instance === instance ? made : t));
        this.openError.value = undefined;
      }
    } finally {
      this.opening.delete(key);
    }
  }

  private async mint(name: string): Promise<OpenApp | undefined> {
    const out = await this.ops.appsOpen(name);
    if (!out.ok) {
      this.openError.value = { name, message: out.error.message };
      return undefined;
    }
    const url = str(out.value.url);
    if (!url) {
      this.openError.value = { name, message: "the gateway gave no address" };
      return undefined;
    }
    const thread = str(out.value.thread);
    const made: OpenApp = { name, title: str(out.value.title) ?? name, url, thread, threadTitle: undefined, threadState: thread ? "ok" : "unbound", errors: [], send: { kind: "idle" } };
    if (thread) {
      const got = await this.ops.threadGet(thread);
      if (got.ok) {
        made.threadTitle = got.value.title;
        if (got.value.archived_at) made.threadState = "archived";
      } else if (got.error.kind === "owner") made.threadState = "missing";
    }
    return made;
  }

  /**
   * One API call from an app's page. The caller matched the message to this tab by its frame, so the page
   * can't speak for another app. The reply is the gateway's `{ok, result}` or `{ok, error}`.
   */
  async call(name: string, op: string, args: unknown, instance?: string): Promise<{ ok: boolean; result?: unknown; error?: unknown }> {
    const key = appTabKey(name, instance);
    let state = this.calls.get(key);
    if (!state) {
      state = { cancel: new Cancel(), count: 0 };
      this.calls.set(key, state);
    }
    if (state.count >= MAX_APP_CALLS) return { ok: false, error: { code: "busy", message: "Too many calls are waiting" } };
    state.count++;
    const out = await this.ops.appsCall(name, op, args, { cancel: state.cancel, waits: WAITING_OPS.has(op) }, instance);
    state.count--;
    if (out.ok) return out.value as { ok: boolean };
    return { ok: false, error: { code: out.error.kind === "owner" ? out.error.code : out.error.kind, message: out.error.message } };
  }

  private cancelCalls(name: string): void {
    this.calls.get(name)?.cancel.cancel();
    this.calls.delete(name);
  }

  close(name: string, instance?: string): void {
    this.cancelCalls(appTabKey(name, instance));
    this.tabs.value = this.tabs.peek().filter((t) => t.name !== name || t.instance !== instance);
  }

  private patch(name: string, change: (t: OpenApp) => OpenApp, instance?: string): void {
    this.tabs.value = this.tabs.peek().map((t) => (t.name === name && t.instance === instance ? change(t) : t));
  }

  report(name: string, error: AppErrorReport, instance?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [...t.errors, error].slice(-MAX_APP_ERRORS), send: { kind: "idle" } }), instance);
  }

  dismissErrors(name: string, instance?: string): void {
    this.patch(name, (t) => ({ ...t, errors: [], send: { kind: "idle" } }), instance);
  }

  /** On a person's press, so it's recorded as from them. */
  async sendErrors(name: string, instance?: string): Promise<void> {
    const tab = this.tabs.peek().find((t) => t.name === name && t.instance === instance);
    if (!tab?.thread || tab.errors.length === 0) return;
    this.patch(name, (t) => ({ ...t, send: { kind: "sending" } }), instance);
    const out = await this.ops.messageSend({ thread_id: tab.thread, text: errorReportText(tab, tab.errors) });
    this.patch(name, (t) => ({ ...t, ...(out.ok ? { errors: [], send: { kind: "sent" } as const } : { send: { kind: "failed", message: out.error.message } as const }) }), instance);
  }
}
