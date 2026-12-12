import { batch, computed, effect, signal } from "@preact/signals-core";
import type { EnrolledRequest } from "./enrolled-transport";
import type { Outcome } from "./errors";
import { PageRun } from "./page-run";
import { REPLY_RETENTION } from "./replies";
import type { ShellboyData } from "./store";

const PAGE_LIMIT = 16;
const TEXT_LIMIT = 64 * 1024;
const SCOPE = Symbol("enrolled human questions");
const unavailable = (kind: "cancelled" | "invalid_response" = "invalid_response"): Outcome<never> => ({ ok: false, error: {
  kind: kind === "cancelled" ? "cancelled" : "invalid_response", message: "Enrolled Inbox unavailable",
} });
const object = (v: unknown): Record<string, unknown> | undefined => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128;
const hex = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

type Identity = { grant: string; instance: string; epoch: string };
type Question = Identity & { thread_id: string; message_id: string; excerpt: string; text_answer: boolean };
type Target = Identity & { thread_id: string; message_id: string; attempt: string };
type Result = "sending" | "checking" | "answered" | "stale" | "refused" | "not_sent" | "unconfirmed" | "verify_on_owner";
type Attempt = { target: Target; result: Result };
type Cursor = Identity & { cursor: string; depth: number };
const sameScope = (a: Identity, b: Identity) => a.grant === b.grant && a.instance === b.instance;
const key = (v: Pick<Target, "instance" | "thread_id" | "message_id">) => JSON.stringify([v.instance, v.thread_id, v.message_id]);

function decode(raw: unknown, continuation?: Cursor) {
  const page = object(raw);
  if (!page || !hex(page.grant) || !id(page.instance) || typeof page.epoch !== "string"
    || !page.epoch.startsWith(`${page.instance}.`) || !/^\d{1,20}$/.test(page.epoch.slice(page.instance.length + 1))
    || !Array.isArray(page.items) || page.items.length > PAGE_LIMIT
    || !(page.next_cursor === null || typeof page.next_cursor === "string" && page.next_cursor.length > 0 && page.next_cursor.length <= 2048)) return;
  const scope = { grant: page.grant, instance: page.instance, epoch: page.epoch };
  if (continuation && !sameScope(scope, continuation)) return;
  const items: Question[] = [];
  const ids = new Set<string>();
  for (const raw of page.items) {
    const row = object(raw);
    if (!row || !id(row.thread_id) || !id(row.message_id) || ids.has(row.message_id)
      || typeof row.excerpt !== "string" || typeof row.text_answer !== "boolean") return;
    ids.add(row.message_id);
    items.push({ ...scope, thread_id: row.thread_id, message_id: row.message_id, excerpt: row.excerpt, text_answer: row.text_answer });
  }
  const depth = (continuation?.depth ?? 0) + 1;
  const cursor = page.next_cursor;
  const capped = cursor !== null && depth * PAGE_LIMIT >= REPLY_RETENTION;
  return { page: { items, next_cursor: cursor && !capped ? JSON.stringify({ ...scope, cursor, depth }) : undefined }, header: { ...scope, capped } };
}

/** B's Inbox uses the existing enrolled store and bounded read lifecycle; no mutation transport is added to it. */
export class EnrolledAnswers {
  private readonly binding = signal<{ data: ShellboyData; pages: PageRun<Question, Identity & { capped: boolean }> }>();
  private readonly access = signal<"read_only" | "sign_in_needed" | undefined>(undefined);
  private readonly focus = signal<Question>();
  private readonly draftText = signal("");
  private readonly status = signal<Result>();
  private readonly ledger = signal<ReadonlyMap<string, Attempt>>(new Map());
  readonly owner = computed(() => this.endpoint());
  readonly state = computed(() => this.binding.value?.pages.state.value);
  readonly permission = computed(() => this.access.value);
  readonly current = computed(() => {
    const question = this.focus.value, page = this.state.value;
    if (!question || page?.error || page?.transportReady === false || page?.loading || page?.refreshing) return;
    return page?.items.find(row => key(row) === key(question) && sameScope(question, row));
  });
  readonly draft = computed(() => this.current.value ? this.draftText.value : "");
  readonly result = computed(() => {
    const question = this.focus.value;
    const attempt = question && this.ledger.value.get(key(question));
    const header = this.state.value?.header;
    if (attempt?.result === "unconfirmed" && header && !sameScope(header, attempt.target)) return "verify_on_owner";
    return attempt?.result ?? this.status.value;
  });
  readonly canCheck = computed(() => {
    const question = this.focus.value;
    const attempt = question && this.ledger.value.get(key(question));
    const header = this.state.value?.header;
    return this.access.value === undefined && attempt?.result === "unconfirmed" && !!header && sameScope(header, attempt.target);
  });
  readonly canSend = computed(() => !!this.current.value?.text_answer && this.draft.value.trim() !== ""
    && new TextEncoder().encode(this.draft.value).length <= TEXT_LIMIT && !this.active.value
    && !this.ledger.value.has(key(this.current.value!)) && this.ledger.value.size < REPLY_RETENTION);
  private readonly active = signal(false);
  private readonly readGeneration = signal(0);

  constructor(private readonly endpoint: () => string | undefined, private readonly store: () => ShellboyData | undefined,
    private readonly enable: () => void, private readonly request: EnrolledRequest, private readonly denyOwner: (endpoint: string) => void,
    private readonly nonce: () => string) {}

  observe(): () => void {
    this.enable();
    const stop = effect(() => {
      this.readGeneration.value;
      const data = this.store();
      const old = this.binding.peek();
      if (!data) {
        if (old) this.retire("sign_in_needed");
        old?.pages.deny(); this.binding.value = undefined; return;
      }
      if (old?.data === data && old.pages.resume()) return;
      old?.pages.close();
      const pages = new PageRun<Question, Identity & { capped: boolean }>(data, row => row.message_id, "Invalid enrolled Inbox continuation", cut => {
        const focus = this.focus.peek();
        if (focus && cut.header && !sameScope(focus, cut.header)) this.retireEditor();
        else if (focus && cut.complete && !cut.items.some(row => key(row) === key(focus)) && !this.ledger.peek().has(key(focus))) this.retireEditor();
      });
      const binding = { data, pages };
      this.binding.value = binding;
      pages.observeOwner(() => ({ close() {} }), (cursor, cancel, lease) => data.reads.read(SCOPE, cursor ?? "initial", lease, async () => {
        const next = cursor === undefined ? undefined : JSON.parse(cursor) as Cursor;
        const controller = new AbortController();
        const off = cancel.add(() => controller.abort());
        try {
          const reply = object(await this.request("questions", { cursor: next?.cursor }, controller.signal));
          if (cancel.cancelled || this.binding.peek() !== binding) return unavailable("cancelled");
          if (reply?.owner !== data.ownerContext.endpoint) return unavailable();
          if (reply.state === "sign_in_needed" || reply.state === "read_only") {
            batch(() => { this.retire(reply.state as "sign_in_needed" | "read_only"); if (reply.state === "sign_in_needed") this.denyOwner(data.ownerContext.endpoint); });
            return unavailable("cancelled");
          }
          const loaded = reply.state === "ready" ? decode(reply.result, next) : undefined;
          if (!loaded) return unavailable();
          this.access.value = undefined;
          return { ok: true, value: loaded };
        } finally { off(); }
      }));
    });
    return () => { stop(); this.binding.peek()?.pages.cool(); };
  }

  refresh(): void {
    if (!this.binding.peek()) this.enable();
    else if (this.access.peek()) this.readGeneration.value++;
    else void this.binding.peek()?.pages.refresh();
  }
  more(): void { void this.binding.peek()?.pages.more(); }
  pick(messageId: string): void {
    const page = this.state.peek();
    const question = page?.items.find(row => row.message_id === messageId);
    if (!question || page?.error || page?.transportReady === false || page?.loading || page?.refreshing || this.active.peek()) return;
    if (this.focus.peek()?.message_id === question.message_id) return;
    batch(() => { this.focus.value = question; this.draftText.value = ""; this.status.value = undefined; });
  }
  edit(text: string): void { if (this.current.peek() && !this.active.peek() && text.length <= TEXT_LIMIT) this.draftText.value = text; }

  async send(): Promise<void> {
    const question = this.current.peek(), text = this.draftText.peek();
    if (!question || !this.canSend.peek() || this.ledger.peek().has(key(question))) return;
    const { grant, instance, epoch, thread_id, message_id } = question;
    const target = { grant, instance, epoch, thread_id, message_id, attempt: this.nonce() };
    await this.run(target, text);
  }
  async check(): Promise<void> {
    const question = this.focus.peek();
    const attempt = question && this.ledger.peek().get(key(question));
    if (!this.canCheck.peek() || !attempt || this.active.peek()) return;
    await this.run(attempt.target);
  }

  private retire(permission: "read_only" | "sign_in_needed"): void {
    this.access.value = permission;
    this.retireEditor();
    this.binding.peek()?.pages.deny();
  }

  private retireEditor(): void {
    const focus = this.focus.peek();
    if (focus && this.ledger.peek().has(key(focus))) this.status.value = "verify_on_owner";
    this.draftText.value = "";
    this.focus.value = undefined;
  }

  private async run(target: Target, text?: string): Promise<void> {
    const binding = this.binding.peek(), endpoint = this.owner.peek();
    if (!binding || !endpoint) return;
    const id = key(target), checking = text === undefined;
    const attempt: Attempt = { target, result: checking ? "checking" : "sending" };
    batch(() => { this.active.value = true; this.update(id, attempt); });
    const reply = object(await this.request(checking ? "check-answer" : "answer", checking ? target : { target, text }).catch(() => undefined));
    const qualified = reply?.owner === endpoint ? reply : undefined;
    const value = qualified?.state === "ready" ? qualified.result : qualified?.state;
    const focus = this.focus.peek(), header = this.state.peek()?.header;
    const stillBound = this.binding.peek() === binding && !!focus && key(focus) === id
      && sameScope(focus, target) && (!header || sameScope(header, target));
    const denied = value === "sign_in_needed" || value === "read_only" || value === "grant_changed";
    const result: Result = !stillBound || denied && checking ? "verify_on_owner"
      : value === "answered" ? value
      : !checking && (value === "stale" || value === "refused" || value === "not_sent") ? value
      : denied ? "not_sent" : "unconfirmed";
    batch(() => {
      this.active.value = false;
      this.update(id, result === "unconfirmed" || result === "verify_on_owner" ? { target, result } : undefined);
      if (!stillBound) return;
      this.status.value = result;
      if (value === "sign_in_needed" || value === "read_only") {
        this.retire(value);
        if (value === "sign_in_needed") this.denyOwner(endpoint);
      } else if (value === "grant_changed" || result === "answered" || result === "stale") {
        this.draftText.value = "";
        // Remove editorial authority immediately; the message may disappear on the readback.
        this.focus.value = undefined;
        void binding.pages.refreshPrefix();
      }
    });
  }

  private update(id: string, value?: Attempt): void {
    const next = new Map(this.ledger.peek());
    if (value) next.set(id, value); else next.delete(id);
    this.ledger.value = next;
  }
}
