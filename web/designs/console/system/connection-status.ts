import { createContext } from "preact";

/**
 * The ID of the status bar's connection status, for a system control whose action is blocked only because
 * the connection is lost (Studio issue 603). The App provides it; the control names it and keeps its box.
 */
export const ConnectionStatus = createContext<string | undefined>(undefined);

/** The reason a computed action carries when only the lost connection blocks it. */
export const LOST_CONNECTION = "activity.actionDisconnected";

/** The words of an action of the same card, form or list while it runs (Studio issue 624). */
export const ACTION_PENDING = "activity.actionPending";
export const CORE_ACTION_PENDING = "core.actionPending";

/**
 * What a control can do now (Studio issue 624). Button, Switch and Section take this, never a string that means it.
 * - `ready`: it can be pressed.
 * - `running`: an action of the same card, form or list runs (its own, or a sibling's). It keeps its place, size,
 *   label and focus, declines activation, and `words` are only its accessible description.
 * - `unavailable`: it cannot be pressed and there is nothing to say here. `by` names the status shown elsewhere
 *   (the lost connection); `keepsFocus` keeps a control focusable while a background read runs. Without either it is
 *   natively disabled (first or last image, nothing selected).
 */
export type ControlState =
  | { readonly kind: "ready" }
  | { readonly kind: "running"; readonly words: string }
  | { readonly kind: "unavailable"; readonly by?: string; readonly keepsFocus?: true };

/**
 * A control's state and its standing reason: words the person can act on. The reason is independent of the state: its
 * caption stays while the state is `running` or `unavailable`, and a reason alone means it cannot be pressed.
 */
export type Control = { readonly state: ControlState; readonly reason?: string };

export const READY: ControlState = { kind: "ready" };
export const UNAVAILABLE: ControlState = { kind: "unavailable" };
/** Unavailable and focusable: while a background read runs it says nothing (never a reason); an entry of an open list
 * or picker folds its reason into its name. */
export const HELD: ControlState = { kind: "unavailable", keepsFocus: true };
export function running(words: string): ControlState {
  return { kind: "running", words };
}

/**
 * Why a computed action cannot run, as its operation owner decides it (Studio issues 603, 624). `connection`: only the
 * lost connection blocks it; its words are kept for a page without the status bar's connection status (Rescue).
 * `reading`: a background read runs. `unavailable`: nothing can be done here and nothing is said.
 */
export type Block =
  | { readonly kind: "running"; readonly words: string }
  | { readonly kind: "connection"; readonly words?: string }
  | { readonly kind: "reading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "reason"; readonly words: string };

/**
 * The one place a computed reason key becomes a `Block`. The caller computes the key with the connection first, so
 * with two reasons the connection wins.
 */
export function blocked<K extends string>(key: K | undefined, t: (key: K) => string): Block | undefined {
  if (key === undefined) return undefined;
  if (key === LOST_CONNECTION) return { kind: "connection", words: t(key) };
  if (key === ACTION_PENDING || key === CORE_ACTION_PENDING) return { kind: "running", words: t(key) };
  return { kind: "reason", words: t(key) };
}

/**
 * The control a `Block` gives, where the App's connection status is `status`. Lost connection: unavailable, named by
 * the status, with no words; on a page without that status it keeps the words as its reason.
 */
export function control(block: Block | undefined, status: string | undefined): Control {
  if (!block) return { state: READY };
  switch (block.kind) {
    case "running": return { state: running(block.words) };
    case "reading": return { state: HELD };
    case "unavailable": return { state: UNAVAILABLE };
    case "reason": return { state: READY, reason: block.words };
    case "connection": return status ? { state: { kind: "unavailable", by: status } } : block.words ? { state: READY, reason: block.words } : { state: UNAVAILABLE };
  }
}

/**
 * A list continuation's or refresh's block from its page (`pageContinuationBlock`): its own read runs, or the owner is
 * out of reach (Studio issue 624).
 */
export function pageBlock(block: "unavailable" | "busy" | undefined, readingWords: string): Block | undefined {
  return block === "busy" ? { kind: "running", words: readingWords } : block === "unavailable" ? { kind: "connection" } : undefined;
}

/** An entry inside an open menu keeps its words while blocked: the person opened the menu (Menu README, Studio issue 603). */
export function menuEntryBlock<K extends string>(key: K | undefined, t: (key: K) => string): { readonly disabled: boolean; readonly disabledReason?: string } {
  return key === undefined ? { disabled: false } : { disabled: true, disabledReason: t(key) };
}
