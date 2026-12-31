import type { OpError } from "./errors";

export type AnswerValue = string | number | boolean | string[];
export type TypedReply = { action: "accept"; answer: Record<string, AnswerValue> } | { action: "decline" };
export type ReplyInput = string | TypedReply;
type Choice = { const: string; title: string };
export type AnswerProperty = {
  title?: string; description?: string; default?: AnswerValue;
} & (
  | { type: "string"; format?: "email" | "uri" | "date" | "date-time"; minLength?: number; maxLength?: number; oneOf?: Choice[] }
  | { type: "number" | "integer"; minimum?: number; maximum?: number }
  | { type: "boolean" }
  | { type: "array"; items: { anyOf: Choice[] }; minItems?: number; maxItems?: number }
);
export const answerFieldTitle = (key: string, field: AnswerProperty) => field.title ?? key;
export const answerOptionTitle = (choice: Choice) => choice.title;

export interface AnswerSchema {
  type: "object";
  title?: string;
  description?: string;
  properties: Record<string, AnswerProperty>;
  required?: string[];
}

export function answerErrorPointer(error: OpError): string | undefined {
  if (error.kind !== "owner" || error.code !== "invalid_argument" || !error.details || typeof error.details !== "object") return;
  const field = (error.details as { field?: unknown }).field;
  return typeof field === "string" && field.startsWith("/") ? field : undefined;
}

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const optional = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v);
const string = (v: unknown) => typeof v === "string";
const number = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const annotations = (v: Record<string, unknown>) => optional(v.title, string) && optional(v.description, string);
const choices = (v: unknown) => Array.isArray(v) && v.every(c => object(c) && string(c.const) && string(c.title));
const strings = (v: unknown) => Array.isArray(v) && v.every(string);

/** Check that the owner row can be rendered; Core alone validates schema and answer rules. */
export function renderableAnswerSchema(v: unknown): v is AnswerSchema {
  if (!object(v) || v.type !== "object" || !annotations(v) || !object(v.properties) || !optional(v.required, strings)) return false;
  return Object.values(v.properties).every(p => {
    if (!object(p) || !annotations(p)) return false;
    switch (p.type) {
      case "string": return optional(p.default, string) && optional(p.oneOf, choices)
        && optional(p.format, f => ["email", "uri", "date", "date-time"].includes(String(f)) && string(f))
        && optional(p.minLength, number) && optional(p.maxLength, number);
      case "number": case "integer": return optional(p.default, number) && optional(p.minimum, number) && optional(p.maximum, number);
      case "boolean": return optional(p.default, d => typeof d === "boolean");
      case "array": return object(p.items) && choices(p.items.anyOf) && optional(p.default, strings) && optional(p.minItems, number) && optional(p.maxItems, number);
      default: return false;
    }
  });
}

export type GivenAnswer = string | readonly { key: string; label: string; values: readonly string[] }[];
/** Client-owned display decision; a wire object cannot supply this key. */
export const givenAnswerFact = Symbol("givenAnswer");
export type GivenAnswerFact = { kind: "words"; words: GivenAnswer } | { kind: "body"; mount: object; question: string };
