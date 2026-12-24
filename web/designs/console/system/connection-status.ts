import { createContext } from "preact";

/**
 * The ID of the status bar's connection status, for a system control whose action is blocked only because
 * the connection is lost (Studio issue 603). The App provides it; the control names it with `blockedBy` and keeps its box.
 */
export const ConnectionStatus = createContext<string | undefined>(undefined);

/** The reason a computed action carries when only the lost connection blocks it. */
export const LOST_CONNECTION = "activity.actionDisconnected";

/** The reason a computed action carries while an action of its own runs: the control only dims (Studio issue 624). */
export const ACTION_PENDING = "activity.actionPending";

/**
 * A blocked action as a spec or a menu entry carries it (Studio issue 603): its words, and whether only the lost
 * connection blocks it. Every screen turns its computed reason into this here and compares no reason key itself.
 * The caller computes the reason with the connection first, so with two reasons the connection wins.
 */
export type Blocked = { readonly disabled: boolean; readonly disabledReason: string; readonly blockedBy?: "connection"; readonly pending?: true };
export function blocked<K extends string>(reason: K | undefined, t: (key: K) => string): Blocked {
  return reason === undefined ? { disabled: false, disabledReason: "" }
    : { disabled: true, disabledReason: t(reason), ...(reason === LOST_CONNECTION && { blockedBy: "connection" as const }), ...(reason === ACTION_PENDING && { pending: true as const }) };
}

/**
 * A list continuation's admission as control props (Studio issue 624): while its list's own read runs (a page or a
 * refresh, `pageContinuationBlock` "busy") it is busy, the read's words only its description; a lost connection names
 * the status bar's connection status where there is one. Nothing is shown under it in either case.
 */
export function continuationControl(block: "unavailable" | "busy" | undefined, readingWords: string, status: string | undefined): { disabled: boolean; busy?: string; blockedBy?: string } {
  if (block === "busy") return { disabled: false, busy: readingWords };
  if (block === "unavailable") return status ? { disabled: true, blockedBy: status } : { disabled: true };
  return { disabled: false };
}

/**
 * What a control (Button, Switch, composer Send and picker, a sheet's button) gets for a blocked action: blocked only by
 * the lost connection, it is described by the status bar's connection status with no words and keeps its focus; on a
 * page without that status (Rescue) it keeps the words. Blocked by its own running action, it is busy: the words are
 * its description only and nothing is shown (Studio issue 624). Any other reason passes through with its words. An
 * entry inside an open menu keeps its words: it takes `Blocked` as it is.
 */
export function controlBlock(block: { readonly disabled?: boolean; readonly disabledReason?: string; readonly blockedBy?: "connection"; readonly pending?: true } | undefined, status: string | undefined): { disabled: boolean; disabledReason: string; blockedBy?: string; busy?: string } {
  if (!block?.disabled) return { disabled: false, disabledReason: "" };
  if (block.pending) return { disabled: true, disabledReason: "", busy: block.disabledReason ?? "" };
  return block.blockedBy === "connection" && status ? { disabled: true, disabledReason: "", blockedBy: status } : { disabled: true, disabledReason: block.disabledReason ?? "" };
}
