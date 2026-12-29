import { ownerRefusalKey } from "./refusal-words";
import type { OpError } from "../../data/src/errors";
import type { MessageKey } from "./i18n";

/** An answer (or a decline, which is a reply too) or a Withdraw. */
export type ReplyAction = "answer" | "withdraw";

/**
 * The one sentence for a press whose following read left the question open (Studio issue 625): Core holds no reply for
 * it now, so it was not accepted. If Core provided a typed refusal, use its localized words.
 */
export function openFailureKey(action: ReplyAction, error: OpError): MessageKey {
  if (action === "withdraw") return error.kind === "owner" && error.code === "already_answered"
    ? "inbox.withdrawAlreadyAnswered" : "inbox.withdrawNotAccepted";
  return error.kind === "owner" ? ownerRefusalKey("message.reply", error) ?? "inbox.answerNotAccepted" : "inbox.answerNotAccepted";
}

/** Without such a read (the right panel), an outcome that could not be read is unknown, not "not accepted". */
export function pressFailureKey(action: ReplyAction, error: OpError): MessageKey {
  if (error.kind === "unconfirmed" || error.kind === "invalid_response") return action === "withdraw" ? "inbox.withdrawUnconfirmed" : "inbox.answerUnconfirmed";
  return openFailureKey(action, error);
}
