import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import type { AnswerSchema, AnswerValue, TypedReply } from "../../../../../data/src/typed-answer";
import { Button } from "../Button";
import { Check } from "../Check";
import { ChoiceList } from "../ChoiceList";
import { Field } from "../Field";

const fieldPointer = (key: string) => `/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;

function Group({ label, help, error, required, children }: { label: string; help?: string | undefined; error?: string | undefined; required: boolean; children: ComponentChildren }) {
  const id = useId();
  return <fieldset class="question-answer-group" aria-describedby={[(help ? `${id}-help` : undefined), (error ? `${id}-error` : undefined)].filter(Boolean).join(" ") || undefined} aria-invalid={error ? true : undefined} data-required={required || undefined}>
    <legend>{label}</legend>
    {help ? <p class="muted caption" id={`${id}-help`}>{help}</p> : null}
    {children}
    {error ? <p role="alert" id={`${id}-error`}>{error}</p> : null}
  </fieldset>;
}

// Compare decimal spellings before JSON serialization can round a numeric input.
function decimalIdentity(text: string): string | undefined {
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!match || !`${match[2]}${match[3] ?? ""}`) return;
  const digits = `${match[2]}${match[3] ?? ""}`.replace(/^0+/, "");
  if (!digits) return "0";
  const significant = digits.replace(/0+$/, "");
  const exponent = Number(match[4] ?? 0) - (match[3]?.length ?? 0) + digits.length - significant.length;
  return `${match[1] === "-" ? "-" : ""}${significant}e${exponent}`;
}

function localDateTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf())) return "";
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, -1);
}

export function TypedAnswer({ schema, error, pointer, busy, labels, onReply, extra }: {
  schema: AnswerSchema; error?: string | undefined; pointer?: string | undefined; busy?: boolean | undefined;
  labels: { submit: string; decline: string; number: string }; onReply: (value: TypedReply) => void; extra?: ComponentChildren;
}) {
  const [draft, setDraft] = useState<Map<string, AnswerValue>>(() => new Map(Object.entries(schema.properties).flatMap(([key, property]) =>
    property.default !== undefined ? [[key, property.default] as const] : [])));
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
        if (value === undefined || value === "") continue;
        const numeric = Number(value);
        if (!Number.isFinite(numeric) || (typeof value === "string" && decimalIdentity(value) !== decimalIdentity(String(numeric))) || (Number.isInteger(numeric) && !Number.isSafeInteger(numeric))) { setNumberError(key); return; }
        answer.push([key, numeric]);
      } else if (value !== undefined) answer.push([key, value]);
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
      if (property.type === "boolean") return <Group key={key} label={label} help={help} error={fieldError} required={required}>
        <Check checked={value === true} disabled={busy} onChange={checked => set(key, checked)}>{label}</Check>
      </Group>;
      if (property.type === "array") {
        const selected = Array.isArray(value) ? value : [];
        return <Group key={key} label={label} help={help} error={fieldError} required={required}>
          {property.items.anyOf.map(choice => <Check key={choice.const} checked={selected.includes(choice.const)} disabled={busy || (!selected.includes(choice.const) && selected.length >= (property.maxItems ?? Infinity))} onChange={checked => set(key, checked ? [...selected, choice.const] : selected.filter(value => value !== choice.const))}>{choice.title}</Check>)}
        </Group>;
      }
      if (property.type === "string" && property.oneOf) return <Group key={key} label={label} help={help} error={fieldError} required={required}>
        <ChoiceList label={label} choices={property.oneOf.map(choice => ({ value: choice.const, label: choice.title }))} value={typeof value === "string" ? value : undefined} onChange={choice => set(key, choice)} required={required} disabled={busy} />
      </Group>;
      const numeric = property.type === "number" || property.type === "integer";
      const format = property.type === "string" ? property.format : undefined;
      return <Field key={key} label={label} help={help} error={fieldError} disabled={busy} required={required}
        type={numeric ? "number" : format === "uri" ? "url" : format === "date-time" ? "datetime-local" : format ?? "text"}
        value={typeof value === "string" ? (format === "date-time" ? localDateTime(value) : value) : typeof value === "number" ? value : ""}
        min={numeric ? property.minimum : undefined} max={numeric ? property.maximum : undefined}
        step={numeric ? property.type === "integer" ? 1 : "any" : format === "date-time" ? "any" : undefined}
        minLength={property.type === "string" ? property.minLength : undefined} maxLength={property.type === "string" ? property.maxLength : undefined}
        onInput={event => {
          const next = event.currentTarget.value;
          if (format === "date-time") { const date = new Date(next); set(key, Number.isFinite(date.valueOf()) ? date.toISOString() : undefined); }
          else set(key, numeric && !next ? undefined : next);
        }} />;
    })}
    {error && !keys.some(matches) ? <div role="alert">{error}</div> : null}
    <div class="acts">{extra}<Button variant="ghost" disabled={busy} onClick={() => onReply({ action: "decline" })}>{labels.decline}</Button>
      <Button type="submit" variant="primary" disabled={busy}>{labels.submit}</Button></div>
  </form>;
}
