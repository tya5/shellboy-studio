import { Fragment, type ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import { type AnswerSchema, type AnswerValue, type TypedReply } from "../../../../../data/src/typed-answer";
import { Button } from "../Button";
import { Check } from "../Check";
import { ChoiceList } from "../ChoiceList";
import { Field } from "../Field";

const fieldPointer = (key: string) => `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;

const inputName = (key: string) => `answer:${key}`;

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

export function TypedAnswer({ schema, error, pointer, busy, disabledReason, blockedBy, labels, onReply, extra }: {
  schema: AnswerSchema; error?: string | undefined; pointer?: string | undefined; busy?: boolean | undefined; disabledReason?: string | undefined; blockedBy?: string | undefined;
  labels: { submit: string; decline: string; number: string; dateTimeRepresentation: string; dateTimeGap: string; dateTimeOverlap: string; occurrence: (order: "first" | "second", offset: string) => string; guidance: (required: boolean, min?: number, max?: number) => string }; onReply: (value: TypedReply) => void; extra?: ComponentChildren;
}) {
  const [draft, setDraft] = useState<Map<string, DraftValue>>(() => new Map(Object.entries(schema.properties).flatMap(([key, property]) =>
    property.default !== undefined ? [[key, property.default] as const] : [])));
  const [localError, setLocalError] = useState<{ key: string; kind: "number" | "dateTimeRepresentation" | "dateTimeGap" | "dateTimeOverlap" }>();
  const set = (key: string, value: DraftValue | undefined) => {
    setDraft(previous => { const next = new Map(previous); if (value === undefined) next.delete(key); else next.set(key, value); return next; });
    if (localError?.key === key) setLocalError(undefined);
  };
  const keys = Object.keys(schema.properties);
  const matches = (key: string) => pointer === fieldPointer(key) || pointer?.startsWith(`${fieldPointer(key)}/`);
  // Native controls project the constraints; Core supplies the authoritative verdict.
  return <form class="question-answer-form" noValidate onSubmit={event => {
    event.preventDefault();
    if (busy) return;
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
      const label = property.title ?? key;
      const help = property.description;
      const fieldError = localError?.key === key ? labels[localError.kind] : matches(key) ? error : undefined;
      const required = schema.required?.includes(key) === true;
      const value = draft.get(key);
      if (property.type === "boolean") return <Group key={key} label={label} help={help} error={fieldError} guidance={labels.guidance(required)}>
        <Check checked={value === true} disabled={busy} onChange={checked => set(key, checked)}>{label}</Check>
      </Group>;
      if (property.type === "array") {
        const selected = Array.isArray(value) ? value : [];
        return <Group key={key} label={label} help={help} error={fieldError} guidance={labels.guidance(required, property.minItems, property.maxItems)}>
          {property.items.anyOf.map(choice => <Check key={choice.const} checked={selected.includes(choice.const)} disabled={busy} onChange={checked => set(key, checked ? [...selected, choice.const] : selected.filter(value => value !== choice.const))}>{choice.title}</Check>)}
        </Group>;
      }
      if (property.type === "string" && property.oneOf) return <Group key={key} label={label} help={help} error={fieldError} guidance={labels.guidance(required)}>
        <ChoiceList label={label} choices={property.oneOf.map(choice => ({ value: choice.const, label: choice.title }))} value={typeof value === "string" ? value : undefined} onChange={choice => set(key, choice)} required={required} disabled={busy} />
      </Group>;
      const numeric = property.type === "number" || property.type === "integer";
      const format = property.type === "string" ? property.format : undefined;
      const overlap = isDateTimeEdit(value) && value.kind === "overlap" ? value : undefined;
      return <Fragment key={key}>
        <Field label={label} help={help} error={localError?.key === key && localError.kind === "dateTimeOverlap" ? undefined : fieldError} disabled={busy} required={required}
        type={numeric ? "number" : format === "uri" ? "url" : format === "date-time" ? "datetime-local" : format ?? "text"}
        {...(numeric ? { name: inputName(key), defaultValue: typeof value === "number" ? value : "" }
          : format === "date-time" ? { name: inputName(key), defaultValue: dateTimeField.displayDefault(property.default) }
          : { value: typeof value === "string" ? value : "" })}
        min={numeric ? property.minimum : undefined} max={numeric ? property.maximum : undefined}
        step={numeric ? property.type === "integer" ? 1 : "any" : format === "date-time" ? "any" : undefined}
        minLength={property.type === "string" ? property.minLength : undefined} maxLength={property.type === "string" ? property.maxLength : undefined}
        onInput={event => {
          if (numeric) { if (localError?.key === key) setLocalError(undefined); return; }
          const next = event.currentTarget.value;
          if (format === "date-time") set(key, dateTimeField.edit(next));
          else set(key, next);
        }} />
        {overlap ? <Group label={label} guidance={labels.dateTimeOverlap} error={localError?.key === key && localError.kind === "dateTimeOverlap" ? labels.guidance(true) : undefined}>
          <ChoiceList label={labels.dateTimeOverlap} required disabled={busy} value={overlap.selected}
            choices={overlap.options.map(({ value, offset }, index) => ({ value, label: labels.occurrence(index === 0 ? "first" : "second", offset) }))}
            onChange={selected => set(key, { ...overlap, selected })} />
        </Group> : null}
      </Fragment>;
    })}
    {error && !keys.some(matches) ? <div role="alert">{error}</div> : null}
    <div class="acts">{extra}<Button variant="ghost" aria-disabled={busy || undefined} disabledReason={disabledReason} blockedBy={blockedBy} reasonSlot onClick={() => onReply({ action: "decline" })}>{labels.decline}</Button>
      <Button type="submit" variant="primary" aria-disabled={busy || undefined} disabledReason={disabledReason} blockedBy={blockedBy} reasonSlot>{labels.submit}</Button></div>
  </form>;
}
