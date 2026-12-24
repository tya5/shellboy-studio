import type { Translate } from "../../../../../ui-core/src/i18n";
import type { AnswerSchema, ReplyInput } from "../../../../../data/src/typed-answer";
import type { QuestionDraft } from "../../../../../data/src/human-inbox";
import { TypedAnswer } from "./TypedAnswer";
import { useState } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { Button } from "../Button";


export function QuestionCard(props: { id: string; label?: string | undefined; waitingWord?: string | undefined; question: string; heading?: preact.ComponentChildren; readOnlyNote?: string | undefined; answerLabel: string; submitLabel: string; draft?: { value: QuestionDraft | undefined; edit: (next: QuestionDraft | undefined) => boolean; refused: string }; error?: string | undefined; busy?: boolean; running?: string | undefined; disabledReason?: string; blockedBy?: string; emptyReason?: string; reasonSlot?: boolean; onAnswer: (input: ReplyInput) => void; typed?: { schema: AnswerSchema; t: Translate; field?: string | undefined } | undefined; extra?: preact.ComponentChildren; "aria-busy"?: boolean | undefined }) {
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
  // Missing text is the person's own state and keeps its caption at Answer; any other blocker is the caller's.
  const empty = answer.trim() === "";
  return (
    <section class="q" data-read-only={props.readOnlyNote ? "" : undefined} aria-busy={props["aria-busy"] || undefined}>
      {props.heading}
      {props.label || props.waitingWord ? <div class="lab">
        {props.waitingWord ? <StatusMark status="awaiting" label={props.waitingWord} word={false} /> : null}
        {props.label && props.waitingWord ? <span data-icon-label="">{props.label}</span> : props.label}
      </div> : null}
      <div class="question-card-text">{props.question}</div>
      {props.readOnlyNote ? <p class="muted caption">{props.readOnlyNote}</p> : typed ? <TypedAnswer key={props.id} schema={typed.schema} error={props.error} pointer={typed.field} busy={props.busy} running={props.running} disabledReason={props.disabledReason} blockedBy={props.blockedBy} labels={{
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
        <Button variant="primary" disabled={empty} aria-disabled={props.busy || undefined} busy={props.running} reasonSlot={props.reasonSlot} disabledReason={props.disabledReason ?? (empty ? props.emptyReason : undefined)} blockedBy={empty ? undefined : props.blockedBy} onClick={() => props.onAnswer(answer)}>
          {props.submitLabel}
        </Button>
      </div>
      </>}
    </section>
  );
}
