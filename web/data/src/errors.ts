import type { ReadProvenance, ThreadReadProvenance } from "./owner-context";
import type { ApiError, BridgeError } from "./protocol";

/** Why an operation did not produce a value. Presentation chooses wording; kinds are stable. */
export type OpError =
  /** Nothing was sent: no open socket. Safe to retry, also for mutations. */
  | { kind: "not_connected"; diagnosticText: string }
  | { kind: "not_applied"; diagnosticText: string }
  /** A read was sent and the socket closed before the reply. Re-read. */
  | { kind: "connection_lost"; diagnosticText: string }
  /** A mutation was sent and the reply is lost. Check `operation.get` if Link knows the ID. */
  /** `reason`: the owner's `details.reason` when it said the request may have been applied. */
  | { kind: "unconfirmed"; diagnosticText: string; operationId?: string; reason?: string }
  /** The data layer's own queue bound or the bridge's `busy`; retry on user action. */
  | { kind: "busy"; diagnosticText: string }
  /** Failure of the bridge itself (not allowed, invalid call, ...). */
  | { kind: "bridge"; code: string; diagnosticText: string }
  /** The owner answered with an error (or its own call failed, see `code`). */
  | { kind: "owner"; code: string; diagnosticText: string; hint?: string; details?: unknown }
  /** A reply the data layer cannot decode. Loud on purpose; never papered over. */
  | { kind: "invalid_response"; diagnosticText: string; reason?: "input-bound" | "cyclic-input" | "invalid-input" }
  | { kind: "cancelled"; diagnosticText: string };

export function lostConnection(error: OpError | undefined): boolean {
  return error?.kind === "not_connected" || error?.kind === "connection_lost";
}

type OperationIdentity = {
  /** Submitted mutation ID, retained even when no owner reply arrives. */
  operationId?: string;
  /** ID supplied in an owner response, never inferred from the request. */
  ownerOperationId?: string;
};

export type Outcome<T> = OperationIdentity & (
  | { ok: true; value: T }
  | { ok: false; error: OpError }
);

/** The source of a read that entered the bound pipeline, including retired settlements. */
export type AdmittedRead<T, Source extends ReadProvenance = ReadProvenance> = Outcome<T> & { readonly source: Source };
export type ReadRejection = { ok: false; error: OpError; readonly source?: never };
export type ReadOutcome<T, Source extends ReadProvenance = ReadProvenance> = AdmittedRead<T, Source> | ReadRejection;
export type ThreadReadOutcome<T> = ReadOutcome<T, ThreadReadProvenance>;

export const fromApiError = (e: ApiError): OpError => ({
  kind: "owner",
  code: e.code,
  diagnosticText: e.message,
  ...(e.hint !== undefined && { hint: e.hint }),
  ...(e.details !== undefined && { details: e.details }),
});

export function fromBridgeError(e: BridgeError): OpError {
  if (e.code === "busy") return { kind: "busy", diagnosticText: e.message };
  if (e.owner_error) return fromApiError(e.owner_error);
  return { kind: "bridge", code: e.code, diagnosticText: e.message };
}
