/** What Studio keeps for one data directory in one file with one revision: the start App, the shortcut set. */
export const PROPOSAL_SLUG = /^[a-z0-9][a-z0-9-]{0,31}(?![\s\S])/;
export const CONTENT_DIGEST = /^[a-f0-9]{64}(?![\s\S])/;

export type ChoiceRefusal = "unauthorized" | "forbidden" | "invalid_slug" | "missing" | "too_large"
  | "invalid_format" | "invalid_digest" | "unavailable" | "busy" | "timed_out" | "other_directory";
export type ChoiceRefused = { kind: "refused"; reason: ChoiceRefusal };
export type ChoiceWrite<R> = Readonly<{ kind: "keep"; revision: string; record: R } | { kind: "reset"; revision: string }>;
/** `unconfirmed`: the answer was lost, so the write may or may not stand. It is never sent again. */
export type ChoiceAnswer<C> = { kind: "saved"; choice: C } | ChoiceRefused
  | { kind: "refused"; reason: "stale"; current: C } | { kind: "unconfirmed" };
/** `directory` is the data directory the person decided for; a bridge serving another one refuses it unread. */
export interface ChoiceClient<C, R> {
  read(directory: string): Promise<C | ChoiceRefused>;
  write(directory: string, write: ChoiceWrite<R>): Promise<ChoiceAnswer<C>>;
}
