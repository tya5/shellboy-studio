import type { OwnerAvailability, ThreadContext } from "../src/owner-context";

export const fixtureReadSession = {
  owner: Object.freeze({ endpoint: "test" }), generation: () => 0, availability: (): OwnerAvailability => "connected",
};
export const fixtureSource = { owner: fixtureReadSession.owner, generation: 0, availability: "connected" } as const;
export const fixtureThread = (threadId: string): ThreadContext => ({ owner: fixtureReadSession.owner, threadId });
