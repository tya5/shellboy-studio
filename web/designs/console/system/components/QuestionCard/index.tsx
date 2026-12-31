import type { Translate } from "../../../../../ui-core/src/i18n";
import type { AnswerSchema, ReplyInput } from "../../../../../data/src/typed-answer";
import type { QuestionDraft } from "../../../../../data/src/human-inbox";
import { TypedAnswer, type ChoicePictures } from "./TypedAnswer";
import { useState } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { Button } from "../Button";
import { UNAVAILABLE, type ControlState } from "../../connection-status";


export function QuestionCard(props: { id: string; label?: string | undefined; waitingWord?: string | undefined; question: preact.ComponentChildren; heading?: preact.ComponentChildren; readOnly?: boolean; readOnlyNote?: string | undefined; answerLabel: string; submitLabel: string; draft?: { value: QuestionDraft | undefined; edit: (next: QuestionDraft | undefined) => boolean; refused: string }; error?: string | undefined; /** The state of Answer, Decline and the caller's Cancel together: an action of the card runs, or it is unavailable (Studio issue 624). */ state?: ControlState; /** A standing reason from the caller, shown at Answer. */ reason?: string | undefined; emptyReason?: string; onAnswer: (input: ReplyInput) => void; typed?: { schema: AnswerSchema; t: Translate; field?: string | undefined; pictures?: ChoicePictures | undefined } | undefined; extra?: preact.ComponentChildren; "aria-busy"?: boolean | undefined }) {
  const [text, setText] = useState("");
  // A refused edit (no room for another draft) leaves the editor as it was before it, and its line stays until an edit
  // is accepted. Each refusal is a new value, so the editor renders again from the held draft (Studio issue 602).
  const [refused, setRefused] = useState<object>();
  const typed = props.typed;
  const held = props.draft?.value;
  const answer = props.draft ? held && "text" in held ? held.text : "" : text;
  const keep = (next: QuestionDraft | undefined) => {
    const accepted = props.draft!.edit(next);
    setRefused(accepted ? undefined : {});
    return accepted;
  };
  const edit = (value: string) => { if (props.draft) keep(value === "" ? undefined : { text: value }); else setText(value); };
  const refusal = refused && props.draft ? <p role="status">{props.draft.refused}</p> : null;
  // Missing text is the person's own state and explains it at Answer; any other blocker is the caller's.
  const empty = answer.trim() === "";
  const readOnly = props.readOnly || !!props.readOnlyNote;
  return (
    <section class="q" data-read-only={readOnly ? "" : undefined} aria-busy={props["aria-busy"] || undefined}>
      {props.heading}
      {props.label || props.waitingWord ? <div class="lab">
        {props.waitingWord ? <StatusMark status="awaiting" label={props.waitingWord} word={false} /> : null}
        {props.label && props.waitingWord ? <span data-icon-label="">{props.label}</span> : props.label}
      </div> : null}
      <div class="question-card-text">{props.question}</div>
      {readOnly ? <>
        {props.readOnlyNote ? <p class="muted caption">{props.readOnlyNote}</p> : null}
        {props.error ? <div role="alert">{props.error}</div> : null}
        {props.extra ? <div class="acts">{props.extra}</div> : null}
      </> : typed ? <TypedAnswer key={props.id} schema={typed.schema} pictures={typed.pictures} error={props.error} pointer={typed.field} state={props.state} reason={props.reason} labels={{
        submit: props.submitLabel, decline: typed.t("inbox.decline"), number: typed.t("inbox.numberRepresentation"), dateTimeGap: typed.t("inbox.dateTimeGap"),
        dateTimeRepresentation: typed.t("inbox.dateTimeRepresentation"),
        dateTimeOverlap: typed.t("inbox.dateTimeOverlap"),
        occurrence: (order, offset) => typed.t(order === "first" ? "inbox.dateTimeFirst" : "inbox.dateTimeSecond", { offset }),
        guidance: (required, min, max) => [required ? typed.t("inbox.requiredField") : "", min !== undefined ? typed.t("inbox.minChoices", { count: min }) : "", max !== undefined ? typed.t("inbox.maxChoices", { count: max }) : ""].filter(Boolean).join(" "),
      }} onReply={props.onAnswer} extra={props.extra}
        draft={held && "fields" in held ? held.fields : undefined} onDraft={props.draft ? fields => keep({ fields }) : undefined} refusal={refusal} /> : <>
      <label for={`answer-${props.id}`}>{props.answerLabel}</label>
      <textarea id={`answer-${props.id}`} value={answer} onInput={e => edit(e.currentTarget.value)} />
      {refusal}
      {props.error ? <div role="alert">{props.error}</div> : null}
      <div class="acts">
        {props.extra}
        <Button variant="primary" state={props.state && props.state.kind !== "ready" ? props.state : empty && !props.emptyReason ? UNAVAILABLE : props.state} reasonSlot tooltipSlot reason={props.reason} passingReason={empty ? props.emptyReason : undefined} onClick={() => props.onAnswer(answer)}>
          {props.submitLabel}
        </Button>
      </div>
      </>}
    </section>
  );
}

/** A question's App sample (Studio issue 743): its name line, whose act never moves it, over a box of one size in every state. */
export function QuestionSample({ name, act, narrow, children }: { name: preact.ComponentChildren; act?: preact.ComponentChildren; narrow?: boolean | undefined; children: preact.ComponentChildren }) {
  return <div class="question-sample" data-narrow={narrow || undefined}>
    <div class="question-sample-name"><span>{name}</span>{act}</div>
    <div class="question-sample-box">{children}</div>
  </div>;
}
