import type { ArtifactSummary, AttachmentDetails } from "./protocol";

export const OUTPUTS_CAPABILITY = "events.outputs_image";
const WINDOW_LIMIT = 50;
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const whole = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
const prefix = (value: unknown) => value === "complete" || value === "row_limit" || value === "byte_limit" || value === "first_row_too_large" ? value : undefined;

const validVersion = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
export const validArtifactStamp = (raw: unknown): boolean => record(raw) && validVersion(raw.version) && typeof raw.created_at === "string";
export const validArtifactVersion = (raw: unknown): boolean => record(raw) && validArtifactStamp(raw)
  && typeof raw.uri === "string" && typeof raw.title === "string" && (raw.mime === null || typeof raw.mime === "string");
export const validArtifactIdentity = (raw: Record<string, unknown>, thread: string): boolean => raw.thread_id === thread
  && typeof raw.artifact_id === "string" && raw.artifact_id.length > 0
  && typeof raw.created_at === "string" && typeof raw.updated_at === "string";
export const isOutputArtifact = (row: unknown, thread: string): row is ArtifactSummary =>
  record(row) && validArtifactIdentity(row, thread) && validArtifactVersion(row.latest);
export const isOutputAttachment = (row: unknown, thread: string): row is AttachmentDetails =>
  record(row) && row.thread_id === thread && typeof row.attachment_id === "string" && row.attachment_id.length > 0
  && typeof row.source_node_id === "string" && typeof row.delivery_status === "string"
  && typeof row.path === "string" && (row.kind === "file" || row.kind === "image")
  && typeof row.selected === "boolean" && typeof row.managed === "boolean"
  && (row.unavailable_reason === undefined || typeof row.unavailable_reason === "string");

type Attachment = AttachmentDetails & { selected_order: number };
export type OutputsWindow = {
  artifacts: ArtifactSummary[];
  attachments: Attachment[];
  artifactsComplete: boolean;
  attachmentsComplete: boolean;
  changeCursor: string;
  artifactCursor?: string;
  attachmentCursor?: string;
};
type Section<Row> = { items: readonly Row[]; complete: boolean };
export type OutputsCut = { artifacts: Section<ArtifactSummary>; attachments: Section<AttachmentDetails> };
type Edit<Row> = { key: string; item?: Row; admit?: boolean };
export type OutputsDelta = { kind: "lost" } | {
  kind: "complete";
  artifacts: Edit<ArtifactSummary>[];
  attachments: Edit<Attachment>[];
  artifactsComplete?: boolean;
  attachmentsComplete?: boolean;
};

const isAttachment = (row: unknown, thread: string): row is Attachment =>
  record(row) && whole(row.selected_order) && isOutputAttachment(row, thread);
const artifactKey = (row: ArtifactSummary) => row.artifact_id;
const attachmentKey = (row: AttachmentDetails) => row.attachment_id;
const unique = (keys: readonly string[]) => new Set(keys).size === keys.length;

export function decodeOutputsWindow(raw: unknown, thread: string): OutputsWindow | undefined {
  if (!record(raw) || raw.thread_id !== thread || !id(raw.change_cursor) || raw.change_cursor.length > 1024
    || typeof raw.artifacts_truncated !== "boolean" || !Array.isArray(raw.artifacts) || !Array.isArray(raw.attachments)
    || raw.artifacts.length > WINDOW_LIMIT || raw.attachments.length > WINDOW_LIMIT) return;
  const coverage = prefix(raw.attachment_window);
  if (!coverage || !raw.artifacts.every(row => isOutputArtifact(row, thread)) || !raw.attachments.every(row => isAttachment(row, thread))
    || !unique(raw.artifacts.map(artifactKey)) || !unique(raw.attachments.map(attachmentKey))) return;
  const validCursor = (cursor: unknown) => id(cursor) && cursor.length <= 8192;
  if ((raw.artifact_next_cursor !== undefined && (!validCursor(raw.artifact_next_cursor) || !raw.artifacts_truncated || !raw.artifacts.length))
    || (raw.attachment_next_cursor !== undefined && (!validCursor(raw.attachment_next_cursor) || coverage === "complete" || !raw.attachments.length))) return;
  return { artifactCursor: typeof raw.artifact_next_cursor === "string" ? raw.artifact_next_cursor : undefined,
    attachmentCursor: typeof raw.attachment_next_cursor === "string" ? raw.attachment_next_cursor : undefined,
    artifacts: raw.artifacts, attachments: raw.attachments, artifactsComplete: !raw.artifacts_truncated,
    attachmentsComplete: coverage === "complete", changeCursor: raw.change_cursor };
}

function decodeEdits<Row>(value: unknown, keyField: string, isRow: (row: unknown) => row is Row, key: (row: Row) => string,
  prefixRequired: boolean): Edit<Row>[] | undefined {
  if (!Array.isArray(value)) return;
  const edits: Edit<Row>[] = [];
  for (const edit of value) {
    if (!record(edit)) return;
    if (edit.kind === "remove" && id(edit[keyField])) edits.push({ key: edit[keyField] });
    else if (edit.kind === "upsert" && isRow(edit.item) && (!prefixRequired || typeof edit.in_prefix === "boolean")) {
      edits.push({ key: key(edit.item), item: edit.item, admit: edit.in_prefix !== false });
    } else return;
  }
  return unique(edits.map(edit => edit.key)) ? edits : undefined;
}

export function decodeOutputsDelta(raw: unknown, thread: string): OutputsDelta | undefined {
  if (!record(raw)) return;
  if (raw.coverage === "lost") return { kind: "lost" };
  if (raw.coverage !== "complete") return;
  const coverage = prefix(raw.attachment_window);
  if ((raw.attachment_window !== undefined && !coverage)
    || (raw.artifacts_truncated !== undefined && typeof raw.artifacts_truncated !== "boolean")) return;
  const artifacts = decodeEdits(raw.artifacts, "artifact_id", (row): row is ArtifactSummary => isOutputArtifact(row, thread), artifactKey, false);
  const attachments = decodeEdits(raw.attachments, "attachment_id", (row): row is Attachment => isAttachment(row, thread), attachmentKey, true);
  if (!artifacts || !attachments) return;
  return { kind: "complete", artifacts, attachments,
    artifactsComplete: raw.artifacts_truncated === undefined ? undefined : !raw.artifacts_truncated,
    attachmentsComplete: coverage === undefined ? undefined : coverage === "complete" };
}

function merge<Row>(previous: Section<Row> | undefined, key: (row: Row) => string, edits: readonly Edit<Row>[], complete?: boolean): Section<Row> {
  const nextComplete = complete ?? previous?.complete ?? false;
  if (previous && edits.length === 0 && previous.complete === nextComplete) return previous;
  const rows = new Map(previous?.items.map(row => [key(row), row] as const));
  for (const edit of edits) {
    if (!edit.item) rows.delete(edit.key);
    else if (edit.admit !== false || rows.has(edit.key)) rows.set(edit.key, edit.item);
  }
  return { items: [...rows.values()], complete: nextComplete };
}

/** Window absence is not a tombstone. A same-owner rebaseline merges its saved rows. */
export function acceptOutputsWindow(window: OutputsWindow, previous?: OutputsCut): OutputsCut {
  return {
    artifacts: merge(previous?.artifacts, artifactKey, window.artifacts.map(item => ({ key: artifactKey(item), item })), window.artifactsComplete),
    attachments: merge(previous?.attachments, attachmentKey, window.attachments.map(item => ({ key: attachmentKey(item), item })), window.attachmentsComplete),
  };
}

export function applyOutputsDelta(cut: OutputsCut, delta: Extract<OutputsDelta, { kind: "complete" }>): OutputsCut {
  return { artifacts: merge(cut.artifacts, artifactKey, delta.artifacts, delta.artifactsComplete),
    attachments: merge(cut.attachments, attachmentKey, delta.attachments, delta.attachmentsComplete) };
}

export function outputsEmpty(section: Section<unknown> | undefined): boolean {
  return !!section?.complete && section.items.length === 0;
}

/** A continuation only adds unseen keys; the committed feed owns existing rows. */
export function appendOutputs<Row>(section: Section<Row>, items: readonly Row[], key: (row: Row) => string,
  removed: ReadonlySet<string>, reachedEnd: boolean): Section<Row> {
  const seen = new Set(section.items.map(key));
  const merged = [...section.items, ...items.filter(row => !seen.has(key(row)) && !removed.has(key(row)))];
  return { items: merged, complete: reachedEnd && (merged.length > 0 || section.complete) };
}
