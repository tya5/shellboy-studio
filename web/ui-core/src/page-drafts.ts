import { signal } from "@preact/signals";
import type { Operations } from "../../data/src/operations";
import type { MessageSendArgs } from "../../data/src/protocol";
import type { OpError } from "../../data/src/errors";

const COMPOSER_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export const isComposerImage = (file: File) => COMPOSER_IMAGE_TYPES.some(type => type === file.type.toLowerCase());
/** A draft belongs to its Thread in one data directory, not to the Core instance that answers (#613). */
export interface DraftTarget { thread: string }
type State = "ready" | "uploading" | "accepted" | "refused" | "unconfirmed" | "notProcessed";
// Core names its managed file by this ID alone; a browser draft never carries a path (#533).
type Managed = { id: string };
// `note` is one area-note line; its crop is an ordinary image attachment.
// The browser keeps the bytes until the draft leaves: a new Core instance needs them uploaded again.
interface DraftImage { id: number; file: File; name: string; size: number; kind: "image" | "file"; state: State; reason?: string | OpError; managed?: Managed; note?: string }
type Step<Payload, Done extends string> = { kind: "none" | "refused" | Done } | { kind: "uncertain"; id: string; payload: Payload };
export type PathPayload = { thread: string; path: string; kind: "image" | "file" };
export type DraftMessagePayload = { command: "message.send"; args: MessageSendArgs } | { command: "draft.submit"; thread: string; draft: Record<string, unknown> };
type PathDraft = { path: string; name: string; bytes: number | null; kind: "image" | "file"; key: string; attachment: Step<PathPayload, "confirmed">; message: Step<DraftMessagePayload, "applied"> };
interface PageDraft { pathAttachment?: PathDraft; text: string; id?: string; images: readonly DraftImage[]; preparingImages?: boolean }
const frozen = (draft: PageDraft) => draft.pathAttachment?.attachment.kind === "uncertain" || draft.pathAttachment?.message.kind === "uncertain";
export const draftControls = (draft: PageDraft) => ({
  editable: !draft.preparingImages && !frozen(draft),
  removePath: !draft.preparingImages && (draft.pathAttachment?.attachment.kind === "none" || draft.pathAttachment?.attachment.kind === "refused"),
  canSend: !draft.preparingImages && draft.pathAttachment?.message.kind !== "uncertain" && !draft.images.some(image => image.state === "unconfirmed"),
});
const empty: PageDraft = { text: "", images: [] };
/** The message text: the typed text, then each area-note line in note order. */
export const draftMessageText = (draft: Pick<PageDraft, "text" | "images">) => {
  const notes = draft.images.flatMap(image => image.note ? [image.note] : []);
  return notes.length ? [draft.text.trim(), ...notes].filter(Boolean).join("\n\n") : draft.text;
};
/** Typed text, area notes, or device attachments: Core accepts a draft with attachments and no text. */
export const draftHasContent = (draft: Pick<PageDraft, "text" | "images">) => draft.images.length > 0 || !!draftMessageText(draft).trim();
const key = ({ thread }: DraftTarget) => thread;
// Core DRAFT_IMAGE_CHUNK_BYTES (decoded bytes, not base64 length).
const chunkBytes = 1024 * 1024;
/** Core refused an operation ID minted by an earlier instance that it holds no receipt for (`operation_epoch_stale`). */
export const draftStepExpired = (error: OpError) => error.kind === "unconfirmed" && error.reason === "operation_epoch_stale";
export const draftOutcomeUncertain = (error: OpError) => error.kind === "unconfirmed" || error.kind === "invalid_response" || error.kind === "connection_lost" || (error.kind === "owner" && error.code === "io_failed");

export class PageDrafts {
  private readonly entries = signal<ReadonlyMap<string, PageDraft>>(new Map());
  private serial = 0;
  private generation = 0;
  /** Another data directory: its Threads are not these drafts' Threads. */
  reset() { this.generation++; this.entries.value = new Map(); }
  /**
   * A new Core instance of the same data directory. Text and path selections stay. The old instance's
   * uploads and pins ended with it, so every device attachment is again a local file to upload (#613).
   */
  rebind() {
    this.generation++;
    const next = new Map<string, PageDraft>();
    // An open send keeps its draft read-only (`preparingImages`) until it ends (#613).
    for (const [id, draft] of this.entries.peek()) next.set(id, { ...draft, id: undefined,
      images: draft.images.map(({ reason: _reason, managed: _managed, ...row }) => ({ ...row, state: "ready" as const })) });
    this.entries.value = next;
  }
  text(target: DraftTarget, text: string) { this.change(target, draft => !draftControls(draft).editable ? draft : { ...draft, text }); }
  clear(target: DraftTarget) { this.change(target, () => empty); }
  finishImages(target: DraftTarget) { this.change(target, draft => ({ ...draft, preparingImages: false })); }
  get(target?: DraftTarget): PageDraft { return target ? this.entries.value.get(key(target)) ?? empty : empty; }
  /** Every Thread's draft, read reactively (the reload copy of #650 follows it). */
  all(): ReadonlyMap<string, Pick<PageDraft, "text">> { return this.entries.value; }
  private change(target: DraftTarget, reduce: (draft: PageDraft) => PageDraft) {
    const next = new Map(this.entries.peek());
    const id = key(target), draft = reduce(next.get(id) ?? empty);
    if (!draft.text && !draft.images.length && !draft.pathAttachment && !draft.preparingImages) next.delete(id);
    else next.set(id, draft);
    this.entries.value = next;
  }
  remove(target: DraftTarget, id: number) {
    this.change(target, draft => !draftControls(draft).editable ? draft : ({ ...draft, images: draft.images.filter(row => row.id !== id || row.state === "accepted" || row.state === "unconfirmed") }));
  }
  pick(target: DraftTarget, files: readonly File[]) {
    if (!files.length) return;
    this.change(target, draft => !draftControls(draft).editable ? draft : ({ ...draft, images: [...draft.images, ...files.map(file => ({ id: ++this.serial, file, name: file.name, size: file.size, kind: isComposerImage(file) ? "image" as const : "file" as const, state: "ready" as const }))] }));
  }
  addNote(target: DraftTarget, crop: File, note: string): boolean {
    let added = false;
    this.change(target, draft => {
      if (!draftControls(draft).editable) return draft;
      added = true;
      return { ...draft, images: [...draft.images, { id: ++this.serial, file: crop, name: crop.name, size: crop.size, kind: "image", state: "ready", note }] };
    });
    return added;
  }
  selectPath(target: DraftTarget, file: { path: string; name: string; bytes: number | null; kind: "image" | "file" }, key: string) {
    this.change(target, draft => draft.preparingImages || draft.pathAttachment ? draft : {
      ...draft, pathAttachment: { path: file.path, name: file.name, bytes: file.bytes, kind: file.kind, key, attachment: { kind: "none" }, message: { kind: "none" } },
    });
  }
  removePath(target: DraftTarget) {
    this.change(target, draft => draftControls(draft).removePath ? { ...draft, pathAttachment: undefined } : draft);
  }
  private changePath(target: DraftTarget, key: string, reduce: (path: PathDraft) => PathDraft | undefined) {
    this.change(target, draft => {
      const path = draft.pathAttachment;
      if (path?.key !== key) return draft;
      const next = reduce(path);
      return next ? { ...draft, pathAttachment: next } : empty;
    });
  }
  reserveAttachment(target: DraftTarget, key: string, id: string, payload: PathPayload) {
    this.changePath(target, key, path => ({ ...path, attachment: { kind: "uncertain", id, payload } }));
  }
  settleAttachment(target: DraftTarget, key: string, id: string, kind: "confirmed" | "refused") {
    this.changePath(target, key, path => path.attachment.kind === "uncertain" && path.attachment.id === id
      ? { ...path, attachment: { kind } } : path);
  }
  reserveMessage(target: DraftTarget, key: string, id: string, payload: DraftMessagePayload) {
    this.changePath(target, key, path => ({ ...path, message: { kind: "uncertain", id, payload } }));
  }
  /** The person dropped an open send whose instance ended: the draft is theirs to edit again (#613). */
  releaseMessage(target: DraftTarget, key: string) {
    this.change(target, draft => {
      const path = draft.pathAttachment;
      const message = path?.key === key && path.message.kind === "uncertain" ? { kind: "refused" as const } : path?.message;
      return { ...draft, preparingImages: false, ...(path && message && { pathAttachment: { ...path, message } }) };
    });
  }
  settleMessage(target: DraftTarget, key: string, id: string, kind: "applied" | "refused") {
    this.change(target, draft => {
      const path = draft.pathAttachment;
      if (path?.key !== key || path.message.kind !== "uncertain" || path.message.id !== id) return draft;
      return kind === "applied" ? empty : { ...draft, preparingImages: false, pathAttachment: { ...path, message: { kind } } };
    });
  }

  async prepare(target: DraftTarget, instance: string, current: () => boolean, ops: Operations): Promise<Record<string, unknown> | undefined> {
    const draft = this.get(target);
    if (draft.preparingImages || draft.images.some(row => row.state === "unconfirmed") || !current()) return undefined;
    const generation = this.generation;
    const change = (reduce: (draft: PageDraft) => PageDraft) => { if (this.generation === generation) this.change(target, reduce); };
    const id = draft.id ?? ops.localMutationKey();
    change(prior => ({ ...prior, id, preparingImages: true }));
    const update = (image: DraftImage, state: State, reason?: string | OpError, managed?: Managed) => change(prior => ({ ...prior,
      images: prior.images.map(row => row.id === image.id ? { ...row, state, reason, managed } : row.state === "ready" || row.state === "refused" ? { ...row, state: "notProcessed", reason: undefined } : row),
    }));
    let prepared = false;
    try {
      for (const image of draft.images) {
        if (!current()) break;
        if (image.managed) continue;
        const file = image.file;
        update(image, "uploading");
        const call = (action: Record<string, unknown>) => ops.draftImage(instance, id, action);
        const begin = await call({ type: "begin", encoded_bytes: file.size, ...(image.kind === "file" ? { kind: "file", filename: file.name } : {}) });
        if (!begin.ok || begin.value.type !== "begun" || typeof begin.value.upload_id !== "string") {
          update(image, "refused", begin.ok ? "Core did not confirm an upload ID" : begin.error); break;
        }
        const upload_id = begin.value.upload_id;
        let issue: string | OpError | undefined;
        for (let offset = 0; offset < file.size;) {
          if (!current()) { issue = "Attachment transfer stopped after leaving the conversation"; break; }
          try {
            const bytes = new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer());
            if (!current()) { issue = "Attachment transfer stopped after leaving the conversation"; break; }
            let binary = "";
            for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            const append = await call({ type: "append", upload_id, offset, base64: btoa(binary) });
            offset += bytes.length;
            if (!append.ok || append.value.type !== "appended" || append.value.received_bytes !== offset) {
              issue = append.ok ? "Core did not confirm the attachment chunk" : append.error; break;
            }
          } catch { issue = "Could not read the selected attachment"; break; }
        }
        if (issue || !current()) { update(image, "refused", issue ?? "Attachment transfer stopped after leaving the conversation"); break; }
        const commit = await call({ type: "commit", upload_id });
        if (!commit.ok) { update(image, draftOutcomeUncertain(commit.error) ? "unconfirmed" : "refused", commit.error); break; }
        const managed = commit.value.attachment as (Partial<Managed> & { kind?: unknown }) | undefined;
        if (commit.value.type !== "committed" || typeof managed?.id !== "string" || (managed.kind ?? "image") !== image.kind) {
          update(image, "unconfirmed", "Core did not confirm the committed attachment"); break;
        }
        update(image, "accepted", undefined, { id: managed.id });
      }
      const images = this.get(target).images;
      if (!current() || !images.length || images.some(row => !row.managed)) return undefined;
      const text = draftMessageText(draft);
      const start = new TextEncoder().encode(text).length;
      prepared = true;
      return { draft_id: id, revision: 0, text: text + "\ufffc".repeat(images.length), cursor: start + 3 * images.length,
        attachments: images.map((row, index) => ({ id: row.managed!.id, position: start + 3 * index, kind: row.kind, state: "ready" })), folds: [], literal_paste: false };
    } finally { if (!prepared) change(prior => ({ ...prior, preparingImages: false })); }
  }
}
