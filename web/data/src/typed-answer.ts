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
