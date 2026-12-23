import type { Translate } from "../../../../../ui-core/src/i18n";
import type { AnswerSchema, ReplyInput } from "../../../../../data/src/typed-answer";
import { TypedAnswer } from "./TypedAnswer";
import { useState } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { Button } from "../Button";

export function QuestionCard(props: { id: string; label?: string | undefined; waitingWord?: string | undefined; question: string; heading?: preact.ComponentChildren; readOnlyNote?: string | undefined; answerLabel: string; submitLabel: string; textControl?: { value: string; edit: (value: string) => void; blocked: boolean }; error?: string | undefined; busy?: boolean; disabledReason?: string; blockedBy?: string; emptyReason?: string; reasonSlot?: boolean; onAnswer: (input: ReplyInput) => void; typed?: { schema: AnswerSchema; t: Translate; field?: string | undefined } | undefined; extra?: preact.ComponentChildren }) {
  const [text, setText] = useState("");
  const typed = props.typed;
  const answer = props.textControl?.value ?? text;
  // Missing text is the person's own state and keeps its caption at Answer; any other blocker is the caller's.
  const empty = answer.trim() === "";
  return (
    <section class="q" data-read-only={props.readOnlyNote ? "" : undefined}>
      {props.heading}
      {props.label || props.waitingWord ? <div class="lab">
        {props.waitingWord ? <StatusMark status="awaiting" label={props.waitingWord} word={false} /> : null}
        {props.label && props.waitingWord ? <span data-icon-label="">{props.label}</span> : props.label}
      </div> : null}
      <div class="question-card-text">{props.question}</div>
      {props.readOnlyNote ? <p class="muted caption">{props.readOnlyNote}</p> : typed ? <TypedAnswer key={props.id} schema={typed.schema} error={props.error} pointer={typed.field} busy={props.busy} disabledReason={props.disabledReason} blockedBy={props.blockedBy} labels={{
        submit: props.submitLabel, decline: typed.t("inbox.decline"), number: typed.t("inbox.numberRepresentation"), dateTimeGap: typed.t("inbox.dateTimeGap"),
        dateTimeRepresentation: typed.t("inbox.dateTimeRepresentation"),
        dateTimeOverlap: typed.t("inbox.dateTimeOverlap"),
        occurrence: (order, offset) => typed.t(order === "first" ? "inbox.dateTimeFirst" : "inbox.dateTimeSecond", { offset }),
        guidance: (required, min, max) => [required ? typed.t("inbox.requiredField") : "", min !== undefined ? typed.t("inbox.minChoices", { count: min }) : "", max !== undefined ? typed.t("inbox.maxChoices", { count: max }) : ""].filter(Boolean).join(" "),
      }} onReply={props.onAnswer} extra={props.extra} /> : <>
      <label for={`answer-${props.id}`}>{props.answerLabel}</label>
      <textarea id={`answer-${props.id}`} value={answer} disabled={props.textControl?.blocked} onInput={e => (props.textControl?.edit ?? setText)(e.currentTarget.value)} />
      {props.error ? <div role="alert">{props.error}</div> : null}
      <div class="acts">
        {props.extra}
        <Button variant="primary" disabled={empty} aria-disabled={props.busy || props.textControl?.blocked || undefined} reasonSlot={props.reasonSlot} disabledReason={props.disabledReason ?? (empty ? props.emptyReason : undefined)} blockedBy={empty ? undefined : props.blockedBy} onClick={() => props.onAnswer(answer)}>
          {props.submitLabel}
        </Button>
      </div>
      </>}
    </section>
  );
}
