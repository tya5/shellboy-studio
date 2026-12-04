import { signal } from "@preact/signals";

export type DraftImageState = "ready" | "uploading" | "accepted" | "refused" | "unconfirmed" | "notProcessed";
export interface DraftImage { id: number; name: string; file?: File; state: DraftImageState; reason?: string }
export interface DraftTarget { instance: string; thread: string }
export interface ConversationDraft { text: string; images: readonly DraftImage[]; busy?: boolean; issue?: { kind: "limit" | "read"; reason?: string } }
const empty: ConversationDraft = { text: "", images: [] };
const key = ({ instance, thread }: DraftTarget) => JSON.stringify([instance, thread]);
const limitsUrl = (instance: string) => `/composer-image-limits/${encodeURIComponent(instance)}`;
const uploadUrl = ({ instance, thread }: DraftTarget) => `/composer-images/${encodeURIComponent(instance)}/${encodeURIComponent(thread)}`;
const post = (url: string, body?: File) => fetch(url, { method: "POST", body, credentials: "same-origin", redirect: "error" });

export class ConversationDrafts {
  readonly entries = signal<ReadonlyMap<string, ConversationDraft>>(new Map());
  private serial = 0;
  private pendingPick = false;

  get(target?: DraftTarget): ConversationDraft { return target ? this.entries.value.get(key(target)) ?? empty : empty; }
  private change(target: DraftTarget, reduce: (draft: ConversationDraft) => ConversationDraft) {
    const next = new Map(this.entries.peek());
    const id = key(target), draft = reduce(next.get(id) ?? empty);
    if (!draft.text && !draft.images.length && !draft.busy && !draft.issue) next.delete(id);
    else next.set(id, draft);
    this.entries.value = next;
  }
  text(target: DraftTarget, text: string) { this.change(target, draft => ({ ...draft, text })); }
  clear(target: DraftTarget, text: string) {
    this.change(target, draft => ({ ...empty, text: text === draft.text ? "" : draft.text }));
  }
  remove(target: DraftTarget, id: number) {
    this.change(target, draft => draft.busy ? draft : ({ ...draft, issue: undefined, images: draft.images.filter(row => row.id !== id || row.state === "accepted" || row.state === "unconfirmed") }));
  }
  async pick(target: DraftTarget, files: readonly File[], current: () => boolean) {
    if (this.pendingPick || this.get(target).busy || !files.length) return;
    this.pendingPick = true;
    this.change(target, draft => ({ ...draft, busy: true, issue: undefined }));
    try {
      const res = await post(limitsUrl(target.instance));
      const limits = await res.json();
      if (!current()) return;
      if (!res.ok || !Number.isSafeInteger(limits.file) || !Number.isSafeInteger(limits.request) || limits.file <= 0 || limits.request <= 0) {
        this.change(target, draft => ({ ...draft, issue: { kind: "read", reason: typeof limits.reason === "string" ? limits.reason : undefined } }));
        return;
      }
      const retained = [...this.entries.peek().values()].reduce((total, draft) => total + draft.images.reduce((sum, row) => sum + (row.file?.size ?? 0), 0), 0);
      const incoming = files.reduce((sum, file) => sum + file.size, 0);
      if (files.some(file => !file.size || file.size > limits.file) || retained + incoming > limits.request) {
        this.change(target, draft => ({ ...draft, issue: { kind: "limit" } }));
        return;
      }
      this.change(target, draft => ({ ...draft, images: [...draft.images, ...files.map(file => ({ id: ++this.serial, file, name: file.name, state: "ready" as const }))] }));
    } catch {
      if (current()) this.change(target, draft => ({ ...draft, issue: { kind: "read" } }));
    } finally {
      this.pendingPick = false;
      this.change(target, draft => ({ ...draft, busy: false }));
    }
  }
  async send(target: DraftTarget, text: string, current: () => boolean, sendText: (take: () => void) => Promise<boolean>): Promise<boolean> {
    const draft = this.get(target);
    if (draft.busy || draft.images.some(row => row.state === "unconfirmed")) return false;
    const take = () => this.clear(target, text);
    if (!draft.images.length) return sendText(take);
    this.change(target, prior => ({ ...prior, busy: true, issue: undefined }));
    try {
      for (const image of draft.images) {
        if (!current()) return false;
        if (image.state === "accepted" || !image.file) continue;
        this.change(target, prior => ({ ...prior, images: prior.images.map(row => row.id === image.id ? { ...row, state: "uploading", reason: undefined } : row) }));
        let state: DraftImageState = "unconfirmed", reason: string | undefined;
        try {
          const response = await post(uploadUrl(target), image.file);
          const value = await response.json();
          if (response.ok && value.status === "accepted") state = "accepted";
          else if (value.status === "refused") state = "refused";
          if (typeof value.reason === "string") reason = value.reason;
        } catch { /* A lost result cannot establish whether Add ran. */ }
        this.change(target, prior => ({ ...prior, images: prior.images.map(row => row.id === image.id ? { ...row, state, reason } : row.state === "ready" || row.state === "refused" ? { ...row, state: "notProcessed", reason: undefined } : row) }));
        if (state !== "accepted") return false;
      }
      return current() && await sendText(take);
    } finally { this.change(target, prior => ({ ...prior, busy: false })); }
  }
}
