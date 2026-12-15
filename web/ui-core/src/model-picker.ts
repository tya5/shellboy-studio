import { computed, effect, signal, untracked } from "@preact/signals-core";
import { Cancel, type Operations, type OwnerView, type ShellboyData, type ThreadHandle } from "../../data/src";
import { CAPABILITY_CONFIG, type ConfigEditor } from "./config";
import type { Route } from "./route";
import type { ReadonlySignal } from "@preact/signals-core";

type Choice = { connection: string; model: string };
type Changes = Parameters<Operations["setThreadModel"]>[1];
export type PickerScope = { route: Route; owner: OwnerView; handle: Pick<ThreadHandle, "threadId"> };
type Receipt = { scope: PickerScope };
type Catalogue = { connection: string; ids: string[] };
type ConfigStatus = ReturnType<ConfigEditor["loadedConnections"]>["status"];
type Demand = { owner: OwnerView; qualified: boolean; configStatus: ConfigStatus; definitions: ReadonlyMap<string, string>; kinds: Kinds };
type ListReceipt = Receipt & { connection: string; definition: string };
type CatalogueError = string | { connection: string; reason: "agentConnection.checkUnavailable" | "agentConnection.unsupportedProtocol" };
type Listing = { receipt: ListReceipt; outcome?: { ids: string[] } | { error: CatalogueError } };
type Kinds = ReadonlyMap<string, "agent" | "http">;
export function catalogueChoices(catalogue: readonly Catalogue[], kinds: Kinds): Choice[] {
  return catalogue.flatMap(({ connection, ids }) => {
    const kind = kinds.get(connection);
    if (!kind) return [];
    return (kind === "agent" && !ids.length ? [""] : ids).map(model => ({ connection, model }));
  });
}
type View = { open: boolean; thread: string; catalogue: Catalogue[]; catalogErrors: CatalogueError[]; loading: boolean; saving: boolean; error?: string | undefined };
export type PickerState = { session?: Receipt | undefined; listings?: ReadonlyMap<string, Listing>; write?: Receipt | undefined; view: View };
export const closedPicker: PickerState = { view: { open: false, thread: "", catalogue: [], catalogErrors: [], loading: false, saving: false } };
type Event = { type: "scope"; scope: PickerScope | undefined } | { type: "open"; scope: PickerScope } | { type: "close" }
  | { type: "list"; scope: PickerScope | undefined; demand: Demand }
  | { type: "listed"; scope: PickerScope | undefined; receipt: ListReceipt; demand: Demand; outcome: NonNullable<Listing["outcome"]> }
  | { type: "write"; scope: PickerScope | undefined; permitted: boolean; connection?: string | null | undefined; demand: Demand; choice: { kind: "catalog"; choice: Choice } | { kind: "typed"; id: string; connection?: string | undefined } | { kind: "effort"; effort: string } }
  | { type: "written"; scope: PickerScope | undefined; receipt: Receipt; error?: string | undefined };

function sameScope(a: PickerScope, b: PickerScope | undefined) {
  return b && a.owner === b.owner && a.handle === b.handle && a.route === b.route;
}

function listView(view: View, listings: ReadonlyMap<string, Listing>): View {
  const catalogue: Catalogue[] = [], catalogErrors: CatalogueError[] = [];
  for (const [connection, { outcome }] of [...listings].sort(([a], [b]) => a.localeCompare(b))) {
    if (outcome && "ids" in outcome) catalogue.push({ connection, ids: outcome.ids });
    if (outcome && "error" in outcome) catalogErrors.push(outcome.error);
  }
  return { ...view, catalogue, catalogErrors, loading: [...listings.values()].some(entry => !entry.outcome) };
}

export function transitionModelPicker(previous: PickerState, event: Event): { state: PickerState; write?: { receipt: Receipt; thread: string; changes: Changes } } {
  if (event.type === "open") return { state: { session: { scope: event.scope }, view: { ...closedPicker.view, open: true, thread: event.scope.handle.threadId } } };
  if (event.type === "close" || previous.session && !sameScope(previous.session.scope, event.scope)) {
    return { state: previous.session ? { view: { ...previous.view, open: false, catalogue: [], catalogErrors: [] } } : previous };
  }
  const { view, session } = previous;
  if (!session) return { state: previous };
  switch (event.type) {
    case "scope": return { state: previous };
    case "list": {
      if (!event.demand.qualified || event.demand.owner !== session.scope.owner) return { state: previous };
      const listings = new Map<string, Listing>();
      for (const [connection, definition] of event.demand.definitions) {
        const existing = previous.listings?.get(connection);
        listings.set(connection, existing?.receipt.definition === definition ? existing : { receipt: { scope: session.scope, connection, definition } });
      }
      return { state: { ...previous, listings, view: listView(view, listings) } };
    }
    case "listed": {
      if (previous.listings?.get(event.receipt.connection)?.receipt !== event.receipt
        || event.demand.qualified && event.demand.definitions.get(event.receipt.connection) !== event.receipt.definition) return { state: previous };
      const { connection } = event.receipt;
      let outcome = event.outcome;
      if ("ids" in outcome) {
        const ids = [...new Set(outcome.ids)];
        outcome = { ids: event.demand.kinds.get(connection) === "agent" ? ids : ids.sort() };
      }
      const listings = new Map(previous.listings).set(connection, { receipt: event.receipt, outcome });
      return { state: { ...previous, listings, view: event.demand.qualified ? listView(view, listings) : view } };
    }
    case "write": {
      if (!event.permitted || !event.demand.qualified || event.demand.owner !== session.scope.owner || previous.write) return { state: previous };
      const { choice } = event;
      let changes: Changes;
      if (choice.kind === "catalog") {
        const connection = choice.choice.connection;
        const entry = previous.listings?.get(connection);
        if (!entry || entry.receipt.definition !== event.demand.definitions.get(connection) || !entry.outcome || !("ids" in entry.outcome)
          || !catalogueChoices([{ connection, ids: entry.outcome.ids }], event.demand.kinds).some(row => row.model === choice.choice.model)) return { state: previous };
        changes = choice.choice;
      } else if (choice.kind === "typed") {
        const model = choice.id.trim();
        const connection = choice.connection ?? event.connection;
        if (!model || !connection || event.demand.kinds.get(connection) !== "http") return { state: previous };
        changes = { connection, model };
      } else {
        // An agent applies effort through its own thought-level option before the next prompt.
        if (!event.connection || !event.demand.kinds.has(event.connection)) return { state: previous };
        changes = { effort: choice.effort };
      }
      const receipt = { scope: session.scope };
      return { state: { ...previous, write: receipt, view: { ...view, saving: true, error: undefined } }, write: { receipt, thread: view.thread, changes } };
    }
    case "written": return { state: previous.write === event.receipt ? { ...previous, write: undefined,
      view: { ...view, saving: false, error: event.error } } : previous };
  }
}

type PickerHandle = Pick<ThreadHandle, "threadId" | "captureSavedSettings">;
type Inputs = { route: ReadonlySignal<Route>; handle: ReadonlySignal<PickerHandle | undefined>; selected: ReadonlySignal<string | undefined> };
type Data = Pick<ShellboyData, "owner" | "connection" | "capabilities"> & { operations: Pick<Operations, "modelList" | "setThreadModel" | "agentConnectionTest"> };
export class ModelPicker {
  private readonly state = signal(closedPicker);
  private readonly loaded = computed(() => {
    const owner = this.data.owner.value;
    return owner.state === "connected" && owner.info.instance_id && this.data.connection.value === "open"
      ? this.config.loadedConnections(owner.info.instance_id) : undefined;
  });
  private readonly demand = computed<Demand>(() => {
    const owner = this.data.owner.value, config = this.loaded.value;
    const definitions = new Map<string, string>();
    const kinds = new Map<string, "agent" | "http">();
    const loaded = config?.loaded;
    const raw = loaded?.values?.connections;
    if (config && loaded && raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [name, entry] of Object.entries(raw)) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const { kind, definition_id } = entry as { kind?: unknown; definition_id?: unknown };
        if (typeof definition_id !== "string" || !definition_id.trim()) continue;
        if (kind === "agent" || kind === "http" || kind === undefined) {
          definitions.set(name, definition_id);
          kinds.set(name, kind ?? "http");
        }
      }
    }
    const configStatus = config?.status ?? "unavailable";
    return { owner, qualified: configStatus === "ready", configStatus, definitions, kinds };
  });
  private readonly settings = computed(() => this.currentSettings());
  private readonly submitBlocked = computed(() => this.state.value.view.saving ? "activity.actionPending" as const
    : !this.data.capabilities.value.includes("thread.settings") ? "thread.readOnly" as const
    : this.session.value && !this.settings.value ? "model.submitSettingsPending" as const : undefined);
  readonly view = computed(() => {
    const state = this.state.value, demand = this.demand.value;
    const catalogue = !demand.qualified ? state.view.catalogue : state.view.catalogue.filter(row =>
      state.listings?.get(row.connection)?.receipt.definition === demand.definitions.get(row.connection));
    return { ...state.view, catalogue, submitBlocked: this.submitBlocked.value, kinds: demand.kinds, qualified: demand.qualified, configStatus: demand.configStatus };
  });
  private readonly session = computed(() => this.state.value.session);
  private readonly requests = new Map<ListReceipt, Cancel>();
  private checkedSession?: Receipt;
  private readonly stop: () => void;

  constructor(private readonly data: Data, private readonly config: Pick<ConfigEditor, "loadedConnections" | "ensure">, private readonly inputs: Inputs) {
    const stopList = effect(() => {
      const session = this.session.value;
      const demand = this.demand.value;
      untracked(() => { if (session) this.load(demand); else this.retireRequests(); });
    });
    const stopScope = effect(() => {
      this.session.value;
      this.inputs.handle.value;
      this.inputs.route.value; this.inputs.selected.value; this.data.owner.value; this.data.connection.value;
      untracked(() => this.advance({ type: "scope", scope: this.scope() }));
    });
    const stopCheck = effect(() => {
      const state = this.state.value, demand = this.demand.value;
      if (!state.session || state.session === this.checkedSession || !demand.qualified) return;
      const settings = this.settings.value;
      if (!settings?.connection || demand.kinds.get(settings.connection) !== "agent") return;
      const listed = state.listings?.get(settings.connection);
      if (listed?.receipt.definition !== demand.definitions.get(settings.connection)
        || !listed?.outcome || !("ids" in listed.outcome) || listed.outcome.ids.length) return;
      untracked(() => this.checkSelectedAgent(state.session!, listed.receipt, settings));
    });
    this.stop = () => { stopList(); stopScope(); stopCheck(); this.retireRequests(); };
  }
  private scope() {
    const route = this.inputs.route.peek(), handle = this.inputs.handle.peek(), owner = this.data.owner.peek();
    if (route.view !== "conversation" || !handle || owner.state !== "connected" || this.data.connection.peek() !== "open"
      || this.inputs.selected.peek() !== handle.threadId) return;
    return { route, handle, owner };
  }
  private advance(event: Event) {
    const next = transitionModelPicker(this.state.peek(), event);
    this.state.value = next.state;
    return next;
  }
  open() {
    const scope = this.scope();
    if (!scope) { this.close(); return; }
    this.advance({ type: "open", scope });
    if (this.data.capabilities.peek().includes(CAPABILITY_CONFIG)) this.config.ensure();
  }
  close() { this.advance({ type: "close" }); }
  dispose() { this.close(); this.stop(); }
  private retireRequests(keep?: ReadonlyMap<string, Listing>) {
    for (const [receipt, cancel] of this.requests) {
      if (keep?.get(receipt.connection)?.receipt === receipt) continue;
      this.requests.delete(receipt);
      cancel.cancel();
    }
  }
  private load(demand: Demand) {
    const { state } = this.advance({ type: "list", scope: this.scope(), demand });
    this.retireRequests(state.listings);
    if (!demand.qualified) return;
    for (const { receipt, outcome } of state.listings?.values() ?? []) {
      if (outcome || this.requests.has(receipt)) continue;
      const cancel = new Cancel();
      this.requests.set(receipt, cancel);
      void this.readModels(state.view.thread, receipt, cancel);
    }
  }
  private async readModels(thread: string, receipt: ListReceipt, cancel: Cancel) {
    const out = await this.data.operations.modelList({ thread_id: thread, connection: receipt.connection }, { cancel });
    this.requests.delete(receipt);
    if (!cancel.cancelled) this.publishListing(receipt, out);
  }
  private publishListing(receipt: ListReceipt, out: Awaited<ReturnType<Operations["modelList"]>>) {
    const { connection } = receipt;
    const outcome = !out.ok ? { error: `${connection}: ${out.error.message}` }
      : out.value.connection !== connection ? { error: `${connection}: invalid model catalog identity` }
      : { ids: out.value.models };
    this.advance({ type: "listed", receipt, scope: this.scope(), demand: this.demand.peek(), outcome });
  }
  private async checkSelectedAgent(session: Receipt, receipt: ListReceipt, settings: NonNullable<ReturnType<ThreadHandle["captureSavedSettings"]>>) {
    const { connection, scope } = receipt;
    const instance = scope.owner.state === "connected" ? scope.owner.info.instance_id : undefined;
    const cancel = new Cancel();
    const current = () => {
      const demand = this.demand.peek(), state = this.state.peek();
      return !cancel.cancelled && settings.isCurrent() && sameScope(scope, this.scope()) === true && state.session === session
        && state.listings?.get(connection)?.receipt === receipt && demand.qualified && demand.kinds.get(connection) === "agent"
        && demand.definitions.get(connection) === receipt.definition;
    };
    if (!instance || !current()) return;
    this.checkedSession = session;
    this.requests.set(receipt, cancel);
    try {
      const check = await this.data.operations.agentConnectionTest(connection, { selectedInstance: instance, canSend: current, onSent() {} });
      if (!current()) return;
      const refusal: CatalogueError | undefined = !check.ok ? `${connection}: ${check.error.message}`
        : !check.value.launchable ? { connection, reason: "agentConnection.checkUnavailable" }
        : !check.value.protocolSupported ? { connection, reason: "agentConnection.unsupportedProtocol" } : undefined;
      if (refusal) this.advance({ type: "listed", receipt, scope: this.scope(), demand: this.demand.peek(), outcome: { error: refusal } });
      else {
        const out = await this.data.operations.modelList({ thread_id: scope.handle.threadId, connection }, { cancel, selectedInstance: instance });
        if (current()) this.publishListing(receipt, out);
      }
    } finally { this.requests.delete(receipt); }
  }
  private currentSettings() {
    const handle = this.inputs.handle.value;
    const receipt = handle?.captureSavedSettings();
    return receipt && receipt.threadId === handle?.threadId && receipt.isCurrent() ? receipt : undefined;
  }
  async write(choice: Extract<Event, { type: "write" }>["choice"]) {
    const demand = this.demand.peek();
    const settings = this.currentSettings();
    if (!settings) return;
    const permitted = () => this.data.capabilities.peek().includes("thread.settings");
    const { write } = this.advance({ type: "write", scope: this.scope(), demand, permitted: permitted(), connection: settings.connection, choice });
    if (!write) return;
    const out = await this.data.operations.setThreadModel(write.thread, write.changes, {
      canSend: () => this.state.peek().write === write.receipt && sameScope(write.receipt.scope, this.scope()) === true
        && settings.isCurrent() && this.demand.peek() === demand && permitted(),
      onSent() {},
    });
    const error = out.ok ? undefined : out.error.message;
    this.advance({ type: "written", receipt: write.receipt, scope: this.scope(), error });
  }
}
