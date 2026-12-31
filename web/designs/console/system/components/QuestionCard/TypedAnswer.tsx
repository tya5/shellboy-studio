import { Fragment, type ComponentChildren } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import { answerFieldTitle, answerOptionTitle, type AnswerSchema, type AnswerValue, type TypedReply } from "../../../../../data/src/typed-answer";
import type { MarkdownImage } from "../Message/markdown";
import { Button } from "../Button";
import { Check } from "../Check";
import { ChoiceList } from "../ChoiceList";
import { Field } from "../Field";
import type { ControlState } from "../../connection-status";

const fieldPointer = (key: string) => `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;

const inputName = (key: string) => `answer:${key}`;

/** Each field's choice pictures, by choice value, and how one is drawn. */
export type ChoicePictures = { fields: ReadonlyMap<string, ReadonlyMap<string, MarkdownImage>>; show: (image: MarkdownImage) => ComponentChildren };
function Group({ label, help, error, guidance, children }: { label: string; help?: string | undefined; error?: string | undefined; guidance?: string | undefined; children: ComponentChildren }) {
  const id = useId();
  return <fieldset class="question-answer-group" aria-describedby={[(help ? `${id}-help` : undefined), (guidance ? `${id}-guidance` : undefined), (error ? `${id}-error` : undefined)].filter(Boolean).join(" ") || undefined} aria-invalid={error ? true : undefined}>
    <legend>{label}</legend>
    {help ? <p class="muted caption" id={`${id}-help`}>{help}</p> : null}
    {guidance ? <p class="muted caption" id={`${id}-guidance`}>{guidance}</p> : null}
    {children}
    {error ? <p role="alert" id={`${id}-error`}>{error}</p> : null}
  </fieldset>;
}

type Occurrence = { value: string; offset: string };
type DateTimeEdit = { localDateTime: string } & (
  | { kind: "single"; value: string }
  | { kind: "gap" }
  | { kind: "overlap"; options: [Occurrence, Occurrence]; selected?: string }
);
type DraftValue = AnswerValue | DateTimeEdit;
const isDateTimeEdit = (value: DraftValue | undefined): value is DateTimeEdit =>
  typeof value === "object" && "localDateTime" in value;
const wallTime = (date: Date) => date.valueOf() - date.getTimezoneOffset() * 60_000;

const dateTimeField = {
  displayDefault(value: AnswerValue | undefined): string {
    const date = new Date(typeof value === "string" ? value : "");
    return Number.isFinite(date.valueOf()) ? new Date(wallTime(date)).toISOString().slice(0, -1) : "";
  },
  read(input: HTMLInputElement, draft: DraftValue | undefined): DraftValue | undefined {
    const live = input.value;
    if (isDateTimeEdit(draft)) return draft.localDateTime === live ? draft : this.edit(live);
    // Browsers normalize seconds and fractions in datetime-local values.
    const initial = input.defaultValue;
    if (live === initial || (live && initial && Date.parse(`${live}Z`) === Date.parse(`${initial}Z`))) return draft;
    return this.edit(live);
  },
  edit(localDateTime: string): DateTimeEdit {
    if (!localDateTime) return { localDateTime, kind: "single", value: "" };
    const first = new Date(localDateTime);
    const entered = Date.parse(`${localDateTime}Z`);
    if (wallTime(first) !== entered) return { localDateTime, kind: "gap" };
    // The platform picks the first occurrence. A backward shift supplies the other
    // candidate; require the same wall time so ordinary times around it stay single.
    const dayLater = new Date(first.valueOf() + 86_400_000);
    const shift = dayLater.getTimezoneOffset() - first.getTimezoneOffset();
    const second = new Date(first.valueOf() + shift * 60_000);
    if (shift <= 0 || wallTime(second) !== entered) return { localDateTime, kind: "single", value: first.toISOString() };
    const occurrence = (date: Date): Occurrence => {
      const offset = -date.getTimezoneOffset();
      const pad = (n: number) => String(n).padStart(2, "0");
      return { value: date.toISOString(), offset: `UTC${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}` };
    };
    return { localDateTime, kind: "overlap", options: [occurrence(first), occurrence(second)] };
  },
};

export function TypedAnswer({ schema, pictures, error, pointer, state, reason, labels, onReply, extra, draft: held, onDraft, refusal }: {
  schema: AnswerSchema; pictures?: ChoicePictures | undefined; error?: string | undefined; pointer?: string | undefined; state?: ControlState | undefined; reason?: string | undefined;
  /** The question's draft, held by the caller so it outlives this form (Studio issue 602); without it the form keeps its own. */
  draft?: ReadonlyMap<string, unknown> | undefined; onDraft?: ((fields: ReadonlyMap<string, unknown>) => boolean) | undefined;
  /** The line of a refused edit, shown above the actions. */
  refusal?: ComponentChildren;
  labels: { submit: string; decline: string; number: string; dateTimeRepresentation: string; dateTimeGap: string; dateTimeOverlap: string; occurrence: (order: "first" | "second", offset: string) => string; guidance: (required: boolean, min?: number, max?: number) => string }; onReply: (value: TypedReply) => void; extra?: ComponentChildren;
}) {
  const [own, setOwn] = useState<ReadonlyMap<string, DraftValue>>(() => new Map(Object.entries(schema.properties).flatMap(([key, property]) =>
    property.default !== undefined ? [[key, property.default] as const] : [])));
  const draft = (onDraft && held ? held : own) as ReadonlyMap<string, DraftValue>;
  // Edits between two renders build on each other, not on the draft of the last render.
  const latest = useRef(draft);
  latest.current = draft;
  const [localError, setLocalError] = useState<{ key: string; kind: "number" | "dateTimeRepresentation" | "dateTimeGap" | "dateTimeOverlap" }>();
  /** False when the caller refused the edit: the form keeps the draft it had. */
  const set = (key: string, value: DraftValue | undefined) => {
    const next = new Map(latest.current);
    if (value === undefined) next.delete(key); else next.set(key, value);
    if (onDraft) { if (!onDraft(next)) return false; } else setOwn(next);
    latest.current = next;
    if (localError?.key === key) setLocalError(undefined);
    return true;
  };
  const keys = Object.keys(schema.properties);
  const picture = (key: string, value: string) => { const image = pictures?.fields.get(key)?.get(value); return image && pictures!.show(image); };
  const matches = (key: string) => pointer === fieldPointer(key) || pointer?.startsWith(`${fieldPointer(key)}/`);
  // Native controls project the constraints; Core supplies the authoritative verdict. The state blocks Submit and Decline
  // only: the fields stay editable, as the free-text box does, so a disconnect never takes the focus away (Studio issue 602).
  return <form class="question-answer-form" noValidate onSubmit={event => {
    event.preventDefault();
    if (state && state.kind !== "ready") return;
    const answer: [string, AnswerValue][] = [];
    for (const [key, property] of Object.entries(schema.properties)) {
      const value = draft.get(key);
      if (property.type === "number" || property.type === "integer") {
        const input = event.currentTarget.elements.namedItem(inputName(key));
        if (!(input instanceof HTMLInputElement)) return;
        const token = input.value;
        // Native number controls expose unfinished input as an empty value with badInput set.
        if (!token && !input.validity.badInput) continue;
        let parsed: unknown;
        try { parsed = JSON.parse(token); } catch { setLocalError({ key, kind: "number" }); return; }
        if (typeof parsed !== "number" || !Number.isFinite(parsed)) { setLocalError({ key, kind: "number" }); return; }
        answer.push([key, parsed]);
      } else if (property.type === "string" && property.format === "date-time" && !property.oneOf) {
        const input = event.currentTarget.elements.namedItem(inputName(key));
        if (!(input instanceof HTMLInputElement)) return;
        if (input.validity.badInput) { setLocalError({ key, kind: "dateTimeRepresentation" }); return; }
        const live = dateTimeField.read(input, value);
        if (isDateTimeEdit(live)) {
          if (!live.localDateTime && !schema.required?.includes(key)) continue;
          if (live.kind === "gap") { setLocalError({ key, kind: "dateTimeGap" }); return; }
          const encoded = live.kind === "single" ? live.value : live.selected;
          if (encoded === undefined) {
            if (live !== value) set(key, live);
            setLocalError({ key, kind: "dateTimeOverlap" });
            return;
          }
          answer.push([key, encoded]);
        } else if (live !== undefined) answer.push([key, live]);
      } else if (value !== undefined && !isDateTimeEdit(value)) answer.push([key, value]);
      else if (property.type === "boolean" && schema.required?.includes(key)) answer.push([key, false]);
    }
    setLocalError(undefined);
    onReply({ action: "accept", answer: Object.fromEntries(answer) });
  }}>
    {schema.title ? <h3>{schema.title}</h3> : null}
    {schema.description ? <p class="muted caption">{schema.description}</p> : null}
    {Object.entries(schema.properties).map(([key, property]) => {
      const label = answerFieldTitle(key, property);
      const help = property.description;
      const fieldError = localError?.key === key ? labels[localError.kind] : matches(key) ? error : undefined;
      const required = schema.required?.includes(key) === true;
      const value = draft.get(key);
      if (property.type === "boolean") return <Group key={key} label={label} help={help} error={fieldError} guidance={labels.guidance(required)}>
        <Check checked={value === true} onChange={checked => set(key, checked)}>{label}</Check>
      </Group>;
      if (property.type === "array") {
        const selected = Array.isArray(value) ? value : [];
        return <Group key={key} label={label} help={help} error={fieldError} guidance={labels.guidance(required, property.minItems, property.maxItems)}>
          {property.items.anyOf.map(choice => <Check key={choice.const} checked={selected.includes(choice.const)} onChange={checked => set(key, checked ? [...selected, choice.const] : selected.filter(value => value !== choice.const))}>{answerOptionTitle(choice)}</Check>)}
        </Group>;
      }
      if (property.type === "string" && property.oneOf) return <Group key={key} label={label} help={help} error={fieldError} guidance={labels.guidance(required)}>
        <ChoiceList label={label} choices={property.oneOf.map(choice => ({ value: choice.const, label: answerOptionTitle(choice), picture: picture(key, choice.const) }))} value={typeof value === "string" ? value : undefined} onChange={choice => set(key, choice)} required={required} />
      </Group>;
      const numeric = property.type === "number" || property.type === "integer";
      const format = property.type === "string" ? property.format : undefined;
      const overlap = isDateTimeEdit(value) && value.kind === "overlap" ? value : undefined;
      const uncontrolled = numeric ? typeof value === "number" || typeof value === "string" ? value : ""
        : format === "date-time" ? isDateTimeEdit(value) ? value.localDateTime : dateTimeField.displayDefault(typeof value === "string" ? value : property.default) : undefined;
      return <Fragment key={key}>
        <Field label={label} help={help} error={localError?.key === key && localError.kind === "dateTimeOverlap" ? undefined : fieldError} required={required}
        type={numeric ? "number" : format === "uri" ? "url" : format === "date-time" ? "datetime-local" : format ?? "text"}
        {...(uncontrolled !== undefined ? { name: inputName(key), defaultValue: uncontrolled } : { value: typeof value === "string" ? value : "" })}
        min={numeric ? property.minimum : undefined} max={numeric ? property.maximum : undefined}
        step={numeric ? property.type === "integer" ? 1 : "any" : format === "date-time" ? "any" : undefined}
        minLength={property.type === "string" ? property.minLength : undefined} maxLength={property.type === "string" ? property.maxLength : undefined}
        onInput={event => {
          const input = event.currentTarget, next = input.value;
          // A number's draft is the text typed so far; Submit reads and checks the field itself.
          const accepted = numeric ? set(key, next === "" ? undefined : next) : set(key, format === "date-time" ? dateTimeField.edit(next) : next);
          // A field the form does not control goes back by hand; a controlled one renders again from the draft.
          if (!accepted && uncontrolled !== undefined) input.value = String(uncontrolled);
        }} />
        {overlap ? <Group label={label} guidance={labels.dateTimeOverlap} error={localError?.key === key && localError.kind === "dateTimeOverlap" ? labels.guidance(true) : undefined}>
          <ChoiceList label={labels.dateTimeOverlap} required value={overlap.selected}
            choices={overlap.options.map(({ value, offset }, index) => ({ value, label: labels.occurrence(index === 0 ? "first" : "second", offset) }))}
            onChange={selected => set(key, { ...overlap, selected })} />
        </Group> : null}
      </Fragment>;
    })}
    {refusal}
    {error && !keys.some(matches) ? <div role="alert">{error}</div> : null}
    <div class="acts">{extra}<Button variant="ghost" state={state} reason={reason} reasonSlot onClick={() => onReply({ action: "decline" })}>{labels.decline}</Button>
      <Button type="submit" variant="primary" state={state} reason={reason} reasonSlot>{labels.submit}</Button></div>
  </form>;
}
