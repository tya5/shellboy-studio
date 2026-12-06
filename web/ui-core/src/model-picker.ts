import { computed, effect, signal, untracked } from "@preact/signals-core";
import { Cancel, type Operations, type OwnerView, type ShellboyData, type ThreadHandle } from "../../data/src";
import { CAPABILITY_CONFIG, valueAt, type ConfigEditor } from "./config";
import type { Route } from "./route";
import type { ReadonlySignal } from "@preact/signals-core";

type Choice = { connection: string; model: string };
type Changes = Parameters<Operations["setThreadModel"]>[1];
export type PickerScope = { route: Route; owner: OwnerView; handle: Pick<ThreadHandle, "threadId"> };
type Receipt = { scope: PickerScope };
type View = { open: boolean; thread: string; models: Choice[]; catalogErrors: string[]; loading: boolean; saving: boolean; error?: string | undefined };
export type PickerState = { session?: Receipt | undefined; list?: Receipt | undefined; write?: Receipt | undefined; view: View };
export const closedPicker: PickerState = { view: { open: false, thread: "", models: [], catalogErrors: [], loading: false, saving: false } };
type Event = { type: "scope"; scope: PickerScope | undefined } | { type: "open"; scope: PickerScope } | { type: "close" }
  | { type: "list"; scope: PickerScope | undefined }
  | { type: "listed"; scope: PickerScope | undefined; receipt: Receipt; models: Choice[]; errors: string[] }
  | { type: "write"; scope: PickerScope | undefined; permitted: boolean; choice: { kind: "catalog"; choice: Choice } | { kind: "typed"; id: string; connection?: string | undefined } | { kind: "effort"; effort: string } }
  | { type: "written"; scope: PickerScope | undefined; receipt: Receipt; error?: string | undefined };

function sameScope(a: PickerScope, b: PickerScope | undefined) {
  return b && a.owner === b.owner && a.handle === b.handle && a.route === b.route;
}

export function transitionModelPicker(previous: PickerState, event: Event): { state: PickerState; write?: { receipt: Receipt; thread: string; changes: Changes } } {
  if (event.type === "open") return { state: { session: { scope: event.scope }, view: { ...closedPicker.view, open: true, thread: event.scope.handle.threadId } } };
  if (event.type === "close" || previous.session && !sameScope(previous.session.scope, event.scope)) {
    return { state: previous.session ? { view: { ...previous.view, open: false, models: [], catalogErrors: [] } } : previous };
  }
  const { view, session } = previous;
  if (!session) return { state: previous };
  switch (event.type) {
    case "scope": return { state: previous };
    case "list": return { state: { ...previous, list: { scope: session.scope }, view: { ...view, models: [], catalogErrors: [], loading: true } } };
    case "listed": return { state: previous.list === event.receipt ? { ...previous, list: undefined,
      view: { ...view, loading: false, models: event.models, catalogErrors: event.errors } } : previous };
    case "write": {
      if (!event.permitted || previous.write) return { state: previous };
      const { choice } = event;
      let changes: Changes;
      if (choice.kind === "catalog") {
        if (!view.models.some(row => row.connection === choice.choice.connection && row.model === choice.choice.model)) return { state: previous };
        changes = choice.choice;
      } else if (choice.kind === "typed") {
        const model = choice.id.trim();
        if (!model || !choice.connection) return { state: previous };
        changes = { connection: choice.connection, model };
      } else changes = { effort: choice.effort };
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
  readonly view = computed(() => this.state.value.view);
  readonly agents = computed(() => {
    const values = this.config.read.value.value?.loaded.values;
    const connections = values?.connections;
    const names = connections && typeof connections === "object" ? Object.keys(connections) : [];
    const rows = this.view.value.models;
    return new Map(names.filter(name => valueAt(values, ["connections", name, "kind"]) === "agent")
      .map(name => [name, rows.filter(row => row.connection === name && row.model).map(row => row.model)] as const));
  });
  private readonly session = computed(() => this.state.value.session);
  private observation?: NonNullable<ReturnType<ThreadHandle["captureDetail"]>>;
  private readonly stop: () => void;

  constructor(private readonly data: Data, private readonly config: Pick<ConfigEditor, "read" | "ensure">, private readonly inputs: Inputs) {
    const connections = computed(() => {
      if (!this.session.value) return "";
      const config = this.config.read.value.value?.loaded.values?.connections;
      return JSON.stringify([...new Set([this.observation?.value.connection,
        ...Object.keys(config && typeof config === "object" ? config : {})])].filter(Boolean).sort());
    });
    const stopList = effect(() => {
      const session = this.session.value;
      const cut = connections.value;
      if (session && cut) return untracked(() => this.load(JSON.parse(cut) as string[]));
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
    this.advance({ type: "open", scope });
    if (this.data.capabilities.peek().includes(CAPABILITY_CONFIG)) this.config.ensure();
  }
  close() { this.observation = undefined; this.advance({ type: "close" }); }
  dispose() { this.close(); this.stop(); }
  private load(connections: string[]) {
    const { state } = this.advance({ type: "list", scope: this.scope() });
    const receipt = state.list;
    if (!receipt) return;
    const cancel = new Cancel();
    void Promise.all(connections.map(async connection => {
      const out = await this.data.operations.modelList({ thread_id: state.view.thread, connection }, { cancel });
      if (!out.ok) return { models: [], error: `${connection}: ${out.error.message}` };
      if (out.value.connection !== connection) return { models: [], error: `${connection}: invalid model catalog connection` };
      const ids = [...new Set(out.value.models)].sort();
      return { models: (out.value.api === "agent" && !ids.length ? [""] : ids).map(model => ({ connection, model })) };
    })).then(results => this.advance({ type: "listed", receipt, scope: this.scope(),
      models: results.flatMap(result => result.models), errors: results.flatMap(result => result.error ? [result.error] : []) }));
    return () => cancel.cancel();
  }
  async write(choice: Extract<Event, { type: "write" }>["choice"]) {
    if ((choice.kind === "typed" && choice.connection && this.agents.peek().has(choice.connection))
      || (choice.kind === "effort" && this.agents.peek().has(this.observation?.value.connection ?? ""))) return;
    const { write } = this.advance({ type: "write", scope: this.scope(), permitted: this.data.capabilities.peek().includes("thread.settings"), choice });
    if (!write) return;
    const out = await this.data.operations.setThreadModel(write.thread, write.changes);
    const error = out.ok ? undefined : out.error.message;
    this.advance({ type: "written", receipt: write.receipt, scope: this.scope(), error });
  }
}
