import type { SendState } from "../../../../ui-core/src/model";
import type { OwnSendRow } from "../../../../ui-core/src/own-send-presentation";

/** One send-state table that every footer row maps through `ownSendRow`; each row's test renders all of it. */
export const OWN_SEND_STATES: readonly SendState[] = [
  { kind: "idle" },
  { kind: "sending" },
  { kind: "failed", message: "Send refused" },
  { kind: "unconfirmed", operationId: "op-unconfirmed", text: "Please also check the Windows build" },
];

type ShownOwnSend = Readonly<{ kind: "unconfirmed"; text: string }> | Readonly<{ kind: "none" }>;
/** The rendered part of an own-send projection (the operation id is an action target, not shown). */
export const shownOwnSend = (row: OwnSendRow): ShownOwnSend => row.kind === "unconfirmed" ? { kind: row.kind, text: row.text } : { kind: "none" };

/** Reads which own-send variant a held row shows: its character names the unconfirmed state and its text slot holds the send's text. */
export function heldRowOwnSend(row: Element, unconfirmedWord: string): ShownOwnSend {
  const word = row.querySelector('[data-row-lane="lead"] [role="img"]')?.getAttribute("aria-label");
  return word === unconfirmedWord ? { kind: "unconfirmed", text: row.querySelector("[data-status-description]")?.textContent ?? "" } : { kind: "none" };
}
