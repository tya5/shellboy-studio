/** The enrolled bridge for a data store; not the current Core instance or a credential. */
export interface OwnerContext {
  readonly endpoint: string;
}

export interface ThreadContext {
  readonly owner: OwnerContext;
  readonly threadId: string;
}

export type OwnerAvailability = "connected" | "connecting" | "ownerDown" | "authNeeded";

interface ReadStamp {
  readonly owner: OwnerContext;
  readonly generation: number;
  readonly availability: OwnerAvailability;
}

export type OwnerReadProvenance = ReadStamp & { readonly thread?: never };
export type ThreadReadProvenance = ReadStamp & { readonly thread: ThreadContext };
export type ReadProvenance = OwnerReadProvenance | ThreadReadProvenance;

export function ownsThread(owner: OwnerContext, thread: ThreadContext): boolean {
  return thread.owner === owner;
}
