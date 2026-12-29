import { computed, effect, signal, untracked } from "@preact/signals-core";
import { Cancel, type OpError, type Operations, type Outcome, type OwnerView, type ShellboyData, type ThreadHandle } from "../../data/src";
import { countFromCut, type CountEvidence } from "./accepted-page";
import { CAPABILITY_CONFIG, readLoadedConnections, type ConfigEditor } from "./config";
import type { Route } from "./route";
import type { ReadonlySignal } from "@preact/signals-core";

type Choice = { connection: string; model: string };
type Changes = Parameters<Operations["setThreadModel"]>[1];
export type PickerScope = { route: Route; owner: OwnerView; handle: Pick<ThreadHandle, "threadId"> };
type WriteTarget = { connection: string; definition: string; kind: "agent" | "http"; selected: boolean; catalogue?: Choice };
type Receipt = { scope: PickerScope };
type ConfigStatus = ReturnType<ConfigEditor["loadedConnections"]>["status"];
type Demand = { owner: OwnerView; qualified: boolean; configStatus: ConfigStatus; definitions: ReadonlyMap<string, string>; kinds: Kinds };
type ListReceipt = Receipt & { connection: string; definition: string; kind: "agent" | "http" };
type CatalogueError = string | { operation: "model.list" | "read"; error: OpError } | { reason: "agentConnection.checkUnavailable" | "agentConnection.unsupportedProtocol" };
/** One accepted model list: the values in the owner's order and the agent's own name for the values it named (Core #739). */
type ModelList = { readonly ids: readonly string[]; readonly names?: Readonly<Record<string, string>> | undefined };
type ListingOutcome = ModelList | { error: CatalogueError };
/** `retained` is the last accepted list for this definition; it stays shown until this opening's answer replaces it. */
type Listing = { receipt: ListReceipt; retained?: ModelList | undefined; outcome?: ListingOutcome; provisional?: boolean };
/** The last accepted model list per configured connection of one Core instance, kept across openings (#589). */
type AcceptedLists = { instance: string; lists: ReadonlyMap<string, { definition: string; list: ModelList }> };
type Settings = NonNullable<ReturnType<ThreadHandle["captureSavedSettings"]>>;
type Discovery = { receipt: ListReceipt; phase: "check" | "catalogue" | ListingOutcome };
type Kinds = ReadonlyMap<string, "agent" | "http">;
type SubmitError = { kind: "changed" | "unavailable" } | { kind: "owner"; error: OpError };
/** One configured connection's model list as both pickers read it (#589). A re-read of an accepted list is not a state. */
export type ConnectionCatalogue = { readonly connection: string; readonly kind: "agent" | "http" | undefined } & (
  | { readonly state: "waiting" | "checking" }
  | { readonly state: "listed"; readonly models: readonly string[]; readonly names?: Readonly<Record<string, string>> | undefined }
  | { readonly state: "failed"; readonly error: CatalogueError; readonly models?: readonly string[] | undefined; readonly names?: Readonly<Record<string, string>> | undefined });
type View = { open: boolean; thread: string; connections: readonly ConnectionCatalogue[]; error?: SubmitError | undefined };
export type PickerState = { accepted?: AcceptedLists | undefined; session?: Receipt | undefined; listings?: ReadonlyMap<string, Listing>; discovery?: Discovery | undefined; selectedConnection?: string | null | undefined; write?: Receipt | undefined; view: View };
export const closedPicker: PickerState = { view: { open: false, thread: "", connections: [] } };
type Event = { type: "configured"; demand: Demand } | { type: "accepted"; demand: Demand; connection: string; definition: string; list: ModelList } | { type: "scope"; scope: PickerScope | undefined } | { type: "open"; scope: PickerScope } | { type: "close" }
  | { type: "list"; scope: PickerScope | undefined; demand: Demand; settings?: Settings | undefined }
  | { type: "listed"; scope: PickerScope | undefined; receipt: ListReceipt; demand: Demand; outcome: ListingOutcome; settings?: Settings | undefined }
  | { type: "discovered"; scope: PickerScope | undefined; demand: Demand; discovery: Discovery; outcome: Discovery["phase"] | "unsent"; settings: Settings | undefined }
  | { type: "write"; scope: PickerScope | undefined; permitted: boolean; connection?: string | null | undefined; demand: Demand; choice: { kind: "catalog"; choice: Choice } | { kind: "typed"; id: string; connection?: string | undefined } | { kind: "effort"; effort: string } }
  | { type: "written"; scope: PickerScope | undefined; receipt: Receipt; error?: SubmitError | undefined };

function sameScope(a: PickerScope, b: PickerScope | undefined) {
  return b && a.owner === b.owner && a.handle === b.handle && a.route === b.route;
}

const instanceOf = (owner: OwnerView) => owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined;

function acceptedList(accepted: AcceptedLists | undefined, demand: Demand, connection: string) {
  const kept = accepted && accepted.instance === instanceOf(demand.owner) ? accepted.lists.get(connection) : undefined;
  return kept && kept.definition === demand.definitions.get(connection) ? kept.list : undefined;
}

/** Drops every list whose instance or definition the loaded config no longer names; done where that config changes. */
function pruneLists(previous: AcceptedLists | undefined, demand: Demand): AcceptedLists | undefined {
  const instance = instanceOf(demand.owner);
  if (!previous || !instance || !demand.qualified) return previous;
  const lists = new Map<string, { definition: string; list: ModelList }>();
  for (const connection of demand.definitions.keys()) {
    const kept = acceptedList(previous, demand, connection);
    if (kept) lists.set(connection, previous.lists.get(connection)!);
  }
  return instance === previous.instance && lists.size === previous.lists.size ? previous : { instance, lists };
}

/** An answer enters the accepted lists once, at the transition that receives it, for the instance and definition it was read for. */
function acceptAnswer(previous: AcceptedLists | undefined, owner: OwnerView, connection: string, definition: string, list: ModelList): AcceptedLists | undefined {
  const instance = instanceOf(owner);
  if (!instance) return previous;
  const lists = new Map(previous?.instance === instance ? previous.lists : []);
  return { instance, lists: lists.set(connection, { definition, list }) };
}

/** An agent's empty answer is provisional until a check confirms it: it never enters the accepted lists or replaces one (#589). */
function unconfirmed(kind: "agent" | "http" | undefined, outcome: ListingOutcome) {
  return kind === "agent" && "ids" in outcome && !outcome.ids.length;
}

function connectionCatalogue(connection: string, kind: "agent" | "http" | undefined, { outcome, provisional, retained, check }: Pick<Listing, "outcome" | "provisional" | "retained"> & { check?: "running" | "undecided" | undefined }): ConnectionCatalogue {
  if (outcome && "error" in outcome) return { connection, kind, state: "failed", error: outcome.error, models: retained?.ids, names: retained?.names };
  const list = outcome && !(provisional && (retained || check)) ? outcome : retained;
  return list ? { connection, kind, state: "listed", models: list.ids, names: list.names } : { connection, kind, state: check === "running" ? "checking" : "waiting" };
}

/** One connection's model total: known after its answer, never for a connection that is still read or failed. */
export function catalogueCount(entry: ConnectionCatalogue): CountEvidence {
  return entry.state === "listed" ? countFromCut({ loaded: true, complete: true }, entry.models.length) : undefined;
}

/** The pairs a person can choose. An agent that declares no model is one choice without a model. */
export function modelChoices(connections: readonly ConnectionCatalogue[]): Choice[] {
  return connections.flatMap(entry => {
    const models = "models" in entry ? entry.models : undefined;
    return (models && !models.length && entry.kind === "agent" ? [""] : models ?? []).map(model => ({ connection: entry.connection, model }));
  });
}

function listState(previous: PickerState, listings: ReadonlyMap<string, Listing>, demand: Demand, settings: Settings | undefined): PickerState {
  const selectedConnection = settings ? settings.connection ?? null : previous.selectedConnection;
  const selected = selectedConnection ? listings.get(selectedConnection) : undefined;
  const receipt = selected?.provisional && selected.receipt.kind === "agent" ? selected.receipt : undefined;
  let discovery = receipt ? previous.discovery?.receipt === receipt ? previous.discovery : settings ? { receipt, phase: "check" as const } : undefined : undefined;
  let { accepted } = previous;
  if (discovery && typeof discovery.phase !== "string" && discoveryQualified(discovery, demand, settings)) {
    const { receipt, phase } = discovery, outcome = normalizeOutcome(phase);
    listings = new Map(listings).set(receipt.connection, { receipt, retained: selected?.retained, outcome });
    // The confirmed discovery is the transition that receives this answer.
    if ("ids" in outcome) accepted = acceptAnswer(accepted, receipt.scope.owner, receipt.connection, receipt.definition, outcome);
    discovery = undefined;
  }
  const connections: ConnectionCatalogue[] = [];
  for (const [connection, { outcome, provisional, retained }] of listings) {
    const kind = demand.kinds.get(connection);
    if (!kind) continue;
    // Only the Thread's own agent is checked; until its settings are read, that is not decided.
    const check = !provisional ? undefined : selectedConnection === undefined ? "undecided" : connection === selectedConnection ? "running" : undefined;
    connections.push(connectionCatalogue(connection, kind, { outcome, provisional, retained, check }));
  }
  return { ...previous, accepted, listings, discovery, selectedConnection, view: { ...previous.view, connections } };
}

function discoveryQualified(ticket: Discovery, demand: Demand, settings: Settings | undefined) {
  const { connection, definition, scope } = ticket.receipt;
  return settings?.connection === connection && settings.isCurrent() && demand.owner === scope.owner
    && demand.qualified && demand.kinds.get(connection) === "agent" && demand.definitions.get(connection) === definition;
}

export function classifyDiscoveryDispatch<T extends Outcome<unknown>>(sent: boolean, outcome: T, decode: (outcome: T) => Discovery["phase"]): Discovery["phase"] | "unsent" {
  return !sent && !outcome.ok && outcome.error.kind === "cancelled" ? "unsent" : decode(outcome);
}

/** Rows keep the owner's order; only repeated IDs are dropped. */
function normalizeOutcome(outcome: ListingOutcome): ListingOutcome {
  return "error" in outcome ? outcome : { ids: [...new Set(outcome.ids)], names: outcome.names };
}

function hasChoice(view: View, choice: Choice) {
  return modelChoices(view.connections).some(row => row.connection === choice.connection && row.model === choice.model);
}

export function transitionModelPicker(previous: PickerState, event: Event): { state: PickerState; write?: { receipt: Receipt; thread: string; changes: Changes; target: WriteTarget } } {
  const { accepted } = previous;
  if (event.type === "configured") {
    const pruned = pruneLists(accepted, event.demand);
    return { state: pruned === accepted ? previous : { ...previous, accepted: pruned } };
  }
  if (event.type === "accepted") return { state: event.demand.definitions.get(event.connection) !== event.definition || unconfirmed(event.demand.kinds.get(event.connection), event.list) ? previous
    : { ...previous, accepted: acceptAnswer(accepted, event.demand.owner, event.connection, event.definition, event.list) } };
  if (event.type === "open") return { state: { accepted, session: { scope: event.scope }, view: { ...closedPicker.view, open: true, thread: event.scope.handle.threadId } } };
  if (event.type === "close" || previous.session && !sameScope(previous.session.scope, event.scope)) {
    return { state: previous.session ? { accepted, view: { ...previous.view, open: false, connections: [] } } : previous };
  }
  const { view, session } = previous;
  if (!session) return { state: previous };
  switch (event.type) {
    case "scope": return { state: previous };
    case "list": {
      if (!event.demand.qualified || event.demand.owner !== session.scope.owner) {
        return { state: previous };
      }
      const listings = new Map<string, Listing>();
      for (const [connection, definition] of event.demand.definitions) {
        const kind = event.demand.kinds.get(connection);
        if (!kind) continue;
        const existing = previous.listings?.get(connection);
        listings.set(connection, existing?.receipt.definition === definition && existing.receipt.kind === kind
          ? existing : { receipt: { scope: session.scope, connection, definition, kind }, retained: acceptedList(accepted, event.demand, connection) });
      }
      return { state: listState(previous, listings, event.demand, event.settings) };
    }
    case "listed": {
      const listing = previous.listings?.get(event.receipt.connection);
      if (listing?.receipt !== event.receipt
        || event.demand.qualified && event.demand.definitions.get(event.receipt.connection) !== event.receipt.definition) return { state: previous };
      const { connection } = event.receipt;
      const outcome = normalizeOutcome(event.outcome);
      const provisional = unconfirmed(event.receipt.kind, outcome);
      const listings = new Map(previous.listings).set(connection, { ...listing, outcome, provisional });
      const received = "ids" in outcome && !provisional
        ? { ...previous, accepted: acceptAnswer(accepted, event.receipt.scope.owner, connection, event.receipt.definition, outcome) } : previous;
      return { state: event.demand.qualified ? listState(received, listings, event.demand, event.settings) : { ...received, listings } };
    }
    case "discovered": {
      const { discovery, settings, demand } = event;
      if (previous.discovery !== discovery) return { state: previous };
      if (event.outcome === "unsent") return { state: previous };
      const next = { ...previous, discovery: { receipt: discovery.receipt, phase: event.outcome } };
      return { state: demand.qualified ? listState(next, previous.listings ?? new Map(), demand, settings) : next };
    }
    case "write": {
      // The in-flight write owns the outcome slot; the lock notice already shows activity.actionPending.
      if (previous.write) return { state: previous };
      const refuse = (error: SubmitError) => ({ state: { ...previous, view: { ...view, error } } });
      if (!event.permitted || event.demand.configStatus === "unavailable") return refuse({ kind: "unavailable" });
      const { choice } = event;
      const selected = choice.kind === "effort" || choice.kind === "typed" && choice.connection === undefined;
      const connection = choice.kind === "catalog" ? choice.choice.connection
        : choice.kind === "typed" ? choice.connection ?? event.connection : event.connection;
      if (!connection) return refuse({ kind: "unavailable" });
      const kind = event.demand.kinds.get(connection), definition = event.demand.definitions.get(connection);
      if (!kind || !definition) return refuse({ kind: "changed" });
      const catalogue = choice.kind === "catalog" ? choice.choice : undefined;
      if (catalogue && (previous.listings?.get(connection)?.receipt.definition !== definition || !hasChoice(view, catalogue))) return refuse({ kind: "changed" });
      if (choice.kind === "typed" && kind !== "http") return refuse({ kind: "changed" });
      // The owner validates a typed ID, including an empty one.
      // An agent applies effort through its own thought-level option before the next prompt.
      const changes: Changes = choice.kind === "catalog" ? choice.choice : choice.kind === "typed" ? { connection, model: choice.id.trim() } : { effort: choice.effort };
      const receipt = { scope: session.scope };
      const target = { connection, definition, kind, selected, ...(catalogue ? { catalogue } : {}) };
      return { state: { ...previous, write: receipt, view: { ...view, error: undefined } }, write: { receipt, thread: view.thread, changes, target } };
    }
    case "written": return { state: previous.write === event.receipt ? { ...previous, write: undefined,
      view: { ...view, error: event.error } } : previous };
  }
}

type PickerHandle = Pick<ThreadHandle, "threadId" | "captureSavedSettings" | "savedSettings" | "savedSettingsPublication">;
type PickerOrigin = Pick<import("./conversation-binding").ConversationBinding, "handle" | "mounted" | "capture">;
type Inputs = { route: ReadonlySignal<Route>; handle: ReadonlySignal<PickerHandle | undefined>; selected: ReadonlySignal<string | undefined> };
type Data = Pick<ShellboyData, "owner" | "connection" | "capabilities"> & { operations: Pick<Operations, "modelList" | "setThreadModel" | "agentConnectionTest"> };
/** The Settings side of the shared model lists; the caller adds its configured pair and owns saving. */
export type ModelBrowse = { readonly view: ReadonlySignal<readonly ConnectionCatalogue[]>; observe(): () => void };
export class ModelPicker {
  private readonly state = signal(closedPicker);
  private readonly loaded = computed(() => {
    const owner = this.data.owner.value;
    return owner.state === "connected" && owner.info.instance_id && this.data.connection.value === "open"
      ? this.config.loadedConnections(owner.info.instance_id) : undefined;
  });
  private readonly demand = computed<Demand>(() => {
    const owner = this.data.owner.value, config = this.loaded.value;
    const { definitions, kinds } = readLoadedConnections(config?.loaded);
    const configStatus = config?.status ?? "unavailable";
    return { owner, qualified: configStatus === "ready", configStatus, definitions, kinds };
  });
  private readonly origin = signal<{ binding: PickerOrigin; current: () => boolean }>();
  private readonly handle = computed(() => {
    const origin = this.origin.value;
    if (!origin) return this.inputs.handle.value;
    return origin.binding.mounted.value && origin.current() ? origin.binding.handle : undefined;
  });
  private readonly settings = computed(() => this.currentSettings());
  private readonly submitBlocked = computed(() => !this.data.capabilities.value.includes("thread.settings") ? "thread.readOnly" as const : undefined);
  readonly view = computed(() => {
    const state = this.state.value, demand = this.demand.value;
    const connections = !demand.qualified ? state.view.connections : state.view.connections.filter(({ connection }) =>
      state.listings?.get(connection)?.receipt.definition === demand.definitions.get(connection));
    return { ...state.view, connections, submitBlocked: state.write ? "activity.actionPending" as const : this.submitBlocked.value, kinds: demand.kinds, qualified: demand.qualified, configStatus: demand.configStatus };
  });
  private readonly session = computed(() => this.state.value.session);
  private readonly requests = new Map<ListReceipt, Cancel>();
  private discoveryRequest?: { discovery: Discovery; cancel: Cancel } | undefined;
  private readonly stop: () => void;

  constructor(private readonly data: Data, private readonly config: Pick<ConfigEditor, "loadedConnections" | "settleLoadedConnections" | "ensure">, private readonly inputs: Inputs) {
    // The accepted lists follow the loaded configuration whether or not a picker is open.
    const stopConfigured = effect(() => {
      const demand = this.demand.value;
      untracked(() => this.advance({ type: "configured", demand }));
    });
    const stopList = effect(() => {
      const session = this.session.value;
      const demand = this.demand.value;
      const settings = session ? this.settings.value : undefined;
      untracked(() => { if (session) this.load(demand, settings); else this.retireRequests(); });
    });
    const stopScope = effect(() => {
      this.session.value;
      this.handle.value;
      this.inputs.route.value; this.inputs.selected.value; this.data.owner.value; this.data.connection.value;
      untracked(() => this.advance({ type: "scope", scope: this.scope() }));
    });
    this.stop = () => { stopConfigured(); stopList(); stopScope(); this.retireRequests(); };
  }
  private scope() {
    const route = this.inputs.route.peek(), handle = this.handle.peek(), owner = this.data.owner.peek();
    if (route.view !== "conversation" || !handle || owner.state !== "connected" || this.data.connection.peek() !== "open"
      || (!this.origin.peek() && this.inputs.selected.peek() !== handle.threadId)) return;
    return { route, handle, owner };
  }
  private advance(event: Event) {
    const next = transitionModelPicker(this.state.peek(), event);
    this.state.value = next.state;
    this.syncDiscovery();
    return next;
  }
  open(binding?: PickerOrigin) {
    this.origin.value = binding && { binding, current: binding.capture(() => true) };
    const scope = this.scope();
    if (!scope) { this.close(); return; }
    this.advance({ type: "open", scope });
    if (this.data.capabilities.peek().includes(CAPABILITY_CONFIG)) this.config.ensure();
  }
  close() { this.advance({ type: "close" }); this.origin.value = undefined; }
  dispose() { this.close(); this.stop(); }
  private retireRequests(keep?: ReadonlyMap<string, Listing>) {
    for (const [receipt, cancel] of this.requests) {
      if (keep?.get(receipt.connection)?.receipt === receipt) continue;
      this.requests.delete(receipt);
      cancel.cancel();
    }
  }
  private load(demand: Demand, settings: Settings | undefined) {
    const { state } = this.advance({ type: "list", scope: this.scope(), demand, settings });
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
    if (!cancel.cancelled) this.advance({ type: "listed", receipt, scope: this.scope(), demand: this.demand.peek(),
      settings: this.settings.peek(), outcome: this.listingOutcome(receipt, out) });
  }
  /**
   * One Settings chooser opening over the same accepted lists: `observe` reads each named connection once per
   * owner and definition, and `view` keeps the accepted rows until that connection's answer replaces them.
   */
  browse(names: () => readonly string[]): ModelBrowse {
    type Read = { owner: OwnerView; definition: string | undefined; cancel: Cancel; outcome?: ListingOutcome };
    const reads = signal<ReadonlyMap<string, Read>>(new Map());
    const read = async (connection: string, request: Read) => {
      const outcome = normalizeOutcome(this.listingOutcome({ connection }, await this.data.operations.modelList({ connection }, { cancel: request.cancel })));
      if (reads.peek().get(connection) !== request) return;
      reads.value = new Map(reads.peek()).set(connection, { ...request, outcome });
      if (request.definition && "ids" in outcome)
        this.advance({ type: "accepted", demand: this.demand.peek(), connection, definition: request.definition, list: outcome });
    };
    const cancel = (keep?: ReadonlyMap<string, Read>) => { for (const [connection, request] of reads.peek()) if (keep?.get(connection) !== request) request.cancel.cancel(); };
    return {
      view: computed(() => {
        const demand = this.demand.value, { accepted } = this.state.value, answers = reads.value;
        return names().map(connection => {
          const outcome = answers.get(connection)?.outcome, kind = demand.kinds.get(connection);
          return connectionCatalogue(connection, kind, { outcome, provisional: outcome && unconfirmed(kind, outcome), retained: acceptedList(accepted, demand, connection) });
        });
      }),
      observe: () => {
        const stop = effect(() => {
          const demand = this.demand.value, connections = names();
          untracked(() => {
            const next = new Map<string, Read>(), started = new Map<string, Read>();
            if (demand.owner.state === "connected" && demand.configStatus !== "pending") for (const connection of connections) {
              const definition = demand.definitions.get(connection), current = reads.peek().get(connection);
              const same = current?.owner === demand.owner && current.definition === definition;
              const request = same ? current : { owner: demand.owner, definition, cancel: new Cancel() };
              next.set(connection, request);
              if (!same) started.set(connection, request);
            }
            cancel(next);
            reads.value = next;
            for (const [connection, request] of started) void read(connection, request);
          });
        });
        return () => { stop(); cancel(); reads.value = new Map(); };
      },
    };
  }
  private listingOutcome(receipt: Pick<ListReceipt, "connection">, out: Awaited<ReturnType<Operations["modelList"]>>): ListingOutcome {
    const { connection } = receipt;
    return !out.ok ? { error: { operation: "model.list", error: out.error } }
      : out.value.connection !== connection ? { error: "invalid model catalog identity" }
      : { ids: out.value.models, names: out.value.names };
  }
  private syncDiscovery() {
    const discovery = this.state.peek().discovery;
    if (this.discoveryRequest && this.discoveryRequest.discovery !== discovery) {
      this.discoveryRequest.cancel.cancel();
      this.discoveryRequest = undefined;
    }
    if (this.discoveryRequest || !discovery || typeof discovery.phase !== "string"
      || !discoveryQualified(discovery, this.demand.peek(), this.settings.peek())) return;
    const cancel = new Cancel();
    this.discoveryRequest = { discovery, cancel };
    void this.sendDiscovery(discovery, discovery.phase, cancel);
  }
  private async sendDiscovery(discovery: Discovery, phase: "check" | "catalogue", cancel: Cancel) {
    const { connection, scope } = discovery.receipt;
    let sent = false;
    const instance = scope.owner.state === "connected" ? scope.owner.info.instance_id : null;
    const hooks = {
      ...(instance ? { selectedInstance: instance } : {}),
      canSend: () => !cancel.cancelled && this.state.peek().discovery === discovery && sameScope(scope, this.scope()) === true
        && discoveryQualified(discovery, this.demand.peek(), this.settings.peek()),
      onSent: () => { sent = true; },
    };
    let next: Discovery["phase"] | "unsent";
    if (phase === "check") {
      const check = await this.data.operations.agentConnectionTest(connection, hooks);
      next = classifyDiscoveryDispatch(sent, check, check => !check.ok ? { error: { operation: "read", error: check.error } }
        : !check.value.launchable ? { error: { reason: "agentConnection.checkUnavailable" } }
        : !check.value.protocolSupported ? { error: { reason: "agentConnection.unsupportedProtocol" } } : "catalogue");
    } else {
      const listing = await this.data.operations.modelList({ thread_id: scope.handle.threadId, connection }, { ...hooks, cancel });
      next = classifyDiscoveryDispatch(sent, listing, reply => this.listingOutcome(discovery.receipt, reply));
    }
    if (this.discoveryRequest?.cancel !== cancel) return;
    this.discoveryRequest = undefined;
    this.advance({ type: "discovered", discovery, outcome: next, scope: this.scope(), demand: this.demand.peek(), settings: this.settings.peek() });
  }
  private currentSettings() {
    const handle = this.handle.value;
    const receipt = handle?.captureSavedSettings();
    return receipt && receipt.threadId === handle?.threadId && receipt.isCurrent() ? receipt : undefined;
  }
  async write(choice: Extract<Event, { type: "write" }>["choice"]) {
    const demand = this.demand.peek();
    // Without a scope the picker is closed (the scope effect retires its session), so there is no outcome slot.
    const scope = this.scope();
    const permitted = () => this.data.capabilities.peek().includes("thread.settings");
    const shown = scope && this.handle.peek()?.savedSettings.peek();
    const { write } = this.advance({ type: "write", scope, demand, permitted: permitted(), connection: shown ? shown.connection : undefined, choice });
    if (!write || !scope) return;
    const handle = this.handle.peek()!;
    const active = () => this.state.peek().write === write.receipt && sameScope(write.receipt.scope, this.scope()) === true;
    const { target } = write;
    const finish = (error?: SubmitError) => this.advance({ type: "written", receipt: write.receipt, scope: this.scope(), error });
    // The write waits for a config read in flight and plans from the page it accepts; the view keeps the last accepted page (#532).
    const configPublication = this.config.settleLoadedConnections();
    const settingsPublication = handle.savedSettingsPublication();
    if (configPublication || settingsPublication) await Promise.all([configPublication, settingsPublication]);
    const settings = this.currentSettings();
    const fresh = this.demand.peek();
    const current = () => active() && this.demand.peek() === fresh && permitted();
    if (!settings || !current() || !fresh.qualified) { finish({ kind: "unavailable" }); return; }
    if (fresh.definitions.get(target.connection) !== target.definition || fresh.kinds.get(target.connection) !== target.kind
      || target.catalogue && !hasChoice(this.state.peek().view, target.catalogue)
      || target.selected && settings.connection !== target.connection) {
      finish({ kind: "changed" });
      return;
    }
    let sent = false;
    const out = await this.data.operations.setThreadModel(write.thread, write.changes, {
      canSend: () => current() && settings.isCurrent(),
      onSent: () => { sent = true; },
    });
    // The committed answer is what the chip shows; a later, older re-read cannot replace it.
    if (out.ok) { settings.commit(out.value); finish(); }
    else if (!sent && (!current() || !settings.isCurrent())) finish({ kind: "unavailable" });
    else finish({ kind: "owner", error: out.error });
  }
}
