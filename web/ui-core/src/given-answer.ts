import { retainedStringBytes } from "../../data/src/retained-budget";
import type { HistoryItem } from "../../data/src/protocol";
import { answerFieldTitle, answerOptionTitle, renderableAnswerSchema, type AnswerProperty } from "../../data/src/typed-answer";
import { formatDate, formatNumber } from "./format";
import type { Lang, Translate } from "./i18n";

import { givenAnswerFact, type GivenAnswer } from "../../data/src/typed-answer";
export type { GivenAnswer } from "../../data/src/typed-answer";
export const typedAnswerRelation = (row: HistoryItem) => {
  const relation = row.provenance?.message;
  return row.kind === "user" && relation?.expect_reply === false && relation.reply_to && relation.reply_action ? relation : undefined;
};

function formatField(field: AnswerProperty, value: unknown, lang: Lang, t: Translate): string[] | undefined {
  if (field.type === "boolean") return typeof value === "boolean" ? [t(value ? "inbox.answerYes" : "inbox.answerNo")] : undefined;
  if (field.type === "number" || field.type === "integer") {
    if (typeof value !== "number" || !Number.isFinite(value) || field.type === "integer" && !Number.isInteger(value)
        || value < (field.minimum ?? -Infinity) || value > (field.maximum ?? Infinity)) return;
    return [formatNumber(value, lang, { maximumSignificantDigits: 21 })];
  }
  if (field.type === "array") {
    if (!Array.isArray(value) || new Set(value).size !== value.length
        || value.length < (field.minItems ?? 0) || value.length > (field.maxItems ?? Infinity)) return;
    const choices = value.map(entry => field.items.anyOf.find(option => option.const === entry));
    return choices.every(choice => choice !== undefined) ? choices.map(answerOptionTitle) : undefined;
  }
  if (field.type !== "string" || typeof value !== "string") return;
  const length = [...value].length;
  if (length < (field.minLength ?? 0) || length > (field.maxLength ?? Infinity)) return;
  if (field.oneOf) {
    const choice = field.oneOf.find(option => option.const === value);
    return choice ? [answerOptionTitle(choice)] : undefined;
  }
  if (field.format === "date") {
    const day = new Date(`${value}T00:00:00Z`);
    return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(+day) && day.toISOString().startsWith(value)
      ? [formatDate(day, lang, { dateStyle: "long", timeZone: "UTC" })] : undefined;
  }
  if (field.format === "date-time") return /^\d{4}-\d\d-\d\dT.+(?:Z|[+-]\d\d:\d\d)$/i.test(value) && Number.isFinite(Date.parse(value)) ? [formatDate(Date.parse(value), lang, { dateStyle: "long", timeStyle: "short" })] : undefined;
  return value.length ? [value] : [];
}

export function composeGivenAnswer(row: HistoryItem, schema: unknown, lang: Lang, t: Translate): GivenAnswer | undefined {
  const relation = typedAnswerRelation(row);
  if (relation?.reply_action === "decline") return t("inbox.decline");
  if (relation?.reply_action !== "accept" || !renderableAnswerSchema(schema)) return;
  const item = row.items?.length === 1 ? row.items[0] : undefined;
  if (item?.kind !== "text" || item.text_complete !== true) return;
  let value: unknown;
  try { value = JSON.parse(item.text); } catch { return; }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const answer = value as Record<string, unknown>;
  if (Object.keys(answer).some(key => !Object.hasOwn(schema.properties, key)) || schema.required?.some(key => !Object.hasOwn(answer, key))) return;
  const fields = [];
  for (const [key, field] of Object.entries(schema.properties)) {
    if (!Object.hasOwn(answer, key)) continue;
    const values = formatField(field, answer[key], lang, t);
    if (!values) return;
    if (values.length) fields.push({ key, label: answerFieldTitle(key, field), values });
  }
  return fields;
}

export function givenAnswerAdmission(language: () => Lang, translate: () => Translate,
  readSchema: (id: string, cancel: import("../../data/src").Cancel) => Promise<unknown>) {
  const mount = {};
  const schemaOn = (row: HistoryItem) => row.kind === "assistant" && row.provenance?.message?.expect_reply === true
    ? row.provenance.message.answer_schema : undefined;
  const admit = (row: HistoryItem, schema: unknown) => {
    const words = composeGivenAnswer(row, schema, language(), translate());
    return Object.freeze({ ...row, [givenAnswerFact]: words === undefined
      ? { kind: "body" as const, mount } : { kind: "words" as const, words } });
  };
  return {
    async page(rows: readonly HistoryItem[], loaded: readonly HistoryItem[], cancel: import("../../data/src").Cancel) {
      const prior = new Map(loaded.filter(row => row[givenAnswerFact]).map(row => [row.node_id, row]));
      if (!rows.some(row => typedAnswerRelation(row) || prior.has(row.node_id))) return rows;
      const schemas = new Map([...loaded, ...rows].flatMap(row => {
        const schema = schemaOn(row);
        return schema && row.node_id ? [[row.node_id, schema] as const] : [];
      }));
      const reads = new Map<string, Promise<unknown>>();
      return Promise.all(rows.map(async row => {
        const own = row[givenAnswerFact];
        const old = row.node_id === undefined ? undefined : prior.get(row.node_id);
        const fact = old?.[givenAnswerFact];
        if (fact) return fact === own ? row : Object.freeze({ ...row, [givenAnswerFact]: fact });
        if (own?.kind === "words" || own?.kind === "body" && own.mount === mount) return row;
        const relation = typedAnswerRelation(row);
        if (!relation) return row;
        let schema: unknown = schemas.get(relation.reply_to);
        if (relation.reply_action === "accept" && schema === undefined) {
          const read = reads.get(relation.reply_to) ?? readSchema(relation.reply_to, cancel);
          reads.set(relation.reply_to, read);
          schema = await read;
        }
        return admit(row, schema);
      }));
    },
    image(row: HistoryItem, loaded: readonly HistoryItem[]) {
      const relation = typedAnswerRelation(row);
      if (!relation) return row;
      const schema = schemaOn(loaded.find(node => node.node_id === relation.reply_to) ?? {});
      if (relation.reply_action === "accept" && schema === undefined) return;
      return admit(row, schema);
    },
  };
}

export function givenAnswerBytes(row: HistoryItem | undefined): number {
  const fact = row?.[givenAnswerFact];
  if (!fact) return 0;
  if (fact.kind === "body") return 32;
  const words = fact.words;
  return 48 + (typeof words === "string" ? retainedStringBytes(words) : words.reduce((sum, field) => sum + 64
    + retainedStringBytes(field.key) + retainedStringBytes(field.label) + field.values.reduce((n, value) => n + retainedStringBytes(value), 0), 0));
}
