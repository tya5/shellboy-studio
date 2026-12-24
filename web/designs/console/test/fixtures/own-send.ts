import type { PendingOwnMessage } from "../../../../ui-core/src/model";
import type { OwnSendRow } from "../../../../ui-core/src/own-send-presentation";

/** The Thread the own-send table is shown in. */
export const OWN_SEND_THREAD = "lead";
const own = (phase: PendingOwnMessage["phase"], threadId = OWN_SEND_THREAD): PendingOwnMessage =>
  ({ threadId, scope: "history", operationId: `op-${phase}`, text: "Please also check the Windows build", phase, clientOrdinal: 1 });
/** One own-send table that every footer row maps through `ownSendRow`; each row's test renders all of it. */
export const OWN_SEND_STATES: readonly (PendingOwnMessage | undefined)[] = [
  undefined, own("sending"), own("failed"), own("unconfirmed"), own("unconfirmed", "other-thread"),
];

type ShownOwnSend = Readonly<{ kind: "unconfirmed"; text: string }> | Readonly<{ kind: "none" }>;
/** The rendered part of an own-send projection (the operation id is an action target, not shown). */
export const shownOwnSend = (row: OwnSendRow): ShownOwnSend => row.kind === "unconfirmed" ? { kind: row.kind, text: row.text } : { kind: "none" };

/** Reads which own-send variant a held row shows: its character names the unconfirmed state and its text slot holds the send's text. */
export function heldRowOwnSend(row: Element, unconfirmedWord: string): ShownOwnSend {
  const word = row.querySelector('[data-row-lane="lead"] [role="img"]')?.getAttribute("aria-label");
  return word === unconfirmedWord ? { kind: "unconfirmed", text: row.querySelector("[data-status-description]")?.textContent ?? "" } : { kind: "none" };
}
