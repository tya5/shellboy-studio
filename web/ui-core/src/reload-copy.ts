import type { MessageSendArgs } from "../../data/src/protocol";
import type { QuestionDraft } from "../../data/src/human-inbox";
import type { OwnSend, OwnSendEntry, SendFailure } from "./model";

/**
 * The shape of the local reload copy (Studio #650): what a reload of this tab restores, and nothing else. A Thread's
 * composer text and its open plain-text send are one value, so a draft that becomes a send is one write. Not copied:
 * accepted rows, attachments, paths, area notes, and every send that carries files or a path (its text is the draft's).
 */
type CopiedSend =
  | { state: "open" | "refused"; operationId: string; instance: string; text: string; args: MessageSendArgs; failure?: SendFailure }
  | { state: "returned"; operationId: string; failure: SendFailure };
type CopiedThread = { text?: string; send?: CopiedSend };
type CopiedQuestion = { text: string } | { fields: [string, unknown][] };

export const localCopyScope = (directory: string) => JSON.stringify(["directory", directory]);
const threadTarget = (thread: string) => JSON.stringify(["thread", thread]);
const questionTarget = (question: string) => JSON.stringify(["question", question]);

/** A plain-text send as the page shows it: open (sending or unconfirmed), refused with its text, or its returned diagnosis. */
function copiedSend(row: OwnSendEntry): CopiedSend | undefined {
  if (row.kind !== "plain") return undefined;
  if (row.state === "returned") return { state: "returned", operationId: row.operationId, failure: row.failure };
  if (row.state === "accepted" || !row.args) return undefined;
  const { operationId, instance, text, args } = row;
  return row.state === "refused" ? { state: "refused", operationId, instance, text, args, ...(row.failure && { failure: row.failure }) }
    : { state: "open", operationId, instance, text, args };
}

/** Page memory, as the copy of its scope holds it. */
export function localCopyValues(drafts: ReadonlyMap<string, { text: string }>, sends: readonly OwnSendEntry[],
  questions: ReadonlyMap<string, QuestionDraft> | undefined): Map<string, CopiedThread | CopiedQuestion> {
  const threads = new Map<string, CopiedThread>();
  for (const [thread, draft] of drafts) if (draft.text) threads.set(thread, { text: draft.text });
  const selected = new Map<string, OwnSendEntry>();
  for (const row of sends) {
    const send = copiedSend(row);
    const previous = selected.get(row.thread);
    if (send && (send.state === "open" || !previous || copiedSend(previous)?.state !== "open")) selected.set(row.thread, row);
  }
  for (const [thread, row] of selected) {
    const draft = threads.get(thread);
    if (row.state === "refused" && row.failure && !draft?.text) {
      // #650 restores a refusal into the empty composer; the in-page slot is not a reload fact.
      threads.set(thread, { text: row.text, send: { state: "returned", operationId: row.operationId, failure: row.failure } });
    } else threads.set(thread, { ...draft, send: copiedSend(row)! });
  }
  const values = new Map<string, CopiedThread | CopiedQuestion>([...threads].map(([thread, value]) => [threadTarget(thread), value]));
  for (const [id, draft] of questions ?? []) values.set(questionTarget(id), "text" in draft ? { text: draft.text } : { fields: [...draft.fields] });
  return values;
}

const object = (v: unknown): Record<string, unknown> | undefined => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function failure(raw: unknown): SendFailure | undefined {
  const v = object(raw), diagnostic = object(v?.diagnostic);
  if (typeof v?.message !== "string") return undefined;
  const pick = (key: string) => typeof diagnostic?.[key] === "string" ? { [key]: diagnostic[key] as string } : {};
  return { message: v.message, ...(v.configuration === true && { configuration: true }),
    ...(diagnostic && { diagnostic: { ...pick("code"), ...pick("hint"), ...pick("operationId") } }) };
}

/**
 * A restored plain-text send. An open one comes back Unconfirmed under its original ID and instance: the receipt and
 * History decide it, and only the person sends it again. A refused one keeps its text and failure; a returned one its
 * diagnosis.
 */
function restoredSend(thread: string, raw: unknown): OwnSendEntry | undefined {
  const v = object(raw);
  if (!v || !text(v.operationId)) return undefined;
  const operationId = v.operationId;
  if (v.state === "returned") {
    const why = failure(v.failure);
    return why && { thread, operationId, state: "returned", kind: "plain", failure: why };
  }
  if (v.state !== "open" && v.state !== "refused") return undefined;
  const args = object(v.args);
  if (!text(v.instance) || !text(v.text) || !args || args.thread_id !== thread || args.text !== v.text) return undefined;
  const why = v.failure === undefined ? undefined : failure(v.failure);
  if (v.failure !== undefined && !why) return undefined;
  const record: OwnSend = { thread, instance: v.instance, operationId, text: v.text, kind: "plain", slotKey: operationId, place: "tail",
    state: v.state === "open" ? "unconfirmed" : "refused", args: args as unknown as MessageSendArgs,
    ...(args.resume_recovery === true && { resumeRecovery: true as const }), ...(why && { failure: why }) };
  return record;
}

function restoredQuestion(raw: unknown): QuestionDraft | undefined {
  const v = object(raw);
  if (typeof v?.text === "string") return { text: v.text };
  if (!Array.isArray(v?.fields) || !v.fields.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string")) return undefined;
  return { fields: new Map(v.fields as [string, unknown][]) };
}

/** One entry of the copy, as page memory takes it back; an entry that cannot be read is undefined and is dropped alone. */
export type RestoredEntry =
  | { kind: "thread"; thread: string; text?: string; send?: OwnSendEntry }
  | { kind: "question"; question: string; draft: QuestionDraft };

export function restoredEntry(target: string, value: unknown): RestoredEntry | undefined {
  let key: unknown;
  try { key = JSON.parse(target); } catch { return undefined; }
  if (!Array.isArray(key) || key.length !== 2 || !text(key[1])) return undefined;
  const id = key[1];
  if (key[0] === "question") {
    const draft = restoredQuestion(value);
    return draft && { kind: "question", question: id, draft };
  }
  const v = object(value);
  if (key[0] !== "thread" || !v) return undefined;
  const send = v.send === undefined ? undefined : restoredSend(id, v.send);
  if (v.send !== undefined && !send) return undefined;
  if (v.text !== undefined && typeof v.text !== "string") return undefined;
  return { kind: "thread", thread: id, ...(text(v.text) && { text: v.text }), ...(send && { send }) };
}
