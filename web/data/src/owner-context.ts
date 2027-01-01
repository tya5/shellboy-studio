import type { ConnectionRefusal } from "./transport";

/** The enrolled bridge for a data store; not the current Core instance or a credential. */
export interface OwnerContext {
  readonly endpoint: string;
}

export interface ThreadContext {
  readonly owner: OwnerContext;
  readonly threadId: string;
}

export type OwnerAvailability = "connected" | "connecting" | "ownerDown" | ConnectionRefusal;

/** What the person must do before this browser can connect, when Studio said so. */
export const connectionRefusal = (availability: OwnerAvailability): ConnectionRefusal | undefined =>
  availability === "token" || availability === "signedOut" ? availability : undefined;

interface ReadStamp {
  readonly owner: OwnerContext;
  readonly generation: number;
  readonly availability: OwnerAvailability;
}

export type OwnerReadProvenance = ReadStamp & { readonly thread?: never };
export type ThreadReadProvenance = ReadStamp & { readonly thread: ThreadContext };
export type ReadProvenance = OwnerReadProvenance | ThreadReadProvenance;

declare const admittedThread: unique symbol;
export type BoundThread = ThreadContext & { readonly [admittedThread]: true };

/** The enrolled store grants access to a Thread only inside the admitted path. */
export class OwnerBinding {
  constructor(readonly owner: OwnerContext) {}

  thread<A, R>(context: ThreadContext, admitted: (thread: BoundThread) => A, refused: () => R): A | R {
    return context.owner === this.owner ? admitted(context as BoundThread) : refused();
  }
}
