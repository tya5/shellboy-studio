import { signal } from "@preact/signals";
import type { Operations } from "../../data/src/operations";
import type { OpError } from "../../data/src/errors";

export const COMPOSER_IMAGE_TYPES = ["image/png"] as const; // Core v0.23.0; extend only when #571 is pinned.
export const isComposerImage = (file: File) => COMPOSER_IMAGE_TYPES.some(type => type === file.type.toLowerCase());
export interface DraftTarget { instance: string; thread: string }
type State = "ready" | "uploading" | "accepted" | "refused" | "unconfirmed" | "notProcessed";
type Managed = { id: string; path: string };
interface DraftImage { id: number; file?: File; name: string; state: State; reason?: string; managed?: Managed }
type PathAttachment = { path: string; refused?: boolean; attachmentOperation?: string; messageOperation?: string; localOperation: string };
interface PageDraft { pathAttachment?: PathAttachment; text: string; id?: string; images: readonly DraftImage[]; busy?: boolean }
const empty: PageDraft = { text: "", images: [] };
const key = ({ instance, thread }: DraftTarget) => JSON.stringify([instance, thread]);
// Core DRAFT_IMAGE_CHUNK_BYTES (decoded bytes, not base64 length).
const chunkBytes = 1024 * 1024;
const uncertain = (error: OpError) => error.kind === "unconfirmed" || error.kind === "invalid_response" || error.kind === "connection_lost" || (error.kind === "owner" && error.code === "io_failed");

export class PageDrafts {
  private readonly entries = signal<ReadonlyMap<string, PageDraft>>(new Map());
  private serial = 0;
  private generation = 0;
  reset() { this.generation++; this.entries.value = new Map(); }
  text(target: DraftTarget, text: string) { this.change(target, draft => draft.busy || draft.pathAttachment?.messageOperation ? draft : { ...draft, text }); }
  clear(target: DraftTarget) { this.change(target, () => empty); }
  lock(target: DraftTarget) { this.change(target, draft => ({ ...draft, busy: true })); }
  unlock(target: DraftTarget) { this.change(target, draft => ({ ...draft, busy: false })); }
  get(target?: DraftTarget): PageDraft { return target ? this.entries.value.get(key(target)) ?? empty : empty; }
  private change(target: DraftTarget, reduce: (draft: PageDraft) => PageDraft) {
    const next = new Map(this.entries.peek());
    const id = key(target), draft = reduce(next.get(id) ?? empty);
    if (!draft.text && !draft.images.length && !draft.pathAttachment && !draft.busy) next.delete(id);
    else next.set(id, draft);
    this.entries.value = next;
  }
  remove(target: DraftTarget, id: number) {
    this.change(target, draft => draft.busy || draft.pathAttachment?.messageOperation ? draft : ({ ...draft, images: draft.images.filter(row => row.id !== id || row.state === "accepted" || row.state === "unconfirmed") }));
  }
  pick(target: DraftTarget, files: readonly File[]) {
    const images = files.filter(isComposerImage);
    if (!images.length) return;
    this.change(target, draft => draft.busy || draft.pathAttachment?.messageOperation ? draft : ({ ...draft, images: [...draft.images, ...images.map(file => ({ id: ++this.serial, file, name: file.name, state: "ready" as const }))] }));
  }
  selectPath(target: DraftTarget, path: string, localOperation: string) {
    this.change(target, draft => draft.busy || (draft.pathAttachment?.attachmentOperation && !draft.pathAttachment.refused) ? draft : { ...draft, pathAttachment: { path, localOperation } });
  }
  removePath(target: DraftTarget) {
    this.change(target, draft => draft.busy || (draft.pathAttachment?.attachmentOperation && !draft.pathAttachment.refused) ? draft : { ...draft, pathAttachment: undefined });
  }
  pathRefused(target: DraftTarget, localOperation: string, refused: boolean) {
    this.change(target, draft => draft.pathAttachment?.localOperation === localOperation
      ? { ...draft, pathAttachment: { ...draft.pathAttachment, refused } } : draft);
  }
  pathOperation(target: DraftTarget, localOperation: string, step: "attachmentOperation" | "messageOperation", id: string) {
    this.change(target, draft => draft.pathAttachment?.localOperation === localOperation
      ? { ...draft, pathAttachment: { ...draft.pathAttachment, [step]: id } } : draft);
  }
  async prepare(target: DraftTarget, current: () => boolean, ops: Operations): Promise<Record<string, unknown> | undefined> {
    const draft = this.get(target);
    if (draft.busy || draft.images.some(row => row.state === "unconfirmed") || !current()) return undefined;
    const generation = this.generation;
    const change = (reduce: (draft: PageDraft) => PageDraft) => { if (this.generation === generation) this.change(target, reduce); };
    const id = draft.id ?? ops.localMutationKey();
    change(prior => ({ ...prior, id, busy: true }));
    const update = (image: DraftImage, state: State, reason?: string, managed?: Managed) => change(prior => ({ ...prior,
      images: prior.images.map(row => row.id === image.id ? { ...row, state, reason, managed, file: state === "accepted" || state === "unconfirmed" ? undefined : row.file } : row.state === "ready" || row.state === "refused" ? { ...row, state: "notProcessed", reason: undefined } : row),
    }));
    let prepared = false;
    try {
      for (const image of draft.images) {
        if (!current()) break;
        if (image.managed) continue;
        const file = image.file;
        if (!file) break;
        update(image, "uploading");
        const call = (action: Record<string, unknown>) => ops.draftImage(target.instance, id, action);
        const begin = await call({ type: "begin", encoded_bytes: file.size });
        if (!begin.ok || begin.value.type !== "begun" || typeof begin.value.upload_id !== "string") {
          update(image, "refused", begin.ok ? "Core did not confirm an upload ID" : begin.error.message); break;
        }
        const upload_id = begin.value.upload_id;
        let issue: string | undefined;
        for (let offset = 0; offset < file.size;) {
          if (!current()) { issue = "Image transfer stopped after leaving the conversation"; break; }
          try {
            const bytes = new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer());
            if (!current()) { issue = "Image transfer stopped after leaving the conversation"; break; }
            let binary = "";
            for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            const append = await call({ type: "append", upload_id, offset, base64: btoa(binary) });
            offset += bytes.length;
            if (!append.ok || append.value.type !== "appended" || append.value.received_bytes !== offset) {
              issue = append.ok ? "Core did not confirm the image chunk" : append.error.message; break;
            }
          } catch { issue = "Could not read the selected image"; break; }
        }
        if (issue || !current()) { update(image, "refused", issue ?? "Image transfer stopped after leaving the conversation"); break; }
        const commit = await call({ type: "commit", upload_id });
        if (!commit.ok) { update(image, uncertain(commit.error) ? "unconfirmed" : "refused", commit.error.message); break; }
        const managed = commit.value.attachment as Partial<Managed> | undefined;
        if (commit.value.type !== "committed" || typeof managed?.id !== "string" || typeof managed.path !== "string") {
          update(image, "unconfirmed", "Core did not confirm the committed image"); break;
        }
        update(image, "accepted", undefined, { id: managed.id, path: managed.path });
      }
      const images = this.get(target).images;
      if (!current() || !images.length || images.some(row => !row.managed)) return undefined;
      const text = draft.text;
      const start = new TextEncoder().encode(text).length;
      prepared = true;
      return { draft_id: id, revision: 0, text: text + "\ufffc".repeat(images.length), cursor: start + 3 * images.length,
        attachments: images.map((row, index) => ({ ...row.managed!, position: start + 3 * index, kind: "image", state: "ready" })), folds: [], literal_paste: false };
    } finally { if (!prepared) change(prior => ({ ...prior, busy: false })); }
  }
}
