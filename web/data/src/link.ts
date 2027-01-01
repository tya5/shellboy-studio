import type { NamedWatch } from "./named-request-cut";
// One shared bridge connection: call correlation, a bounded call scheduler, frame fan-out.
// No view logic here; the store (store.ts) interprets frames.
import { signal, type ReadonlySignal } from "@preact/signals-core";
import { fromBridgeError, type OpError } from "./errors";
import type { ClientFrame, OwnerResponse, ServerFrame } from "./protocol";
import type { ConnectionRefusal, EnrolledChanges, Transport } from "./transport";

/**
 * Calls on the wire at once. Equals the bridge's per-session running bound
 * (`ws::SESSION_IN_FLIGHT` = 4), so the bridge never has to queue or answer `busy`
 * for this client. A limit, not a performance claim.
 */
export const MAX_IN_FLIGHT = 4;
/** Calls waiting here (queued + in flight). Beyond it a call fails locally with `busy`. */
export const MAX_OUTSTANDING = 256;

export type ConnectionState = "connecting" | "open" | "closed";

export type LinkEvent =
  | { kind: "enrolled_changes"; changes: EnrolledChanges }
  | { kind: "open" }
  | { kind: "closed" }
  | { kind: "frame"; frame: Exclude<ServerFrame, { t: "result" | "operation_id" | "measurement_retired" }> }
  | { kind: "invalid_frame"; reason: string };

export type CallReply =
  | { ok: true; response: OwnerResponse }
  | { ok: false; error: OpError };

type WireReply = CallReply | { ok: true; retired: true };
const measurementReply = (reply: WireReply) => reply;

export interface CallOptions {
  /** Present for mutations. Sent as `operation_id` and reused on retry. */
  operationId?: string;
  /** Mutations jump ahead of queued reads. */
  mutation?: boolean;
  selectedInstance?: string;
  /** Called when the call is written to the socket (it can no longer be dropped silently). */
  onSent?: () => void;
  canSend?: () => boolean;
  onOperationId?: (operationId: string) => void;
  /**
   * A call that waits for something and holds no owner connection, such as an app's change hints. It goes
   * out at once and doesn't take one of the `MAX_IN_FLIGHT` slots, which would starve ordinary reads.
   */
  waits?: boolean;
}

export interface CallHandle {
  promise: Promise<CallReply>;
  /** Drop the call. A call already sent also gets a `cancel` frame; its result is discarded. */
  cancel(): void;
}

interface Pending {
  id: number;
  frame: ClientFrame & { t: "call" };
  mutation: boolean;
  operationId?: string;
  onSent?: () => void;
  canSend?: () => boolean;
  onOperationId?: (operationId: string) => void;
  sent: boolean;
  resolve: (r: WireReply) => void;
}

function unconfirmed(pending: Pending, message: string, reason?: string): OpError {
  return { kind: "unconfirmed", diagnosticText: message, ...(pending.operationId ? { operationId: pending.operationId } : {}), ...(reason !== undefined && { reason }) };
}

/**
 * The bridge actions a screen may take (Studio 558 step 12). Each passes the bridge's refusal and result
 * through unchanged; screens get no generic `call`.
 */
export interface BridgeActions {
  launcherAction(action: import("./protocol").LauncherAction, instance?: string): boolean;
  rescueAction(request: import("./protocol").RescueRequest): Promise<CallReply>;
  /** Quit Studio through the desktop bridge. */
  studioExit(): Promise<CallReply>;
  /** Close this tab's link (after an accepted quit). */
  stop(): void;
  studioStorage(request: { action: "list" } | { action: "delete"; group: import("./protocol").StudioStorageGroup }): Promise<CallReply>;
  managedMaintenance(intent: { action: import("./protocol").MaintenanceAction; intent_id: string }, instance: string, canSend: () => boolean): Promise<CallReply>;
  setReleasePreference(enabled: boolean): Promise<CallReply>;
}

export class Link implements BridgeActions {
  private nextId = 1;
  private queue: Pending[] = [];
  private inFlight = new Map<number, Pending>();
  /** Those in `inFlight` that don't count against `MAX_IN_FLIGHT`. */
  private waiting = new Set<number>();
  private listeners = new Set<(e: LinkEvent) => void>();
  private readonly conn = signal<ConnectionState>("closed");
  private readonly refused = signal<ConnectionRefusal | undefined>(undefined);
  private started = false;

  constructor(private readonly transport: Transport) {}

  /** Connection to the bridge (not to the owner; see the store's `owner`). */
  get connection(): ReadonlySignal<ConnectionState> {
    return this.conn;
  }
  /** What Studio said this browser needs. Only an opened connection clears it. */
  get refusal(): ReadonlySignal<ConnectionRefusal | undefined> {
    return this.refused;
  }

  subscribe(listener: (e: LinkEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.conn.value = "connecting";
    this.transport.start({
      onOpen: () => {
        this.conn.value = "open";
        this.refused.value = undefined;
        this.emit({ kind: "open" });
      },
      onClose: () => this.onClose(),
      onRefused: refusal => { this.refused.value = refusal; },
      onEnrolledChanges: changes => this.emit({ kind: "enrolled_changes", changes }),
      onInvalidFrame: (reason, call) => {
        if (call !== undefined) this.onUnreadableResult(call, reason);
        this.emit({ kind: "invalid_frame", reason });
      },
      onFrame: (frame) => {
        if (frame.t === "result" || frame.t === "measurement_retired") this.onResult(frame);
        else if (frame.t === "operation_id") this.onOperationId(frame);
        else this.emit({ kind: "frame", frame });
      },
    });
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.transport.stop();
    this.conn.value = "closed";
  }

  /** Replace this tab's subscription. WebSocket drops while down; enrolled transport retains current demand. */
  watch(threadIds: string[], list: boolean, named?: NamedWatch): boolean {
    return this.transport.send({ t: "watch", thread_ids: threadIds, list, ...(named && { named }) });
  }

  selectExecution(selection: number, threadId: string | null): boolean {
    return this.transport.send({ t: "execution_select", selection, thread_id: threadId });
  }

  rescueAction(request: import("./protocol").RescueRequest): Promise<CallReply> {
    return this.call("rescue.action", request, { mutation: true }).promise;
  }

  /** Ask the desktop bridge to quit Studio; the bridge accepts or refuses on this call.
   * It is bridge-local, so it is sent at once rather than queued behind owner calls. */
  studioExit(): Promise<CallReply> {
    return this.call("bridge.studio_exit", undefined, { mutation: true, waits: true }).promise;
  }

  studioStorage(request: { action: "list" } | { action: "delete"; group: import("./protocol").StudioStorageGroup }): Promise<CallReply> {
    return this.call("bridge.studio_storage", request, { mutation: request.action === "delete" }).promise;
  }

  managedMaintenance(intent: { action: import("./protocol").MaintenanceAction; intent_id: string }, instance: string, canSend: () => boolean): Promise<CallReply> {
    return this.call("bridge.managed_maintenance", intent, { mutation: true, selectedInstance: instance, canSend }).promise;
  }

  setReleasePreference(enabled: boolean): Promise<CallReply> {
    return this.call("bridge.release_preference.set", { enabled }, { mutation: true }).promise;
  }

  launcherAction(action: import("./protocol").LauncherAction, instance?: string): boolean {
    return this.conn.peek() === "open" && this.transport.send({ t: "launcher", action, ...(instance ? { instance_id: instance } : {}) });
  }

  private readonly measurementSlots = signal(new Set<string>());
  measurementBlocked(instance: string): boolean { return this.measurementSlots.value.has(instance); }

  measurementCall(threadId: string, instance: string, operationId: string) {
    if (this.measurementSlots.peek().has(instance)) {
      const promise = Promise.resolve<CallReply>({ ok: false, error: { kind: "busy", diagnosticText: "Measurement has not settled" } });
      return { promise, cancelUnsent: () => {}, wasSent: () => false };
    }
    this.measurementSlots.value = new Set(this.measurementSlots.peek()).add(instance);
    let sent = false;
    const call = this.callWire("thread.size", { thread_id: threadId }, {
      selectedInstance: instance, operationId, mutation: false, onSent: () => { sent = true; },
    }, measurementReply, true);
    const promise = call.promise.then(reply => {
      if (!sent || reply.ok || reply.error.kind !== "connection_lost" && reply.error.kind !== "invalid_response") {
        const held = new Set(this.measurementSlots.peek());
        held.delete(instance);
        this.measurementSlots.value = held;
      }
      return reply;
    });
    return { promise, cancelUnsent: () => { if (!sent) call.cancel(); }, wasSent: () => sent };
  }

  stopMeasurement(operationId: string, instance: string) {
    return this.callWire("bridge.thread_size.stop", { operation_id: operationId }, { selectedInstance: instance, waits: true }, measurementReply).promise;
  }

  call(command: string, args: unknown, options: CallOptions = {}): CallHandle {
    return this.callWire(command, args, options, (reply): CallReply => "retired" in reply
      ? { ok: false, error: { kind: "invalid_response", diagnosticText: "Unexpected measurement retirement" } }
      : reply);
  }

  private callWire<T>(command: string, args: unknown, options: CallOptions, project: (reply: WireReply) => T, retireUnsent = false) {
    const mutation = options.mutation ?? options.operationId !== undefined;
    let resolve!: (r: WireReply) => void;
    const promise = new Promise<T>(settle => { resolve = reply => settle(project(reply)); });
    const fail = (error: OpError) => {
      resolve({ ok: false, error });
      return { promise, cancel() {} };
    };
    if (this.conn.value !== "open")
      return fail({ kind: "not_connected", diagnosticText: "not connected to Studio" });
    if (this.queue.length + this.inFlight.size >= MAX_OUTSTANDING)
      return fail({ kind: "busy", diagnosticText: "too many calls waiting" });
    const id = this.nextId++;
    const frame: ClientFrame & { t: "call" } = { t: "call", id, command, args };
    if (options.operationId !== undefined) frame.operation_id = options.operationId;
    if (options.selectedInstance !== undefined) frame.selected_instance = options.selectedInstance;
    const p: Pending = {
      id,
      frame,
      mutation,
      sent: false,
      resolve,
      ...(options.operationId !== undefined && { operationId: options.operationId }),
      ...(options.onSent && { onSent: options.onSent }),
      ...(options.canSend && { canSend: options.canSend }),
      ...(options.onOperationId && { onOperationId: options.onOperationId }),
    };
    if (mutation) {
      // Behind earlier queued mutations, ahead of reads.
      let at = 0;
      while (at < this.queue.length && this.queue[at]!.mutation) at++;
      this.queue.splice(at, 0, p);
    } else this.queue.push(p);
    if (options.waits) {
      this.queue.pop();
      this.inFlight.set(id, p);
      this.waiting.add(id);
      if (!this.transport.send(p.frame)) {
        this.inFlight.delete(id);
        this.waiting.delete(id);
        return fail({ kind: "not_connected", diagnosticText: "not connected to Studio" });
      }
      p.sent = true;
    } else this.pump();
    return {
      promise,
      cancel: () => {
        const q = this.queue.indexOf(p);
        if (q >= 0) this.queue.splice(q, 1);
        else if (this.inFlight.delete(id)) {
          this.waiting.delete(id);
          this.transport.send({ t: "cancel", id });
          this.pump();
        } else return;
        resolve(q >= 0 && retireUnsent
          ? { ok: true, retired: true }
          : { ok: false, error: { kind: "cancelled", diagnosticText: "cancelled" } });
      },
    };
  }

  private pump(): void {
    while (this.inFlight.size - this.waiting.size < MAX_IN_FLIGHT && this.queue.length > 0) {
      const p = this.queue.shift()!;
      if (p.canSend && !p.canSend()) {
        p.resolve({ ok: false, error: { kind: "cancelled", diagnosticText: "Write cancelled before dispatch" } });
        continue;
      }
      this.inFlight.set(p.id, p);
      if (!this.transport.send(p.frame)) {
        // Closed between check and send: nothing reached the bridge.
        this.inFlight.delete(p.id);
        p.resolve({ ok: false, error: { kind: "not_connected", diagnosticText: "not connected to Studio" } });
        continue;
      }
      p.sent = true;
      p.onSent?.();
    }
  }

  private onOperationId(frame: Extract<ServerFrame, { t: "operation_id" }>): void {
    const pending = this.inFlight.get(frame.id);
    if (!pending || !pending.mutation || pending.operationId !== undefined) return;
    pending.operationId = frame.operation_id;
    pending.onOperationId?.(frame.operation_id);
  }

  private onResult(frame: Extract<ServerFrame, { t: "result" | "measurement_retired" }>): void {
    const p = this.inFlight.get(frame.id);
    if (!p) return; // cancelled or unknown: discard
    this.inFlight.delete(frame.id);
    this.waiting.delete(frame.id);
    if (frame.t === "measurement_retired") {
      p.resolve(p.frame.command === "thread.size" || p.frame.command === "bridge.thread_size.stop"
        ? { ok: true, retired: true }
        : { ok: false, error: { kind: "invalid_response", diagnosticText: "Unexpected measurement retirement" } });
      this.pump();
      return;
    }
    const ownerError = frame.error?.owner_error ?? frame.response?.error;
    const details = ownerError?.details;
    if (p.mutation && p.sent && ownerError && details && typeof details === "object"
      && "request_may_have_been_applied" in details && details.request_may_have_been_applied === true) {
      const reason = "reason" in details && typeof details.reason === "string" ? details.reason : undefined;
      p.resolve({ ok: false, error: unconfirmed(p, ownerError.message, reason) });
    } else if (p.mutation && p.sent && frame.error?.code === "call_lost") {
      // The bridge lost the call after dispatch: the mutation may have been applied.
      p.resolve({ ok: false, error: unconfirmed(p, frame.error.message) });
    } else if (frame.error) p.resolve({ ok: false, error: fromBridgeError(frame.error) });
    // parseServerFrame admits a result only with a response or an error.
    else p.resolve({ ok: true, response: frame.response! });
    this.pump();
  }

  /** A result for this call arrived but cannot be read: the call settles, it is not left waiting. */
  private onUnreadableResult(id: number, reason: string): void {
    const p = this.inFlight.get(id);
    if (!p) return;
    this.inFlight.delete(id);
    this.waiting.delete(id);
    p.resolve({ ok: false, error: p.mutation && p.sent
      ? unconfirmed(p, `unreadable reply (${reason}); the mutation may have been applied`)
      : { kind: "invalid_response", diagnosticText: reason } });
    this.pump();
  }

  private onClose(): void {
    this.conn.value = this.started ? "connecting" : "closed";
    const lost = [...this.inFlight.values()];
    const queued = this.queue;
    this.inFlight.clear();
    this.waiting.clear();
    this.queue = [];
    for (const p of lost)
      p.resolve({
        ok: false,
        error:
          p.mutation && p.sent
            ? unconfirmed(p, "connection lost after sending; the mutation may have been applied")
            : { kind: "connection_lost", diagnosticText: "connection lost before the reply" },
      });
    for (const p of queued)
      p.resolve({ ok: false, error: { kind: "not_connected", diagnosticText: "connection closed before sending" } });
    this.emit({ kind: "closed" });
  }

  private emit(e: LinkEvent): void {
    for (const l of [...this.listeners]) l(e);
  }
}
