import type { AnswerSchema, ReplyInput } from "../../../../../data/src/typed-answer";
import { TypedAnswer } from "./TypedAnswer";
import { useState } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { Button } from "../Button";

export function QuestionCard(props: { id: string; label?: string | undefined; waitingWord?: string | undefined; question: string; heading?: preact.ComponentChildren; readOnlyNote?: string | undefined; answerLabel: string; submitLabel: string; error?: string | undefined; busy?: boolean; onAnswer: (input: ReplyInput) => void; answerSchema?: AnswerSchema | undefined; field?: string | undefined; declineLabel?: string; numberLabel?: string; groupGuidance?: (required: boolean, min?: number, max?: number) => string; extra?: preact.ComponentChildren }) {
  const [text, setText] = useState("");
  return (
    <section class="q" data-read-only={props.readOnlyNote ? "" : undefined}>
      {props.heading}
      {props.label || props.waitingWord ? <div class="lab">
        {props.waitingWord ? <StatusMark status="awaiting" label={props.waitingWord} word={false} /> : null}
        {props.label && props.waitingWord ? <span data-icon-label="">{props.label}</span> : props.label}
      </div> : null}
      <div class="question-card-text">{props.question}</div>
      {props.readOnlyNote ? <p class="muted caption">{props.readOnlyNote}</p> : props.answerSchema ? <TypedAnswer key={props.id} schema={props.answerSchema} error={props.error} pointer={props.field} busy={props.busy} labels={{ submit: props.submitLabel, decline: props.declineLabel ?? "", number: props.numberLabel ?? "", guidance: props.groupGuidance ?? (() => "") }} onReply={props.onAnswer} extra={props.extra} /> : <>
      <label for={`answer-${props.id}`}>{props.answerLabel}</label>
      <textarea id={`answer-${props.id}`} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      {props.error ? <div role="alert">{props.error}</div> : null}
      <div class="acts">
        {props.extra}
        <Button variant="primary" disabled={props.busy || text.trim() === ""} onClick={() => props.onAnswer(text)}>
          {props.submitLabel}
        </Button>
      </div>
      </>}
    </section>
  );
}
