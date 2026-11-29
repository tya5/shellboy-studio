import { useState } from "preact/hooks";
import { StatusMark } from "../StatusMark";
import { Button } from "../Button";

export function QuestionCard(props: { id: string; label: string; waitingWord?: string | undefined; question: string; answerLabel: string; submitLabel: string; error?: string | undefined; busy?: boolean; onAnswer: (text: string) => void; extra?: preact.ComponentChildren }) {
  const [text, setText] = useState("");
  return (
    <section class="q">
      <div class="lab">
        {props.waitingWord ? <StatusMark status="awaiting" label={props.waitingWord} word={false} /> : null}
        {props.waitingWord ? <span data-icon-label="">{props.label}</span> : props.label}
      </div>
      <div class="question-card-text">{props.question}</div>
      <label for={`answer-${props.id}`}>{props.answerLabel}</label>
      <textarea id={`answer-${props.id}`} value={text} onInput={(e) => setText(e.currentTarget.value)} />
      {props.error ? <div role="alert">{props.error}</div> : null}
      <div class="acts">
        {props.extra}
        <Button variant="primary" disabled={props.busy || text.trim() === ""} onClick={() => props.onAnswer(text)}>
          {props.submitLabel}
        </Button>
      </div>
    </section>
  );
}
