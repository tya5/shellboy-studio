import type { OpError } from "../../data/src/errors";
import type { MessageKey } from "./i18n";

/** An answer (or a decline, which is a reply too) or a Withdraw. */
export type ReplyAction = "answer" | "withdraw";

/**
 * The one sentence for a press whose following read left the question open (Studio issue 625): Core holds no reply for
 * it now, so it was not accepted, whatever it failed with. Only a too long answer is said, because the person can act on
 * it. Never Core's or the link's message text.
 */
export function openFailureKey(action: ReplyAction, error: OpError): MessageKey {
  if (action === "withdraw") return "inbox.withdrawNotAccepted";
  return error.kind === "owner" && error.code === "input_limit" ? "inbox.answerTooLong" : "inbox.answerNotAccepted";
}

/** Without such a read (the right panel), an outcome that could not be read is unknown, not "not accepted". */
export function pressFailureKey(action: ReplyAction, error: OpError): MessageKey {
  if (error.kind === "unconfirmed" || error.kind === "invalid_response") return action === "withdraw" ? "inbox.withdrawUnconfirmed" : "inbox.answerUnconfirmed";
  return openFailureKey(action, error);
}
