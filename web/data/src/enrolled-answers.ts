import { applyNamedUnit, decodeNamedWait, isNamedCursor, isNamedOrder, NamedPageJoin, type NamedRow } from "./named-request-cut";
import { batch, computed, effect, signal, untracked } from "@preact/signals-core";
import type { EnrolledRequest } from "./enrolled-transport";
import type { Outcome } from "./errors";
import { PageRun } from "./page-run";
import { ReadCharge } from "./read-cache";
import { retainedStringBytes } from "./retained-budget";
import { HUMAN_PAGE_LIMIT, HUMAN_RETAINED, InboxOutcomeLedger, type InboxOutcome } from "./human-inbox";
import type { ShellboyData } from "./store";
import type { PageRunStore } from "./page-run";

/** The operations the enrolled Inbox uses from the selected owner's store; never the full store (Studio 558 step 12). */
export type EnrolledStore = PageRunStore & Pick<ShellboyData, "ownerContext" | "observeNamedRequests" | "reenterEnrolledReads" | "watchEnrolledQuestions">;

const TEXT_LIMIT = 64 * 1024;
const unavailable = (kind: "cancelled" | "invalid_response" = "invalid_response"): Outcome<never> => ({ ok: false, error: {
  kind: kind === "cancelled" ? "cancelled" : "invalid_response", message: "Enrolled Inbox unavailable",
} });
const object = (v: unknown): Record<string, unknown> | undefined => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128;
const hex = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

type Identity = { grant: string; instance: string; epoch: string };
type QuestionId = { thread_id: string; message_id: string };
type Question = QuestionId & Partial<NamedRow> & { epoch: string; excerpt: string; text_answer: boolean };
type Target = Identity & QuestionId & { attempt: string };
type Result = "sending" | "checking" | "answered" | "stale" | "refused" | "not_sent" | "unconfirmed";
type PendingResult = "sending" | "checking" | "unconfirmed";
type SettledResult = Exclude<Result, PendingResult>;
type Attempt = InboxOutcome & { target: Target; question: string; charge: ReadCharge; result: PendingResult };
type Scope = Pick<Identity, "grant" | "instance"> & { owner: string; data: EnrolledStore };
type Cursor = Pick<Identity, "grant" | "instance"> & { cursor: string; depth: number };
const sameScope = (a: Cursor | Scope | Identity, b: Cursor | Scope | Identity) => a.grant === b.grant && a.instance === b.instance;
const key = (v: QuestionId) => JSON.stringify([v.thread_id, v.message_id]);

function question(raw: unknown, epoch: string): Question | undefined {
  const row = object(raw);
  if (!row || !id(row.thread_id) || !id(row.message_id) || typeof row.excerpt !== "string" || typeof row.text_answer !== "boolean") return;
  const { thread_id, message_id, excerpt, text_answer } = row;
  return { epoch, thread_id, message_id, excerpt, text_answer, ...(isNamedOrder(row.order_key) && { order_key: row.order_key }) };
}

type QuestionHeader = Identity & { fence?: string };

function decode(raw: unknown, continuation?: Cursor) {
  const page = object(raw);
  if (!page || !hex(page.grant) || !id(page.instance) || typeof page.epoch !== "string"
    || !page.epoch.startsWith(`${page.instance}.`) || !/^\d{1,20}$/.test(page.epoch.slice(page.instance.length + 1))
    || !Array.isArray(page.items) || page.items.length > HUMAN_PAGE_LIMIT
    || !(page.next_cursor === null || typeof page.next_cursor === "string" && page.next_cursor.length > 0 && page.next_cursor.length <= 2048)) return;
  const scope = { grant: page.grant, instance: page.instance, epoch: page.epoch };
  if (continuation && !sameScope(scope, continuation)) return;
  const items: Question[] = [];
  const ids = new Set<string>();
  for (const raw of page.items) {
    const row = question(raw, scope.epoch);
    if (!row || ids.has(row.message_id) || (page.change_cursor !== undefined && !row.order_key)) return;
    ids.add(row.message_id);
    items.push(row);
  }
  const cursor = page.next_cursor, depth = (continuation?.depth ?? 0) + 1;
  const capped = cursor !== null && depth * HUMAN_PAGE_LIMIT >= HUMAN_RETAINED;
  return { page: { items, next_cursor: cursor && !capped ? JSON.stringify({ grant: scope.grant, instance: scope.instance, cursor, depth }) : undefined },
    header: { ...scope, fence: isNamedCursor(page.change_cursor) ? page.change_cursor : undefined }, coverage: cursor === null ? "complete" as const : "partial" as const };
}

/** The remote adapter binds the Inbox ledger to one accepted owner/grant/instance. */
export class EnrolledAnswers {
  private readonly binding = signal<{ data: EnrolledStore; pages: PageRun<Question, QuestionHeader> }>();
  private readonly access = signal<"read_only" | "sign_in_needed" | undefined>();
  private readonly scope = signal<Scope>();
  private readonly focus = signal<string>();
  private readonly draftText = signal("");
  private readonly attempts = new InboxOutcomeLedger<Attempt>(entry => entry.charge.close());
  private readonly settled = signal<{ id: string; question: string; result: SettledResult }>();
  private observing = false;
  private readonly readGeneration = signal(0);
  readonly owner = computed(() => this.endpoint());
  readonly state = computed(() => this.binding.value?.pages.state.value);
  readonly permission = computed(() => this.access.value);
  readonly count = computed(() => {
    const cut = this.state.value, scope = this.liveScope();
    // A cooled cut can still be displayed, but only under its accepted identity.
    return scope && cut?.loaded && cut.header && sameScope(scope, cut.header)
      ? { value: cut.items.length, exact: cut.coverage === "complete" } : undefined;
  });
  private readonly budgetRefused = signal(false);
  readonly referenceUnavailable = computed(() => this.budgetRefused.value);
  readonly retiredOwner = this.attempts.retiredOwner;
  private readonly held = computed(() => this.liveScope() ? this.attempts.held() : []);
  readonly outcomes = computed(() => {
    const rows: { id: string; question: string; result: Result }[] = this.held.value.map(([id, attempt]) => ({ id, question: attempt.question, result: attempt.result }));
    const settled = this.settled.value;
    if (settled && this.liveScope()) rows.push(settled);
    return rows;
  });
  readonly busy = computed(() => this.held.value.some(([, attempt]) => attempt.result !== "unconfirmed"));
  readonly current = computed(() => this.visibleQuestion(this.focus.value));
  readonly draft = computed(() => this.current.value ? this.draftText.value : "");
  readonly capacityReached = computed(() => this.attempts.full);
  readonly focusedHeld = computed(() => !!this.attempts.get(this.focus.value ?? "")?.uncertain);
  readonly canSend = computed(() => {
    const question = this.current.value;
    const page = this.state.value;
    // The accepted cut supports picking and drafting, but not sending during a read or from a stale cut.
    return !!question?.text_answer && !!page && !page.loading && !page.refreshing && !page.stale && this.draft.value.trim() !== "" && new TextEncoder().encode(this.draft.value).length <= TEXT_LIMIT
      && !this.busy.value && !this.attempts.get(key(question)) && !this.attempts.full;
  });

  constructor(private readonly endpoint: () => string | undefined, private readonly store: () => EnrolledStore | undefined,
    private readonly enable: () => void, private readonly request: EnrolledRequest, private readonly denyOwner: (endpoint: string) => void,
    private readonly nonce: () => string) {}

  observe(): () => void {
    this.observing = true;
    this.enable();
    this.store()?.reenterEnrolledReads();
    const stop = effect(() => {
      this.readGeneration.value;
      const data = this.store();
      // Only the store and the read generation bind the page: what building it reads (the transport, the
      // watch) is not a reason to build it again, which would drop the shown rows (Studio issue 608).
      untracked(() => {
        const old = this.binding.peek();
        if (!data) {
          if (old) this.retire("sign_in_needed");
          this.binding.value = undefined;
          return;
        }
        if (old?.data === data && old.pages.resume()) return;
        if (old && old.data !== data) this.retireScope();
        old?.pages.close();
        let startJoin: ((header: QuestionHeader) => void) | undefined;
        const pages = new PageRun<Question, QuestionHeader>(data, row => row.message_id, "Invalid enrolled Inbox continuation", (cut, firstPage) => {
          const header = cut.header;
          if (!header) return;
          if (firstPage) startJoin?.(header);
          const owner = data.ownerContext.endpoint, scope = this.scope.peek();
          batch(() => {
            if (!scope || scope.data !== data || !sameScope(scope, header)) {
              this.retireScope();
              this.scope.value = { owner, data, grant: header.grant, instance: header.instance };
            }
            const visible = (id: string) => cut.items.some(row => key(row) === id);
            const focus = this.focus.peek();
            if (focus && cut.coverage === "complete" && !visible(focus)) this.clearEditor();
          });
        }, undefined, {});
        const binding = { data, pages };
        this.binding.value = binding;
        pages.observeOwner(notify => {
          type Exact = Question & NamedRow;
          let identity: QuestionHeader | undefined;
          let watch: ReturnType<ShellboyData["observeNamedRequests"]> | undefined;
          const legacy = data.watchEnrolledQuestions(() => { if (!this.access.peek() && !identity?.fence) notify(); });
          const join = new NamedPageJoin<Exact>(fence => {
            if (identity) watch?.replace({ grant: identity.grant, fence });
          }, units => {
            const applied = pages.applyExact(items => {
              let rows = items as readonly Exact[];
              for (const unit of units) rows = applyNamedUnit(rows, unit.facts);
              return rows;
            });
            const focus = this.focus.peek();
            if (applied && focus && !pages.state.peek().items.some(row => key(row) === focus)) this.clearEditor();
          }, () => pages.reread(), unit => pages.holdCrossing(unit));
          startJoin = header => {
            if (!header.fence) return;
            identity = header;
            watch ??= data.observeNamedRequests({ grant: header.grant }, (raw, demand, reset) => {
              const scope = identity;
              if (!scope || demand?.grant !== scope.grant && !reset) return;
              const result = object(raw);
              if (result && (!sameScope(scope, result as Identity) || result.epoch !== scope.epoch)) { join.receive(undefined, undefined); return; }
              join.receive(reset ? { reset: true } : decodeNamedWait(raw, true, value => {
                const row = question(value, scope.epoch);
                return row?.order_key ? { ...row, order_key: row.order_key } : undefined;
              }), demand?.fence);
            });
            join.baseline(header.fence);
          };
          return { close: () => { startJoin = undefined; watch?.close(); join.close(); legacy.close(); } };
        }, async (cursor, cancel) => {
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
        });
      });
    });
    return () => {
      this.observing = false;
      stop();
      this.settled.value = undefined;
      this.binding.peek()?.pages.cool();
    };
  }

  refresh(): void {
    if (!this.binding.peek()) this.enable();
    else if (this.binding.peek()?.data.reenterEnrolledReads()) return;
    else if (this.access.peek()) this.readGeneration.value++;
    else void this.binding.peek()?.pages.refresh();
  }
  more(): void { void this.binding.peek()?.pages.more(); }
  pick(messageId: string): void {
    const question = this.visibleQuestion(undefined, messageId);
    if (!question || this.busy.peek() || this.focus.peek() === key(question)) return;
    batch(() => { this.focus.value = key(question); this.draftText.value = ""; this.budgetRefused.value = false; });
  }
  edit(text: string): void { if (this.current.peek() && !this.busy.peek() && text.length <= TEXT_LIMIT) this.draftText.value = text; }

  async send(): Promise<void> {
    const question = this.current.peek(), scope = this.liveScope();
    if (!question || !scope || !this.canSend.peek()) return;
    const { grant, instance } = scope;
    const { epoch, thread_id, message_id } = question;
    const id = key(question), text = this.draftText.peek();
    const attempt = batch(() => this.attempts.admit(id, () => {
      this.settled.value = undefined;
      // Receipt recovery outlives the pending page. Charge only its question reference.
      const charge = ReadCharge.acquire(scope.data.retainedBudget, retainedStringBytes(question.excerpt));
      this.budgetRefused.value = !charge;
      return charge && { target: { grant, instance, epoch, thread_id, message_id, attempt: this.nonce() },
        question: question.excerpt, charge, uncertain: true, result: "sending" };
    }));
    if (attempt) await this.run(scope, id, attempt, text);
  }
  async check(id: string): Promise<void> {
    const scope = this.liveScope(), attempt = this.attempts.get(id);
    if (!scope || attempt?.result !== "unconfirmed" || this.busy.peek()) return;
    batch(() => {
      this.settled.value = undefined;
      attempt.result = "checking";
      this.attempts.changed();
    });
    await this.run(scope, id, attempt);
  }
  dismissRetired(): void { this.attempts.dismissRetired(); }

  private liveScope(): Scope | undefined {
    const scope = this.scope.value;
    return scope && !this.access.value && scope.owner === this.owner.value && this.store() === scope.data ? scope : undefined;
  }

  private visibleQuestion(id?: string, messageId?: string): Question | undefined {
    const page = this.state.value, scope = this.liveScope();
    if (!scope || !page?.header || !sameScope(scope, page.header) || page.unavailable) return;
    return page.items.find(row => id === undefined ? row.message_id === messageId : key(row) === id);
  }

  private retire(permission: "read_only" | "sign_in_needed"): void {
    this.access.value = permission;
    this.retireScope();
    this.binding.peek()?.pages.deny();
  }

  private clearEditor(): void {
    this.draftText.value = "";
    this.focus.value = undefined;
  }

  private retireScope(): void {
    const retired = this.scope.peek();
    this.scope.value = undefined;
    this.settled.value = undefined;
    this.clearEditor();
    this.budgetRefused.value = false;
    this.attempts.retire(retired?.owner);
  }

  private async run(scope: Scope, id: string, attempt: Attempt, text?: string): Promise<void> {
    const { target } = attempt, checking = text === undefined;
    const reply = object(await this.request(checking ? "check-answer" : "answer", checking ? target : { target, text }).catch(() => undefined));
    if (this.scope.peek() !== scope || this.attempts.get(id) !== attempt) return;
    if (this.store() !== scope.data) { this.retireScope(); return; }
    const qualified = reply?.owner === scope.owner ? reply : undefined;
    const value = qualified?.state === "ready" ? qualified.result : qualified?.state;
    const denied = value === "sign_in_needed" || value === "read_only" || value === "grant_changed";
    batch(() => {
      const result: SettledResult | "unconfirmed" = value === "answered" ? value
        : !checking && (value === "stale" || value === "refused" || value === "not_sent") ? value
        : !checking && denied ? "not_sent" : "unconfirmed";
      if (result === "unconfirmed") {
        attempt.result = result;
        this.attempts.changed();
      } else {
        // Hand the reference to the open Inbox status, not to a settled ledger entry.
        if (this.observing && !denied) this.settled.value = { id, question: attempt.question, result };
        this.attempts.remove(id);
      }
      if (value === "sign_in_needed" || value === "read_only") {
        this.retire(value);
        if (value === "sign_in_needed") this.denyOwner(scope.owner);
      } else if (value === "grant_changed") {
        this.retireScope();
        this.binding.peek()?.pages.reread();
      } else if (result === "answered" || result === "stale") {
        if (this.focus.peek() === id) this.clearEditor();
        if (!this.binding.peek()?.pages.state.peek().header?.fence) void this.binding.peek()?.pages.refreshPrefix();
      }
    });
  }
}
