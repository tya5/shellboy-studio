import type { OwnSend } from "../../../../ui-core/src/model";
import type { OwnSendRow } from "../../../../ui-core/src/own-send-presentation";

/** The Thread the own-send table is shown in. */
export const OWN_SEND_THREAD = "lead";
const own = (state: OwnSend["state"], thread = OWN_SEND_THREAD): OwnSend =>
  ({ thread, instance: "i1", place: "tail", operationId: `epoch-1:op-${state}`, text: "Please also check the Windows build", kind: "plain", state });
/** One own-send table that every footer row maps through `ownSendRow`; each row's test renders all of it. */
export const OWN_SEND_STATES: readonly (OwnSend | undefined)[] = [
  undefined, own("sending"), own("refused"), own("unconfirmed"), own("unconfirmed", "other-thread"),
];

type ShownOwnSend = Readonly<{ kind: "unconfirmed"; text: string }> | Readonly<{ kind: "none" }>;
/** The rendered part of an own-send projection (the operation id is an action target, not shown). */
export const shownOwnSend = (row: OwnSendRow): ShownOwnSend => row.kind === "unconfirmed" ? { kind: row.kind, text: row.text } : { kind: "none" };

/** Reads which own-send variant a held row shows: its character names the unconfirmed state and its text slot holds the send's text. */
export function heldRowOwnSend(row: Element, unconfirmedWord: string): ShownOwnSend {
  const word = row.querySelector('[data-row-lane="lead"] [role="img"]')?.getAttribute("aria-label");
  return word === unconfirmedWord ? { kind: "unconfirmed", text: row.querySelector("[data-status-description]")?.textContent ?? "" } : { kind: "none" };
}
