import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import { type AnswerSchema, type AnswerValue, type TypedReply } from "../../../../../data/src/typed-answer";
import { Button } from "../Button";
import { Check } from "../Check";
import { ChoiceList } from "../ChoiceList";
import { Field } from "../Field";

const fieldPointer = (key: string) => `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;

const numericName = (key: string) => `number:${key}`;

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

function localDateTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "";
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, -1);
}

function withViewerOffset(local: string) {
  if (!local) return "";
  const minutes = -new Date().getTimezoneOffset();
  const pad = (part: number) => String(part).padStart(2, "0");
  const seconds = local.length === 16 ? `${local}:00` : local;
  return `${seconds}${minutes < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(minutes) / 60))}:${pad(Math.abs(minutes) % 60)}`;
}

export function TypedAnswer({ schema, error, pointer, busy, labels, onReply, extra }: {
  schema: AnswerSchema; error?: string | undefined; pointer?: string | undefined; busy?: boolean | undefined;
  labels: { submit: string; decline: string; number: string; guidance: (required: boolean, min?: number, max?: number) => string }; onReply: (value: TypedReply) => void; extra?: ComponentChildren;
}) {
  const [draft, setDraft] = useState<Map<string, AnswerValue>>(() => new Map(Object.entries(schema.properties).flatMap(([key, property]) =>
    property.default !== undefined ? [[key, property.type === "string" && property.format === "date-time" && typeof property.default === "string" ? localDateTime(property.default) : property.default] as const] : [])));
  const [numberError, setNumberError] = useState<string>();
  const set = (key: string, value: AnswerValue | undefined) => {
    setDraft(previous => { const next = new Map(previous); if (value === undefined) next.delete(key); else next.set(key, value); return next; });
    setNumberError(undefined);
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
        const input = event.currentTarget.elements.namedItem(numericName(key));
        if (!(input instanceof HTMLInputElement)) return;
        const token = input.value;
        // Native number controls expose unfinished input as an empty value with badInput set.
        if (!token && !input.validity.badInput) continue;
        let parsed: unknown;
        try { parsed = JSON.parse(token); } catch { setNumberError(key); return; }
        if (typeof parsed !== "number" || !Number.isFinite(parsed)) { setNumberError(key); return; }
        answer.push([key, parsed]);
      } else if (value !== undefined) answer.push([key, property.type === "string" && property.format === "date-time" && typeof value === "string" ? withViewerOffset(value) : value]);
      else if (property.type === "boolean" && schema.required?.includes(key)) answer.push([key, false]);
    }
    onReply({ action: "accept", answer: Object.fromEntries(answer) });
  }}>
    {schema.title ? <h3>{schema.title}</h3> : null}
    {schema.description ? <p class="muted caption">{schema.description}</p> : null}
    {Object.entries(schema.properties).map(([key, property]) => {
      const label = property.title ?? key;
      const help = property.description;
      const fieldError = key === numberError ? labels.number : matches(key) ? error : undefined;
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
      return <Field key={key} label={label} help={help} error={fieldError} disabled={busy} required={required}
        type={numeric ? "number" : format === "uri" ? "url" : format === "date-time" ? "datetime-local" : format ?? "text"}
        {...(numeric ? { name: numericName(key), defaultValue: typeof value === "number" ? value : "" }
          : { value: typeof value === "string" ? value : "" })}
        min={numeric ? property.minimum : undefined} max={numeric ? property.maximum : undefined}
        step={numeric ? property.type === "integer" ? 1 : "any" : format === "date-time" ? "any" : undefined}
        minLength={property.type === "string" ? property.minLength : undefined} maxLength={property.type === "string" ? property.maxLength : undefined}
        onInput={event => {
          if (numeric) { if (numberError === key) setNumberError(undefined); return; }
          const next = event.currentTarget.value;
          if (format === "date-time" && !next && !required) set(key, undefined);
          else set(key, next);
        }} />;
    })}
    {error && !keys.some(matches) ? <div role="alert">{error}</div> : null}
    <div class="acts">{extra}<Button variant="ghost" disabled={busy} onClick={() => onReply({ action: "decline" })}>{labels.decline}</Button>
      <Button type="submit" variant="primary" disabled={busy}>{labels.submit}</Button></div>
  </form>;
}
