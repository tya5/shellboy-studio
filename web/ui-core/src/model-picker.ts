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
type Demand = { owner: OwnerView; definitions: ReadonlyMap<string, object>; kinds: Kinds };
type ListReceipt = Receipt & { demand: Demand };
type Kinds = ReadonlyMap<string, "agent" | "http">;
export function catalogueChoices(catalogue: readonly Catalogue[], kinds: Kinds): Choice[] {
  return catalogue.flatMap(({ connection, ids }) => {
    const kind = kinds.get(connection);
    if (!kind) return [];
    return (kind === "agent" && !ids.length ? [""] : ids).map(model => ({ connection, model }));
  });
}
type View = { open: boolean; thread: string; connection?: string; catalogue: Catalogue[]; catalogErrors: string[]; loading: boolean; saving: boolean; error?: string | undefined };
export type PickerState = { session?: Receipt | undefined; list?: ListReceipt | undefined; demand?: Demand; write?: Receipt | undefined; view: View };
export const closedPicker: PickerState = { view: { open: false, thread: "", catalogue: [], catalogErrors: [], loading: false, saving: false } };
type Event = { type: "scope"; scope: PickerScope | undefined } | { type: "open"; scope: PickerScope; connection?: string } | { type: "close" }
  | { type: "list"; scope: PickerScope | undefined; demand: Demand }
  | { type: "listed"; scope: PickerScope | undefined; receipt: ListReceipt; demand: Demand; catalogue: Catalogue[]; errors: string[] }
  | { type: "write"; scope: PickerScope | undefined; permitted: boolean; demand: Demand; choice: { kind: "catalog"; choice: Choice } | { kind: "typed"; id: string; connection?: string | undefined } | { kind: "effort"; effort: string } }
  | { type: "written"; scope: PickerScope | undefined; receipt: Receipt; error?: string | undefined };

function sameScope(a: PickerScope, b: PickerScope | undefined) {
  return b && a.owner === b.owner && a.handle === b.handle && a.route === b.route;
}

export function transitionModelPicker(previous: PickerState, event: Event): { state: PickerState; write?: { receipt: Receipt; thread: string; changes: Changes } } {
  if (event.type === "open") return { state: { session: { scope: event.scope }, view: { ...closedPicker.view, open: true, thread: event.scope.handle.threadId, ...(event.connection && { connection: event.connection }) } } };
  if (event.type === "close" || previous.session && !sameScope(previous.session.scope, event.scope)) {
    return { state: previous.session ? { view: { ...previous.view, open: false, catalogue: [], catalogErrors: [] } } : previous };
  }
  const { view, session } = previous;
  if (!session) return { state: previous };
  switch (event.type) {
    case "scope": return { state: previous };
    case "list": if (event.demand.owner !== session.scope.owner) return { state: previous }; else return { state: { ...previous, demand: event.demand, list: { scope: session.scope, demand: event.demand }, view: { ...view, catalogue: [], catalogErrors: [], loading: true } } };
    case "listed": return { state: previous.list === event.receipt && event.receipt.demand === event.demand ? { ...previous, list: undefined,
      view: { ...view, loading: false, catalogue: event.catalogue, catalogErrors: event.errors } } : previous };
    case "write": {
      if (!event.permitted || previous.write) return { state: previous };
      const { choice } = event;
      let changes: Changes;
      if (choice.kind === "catalog") {
        if (!catalogueChoices(previous.demand === event.demand ? view.catalogue : [], event.demand.kinds).some(row => row.connection === choice.choice.connection && row.model === choice.choice.model)) return { state: previous };
        changes = choice.choice;
      } else if (choice.kind === "typed") {
        const model = choice.id.trim();
        if (!model || !choice.connection || event.demand.kinds.get(choice.connection) !== "http") return { state: previous };
        changes = { connection: choice.connection, model };
      } else {
        if (!view.connection || event.demand.kinds.get(view.connection) !== "http") return { state: previous };
        changes = { effort: choice.effort };
      }
      const receipt = { scope: session.scope };
      return { state: { ...previous, write: receipt, view: { ...view, saving: true, error: undefined } }, write: { receipt, thread: view.thread, changes } };
    }
    case "written": return { state: previous.write === event.receipt ? { ...previous, write: undefined,
      view: { ...view, saving: false, error: event.error } } : previous };
  }
}

type PickerHandle = Pick<ThreadHandle, "threadId" | "captureDetail" | "detail">;
type Inputs = { route: ReadonlySignal<Route>; handle: ReadonlySignal<PickerHandle | undefined>; selected: ReadonlySignal<string | undefined> };
type Data = Pick<ShellboyData, "owner" | "connection" | "capabilities"> & { operations: Pick<Operations, "modelList" | "setThreadModel"> };
export class ModelPicker {
  private readonly state = signal(closedPicker);
  private readonly loaded = computed(() => {
    const owner = this.data.owner.value;
    return owner.state === "connected" && owner.info.instance_id && this.data.connection.value === "open"
      ? this.config.loadedConnections(owner.info.instance_id) : undefined;
  });
  private readonly demand = computed<Demand>(() => {
    const owner = this.data.owner.value, config = this.loaded.value;
    const definitions = new Map<string, object>();
    const kinds = new Map<string, "agent" | "http">();
    if (config && typeof config === "object" && !Array.isArray(config)) {
      for (const [name, entry] of Object.entries(config)) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const kind = (entry as { kind?: unknown }).kind;
        if (kind === "agent" || kind === "http" || kind === undefined) {
          definitions.set(name, entry);
          kinds.set(name, kind ?? "http");
        }
      }
    }
    return { owner, definitions, kinds };
  });
  readonly view = computed(() => {
    const state = this.state.value, demand = this.demand.value;
    return { ...state.view, ...(state.demand !== demand ? { catalogue: [], catalogErrors: [] } : {}), kinds: demand.kinds };
  });
  private readonly session = computed(() => this.state.value.session);
  private observation?: NonNullable<ReturnType<ThreadHandle["captureDetail"]>>;
  private readonly stop: () => void;

  constructor(private readonly data: Data, private readonly config: Pick<ConfigEditor, "loadedConnections" | "ensure">, private readonly inputs: Inputs) {
    const stopList = effect(() => {
      const session = this.session.value;
      const demand = this.demand.value;
      if (session) return untracked(() => this.load(demand));
    });
    const stopScope = effect(() => {
      this.session.value;
      this.inputs.handle.value?.detail.value;
      this.inputs.route.value; this.inputs.selected.value; this.data.owner.value; this.data.connection.value;
      untracked(() => this.advance({ type: "scope", scope: this.scope() }));
    });
    this.stop = () => { stopList(); stopScope(); };
  }
  private scope() {
    const route = this.inputs.route.peek(), handle = this.inputs.handle.peek(), owner = this.data.owner.peek();
    if (route.view !== "conversation" || !handle || owner.state !== "connected" || this.data.connection.peek() !== "open"
      || this.inputs.selected.peek() !== handle.threadId || this.observation?.value.thread_id !== handle.threadId || !this.observation.isCurrent()) return;
    return { route, handle, owner };
  }
  private advance(event: Event) {
    const next = transitionModelPicker(this.state.peek(), event);
    if (!next.state.session) this.observation = undefined;
    this.state.value = next.state;
    return next;
  }
  open() {
    this.observation = this.inputs.handle.peek()?.captureDetail();
    const scope = this.scope();
    if (!scope) { this.close(); return; }
    this.advance({ type: "open", scope, connection: this.observation!.value.connection });
    if (this.data.capabilities.peek().includes(CAPABILITY_CONFIG)) this.config.ensure();
  }
  close() { this.observation = undefined; this.advance({ type: "close" }); }
  dispose() { this.close(); this.stop(); }
  private load(demand: Demand) {
    const { state } = this.advance({ type: "list", scope: this.scope(), demand });
    const receipt = state.list;
    if (!receipt) return;
    const cancel = new Cancel();
    void Promise.all([...demand.definitions.keys()].sort().map(async (connection): Promise<{ entry: Catalogue } | { error: string }> => {
      const out = await this.data.operations.modelList({ thread_id: state.view.thread, connection }, { cancel });
      if (!out.ok) return { error: `${connection}: ${out.error.message}` };
      if (out.value.connection !== connection) {
        return { error: `${connection}: invalid model catalog identity` };
      }
      return { entry: { connection, ids: [...new Set(out.value.models)].sort() } };
    })).then(results => this.advance({ type: "listed", receipt, scope: this.scope(), demand: this.demand.peek(),
      catalogue: results.flatMap(result => "entry" in result ? [result.entry] : []), errors: results.flatMap(result => "error" in result ? [result.error] : []) }));
    return () => cancel.cancel();
  }
  async write(choice: Extract<Event, { type: "write" }>["choice"]) {
    const { write } = this.advance({ type: "write", scope: this.scope(), demand: this.demand.peek(), permitted: this.data.capabilities.peek().includes("thread.settings"), choice });
    if (!write) return;
    const out = await this.data.operations.setThreadModel(write.thread, write.changes);
    const error = out.ok ? undefined : out.error.message;
    this.advance({ type: "written", receipt: write.receipt, scope: this.scope(), error });
  }
}
