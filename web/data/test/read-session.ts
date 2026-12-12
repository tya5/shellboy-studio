import { OwnerBinding, type OwnerAvailability, type ThreadContext } from "../src/owner-context";

export const fixtureReadSession = {
  binding: new OwnerBinding(Object.freeze({ endpoint: "test" })), generation: () => 0, availability: (): OwnerAvailability => "connected",
};
export const fixtureSource = { owner: fixtureReadSession.binding.owner, generation: 0, availability: "connected" } as const;
export const fixtureThread = (threadId: string): ThreadContext => ({ owner: fixtureReadSession.binding.owner, threadId });
