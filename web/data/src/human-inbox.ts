import { applyNamedUnit, decodeNamedWait, namedFenceOf, NamedPageJoin, type NamedRow, type NamedUnit } from "./named-request-cut";
import type { AnswerSchema, ReplyInput } from "./typed-answer";
// Human inbox: the shared PageRun over `message.list {to: human}`. Show more appends a
// page; a list hint re-reads the loaded pages (#105). Owned by AppModel; close cancels
// reads/subscriptions. No polling.
import { batch, computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import type { ThreadContext } from "./owner-context";
import { Cancel, decodeNamedHumanRow, messageCancelFailure, REPLY_PAGE_SIZE } from "./operations";
import { PageRun } from "./page-run";
import { REPLY_RETENTION } from "./replies";
import type { OwnerState, PendingReply } from "./protocol";
import type { ShellboyData } from "./store";
import type { Outcome, OpError } from "./errors";

export const HUMAN_PAGE_LIMIT = REPLY_PAGE_SIZE;
/** Questions retained across Show more; also the bound of the reply-outcome ledger. */
export const HUMAN_RETAINED = REPLY_RETENTION;
export type InboxOutcome = { uncertain?: true | undefined; settled?: boolean; outcomeShown?: boolean };

/** The Inbox outcome owner: accepted absence reclaims only resolved, published outcomes. */
export class InboxOutcomeLedger<Entry extends InboxOutcome> {
  private readonly revision = signal(0);
  private readonly entries = new Map<string, Entry>();

  private readonly retired = signal<string>();
  readonly retiredOwner: ReadonlySignal<string | undefined> = this.retired;

  constructor(private readonly release?: (entry: Entry) => void) {}

  get full(): boolean { this.revision.value; return this.entries.size >= HUMAN_RETAINED; }
  get(id: string): Entry | undefined { this.revision.value; return this.entries.get(id); }
  held(): readonly [string, Entry][] {
    this.revision.value;
    return this.outcomes().filter(([, entry]) => entry.uncertain);
  }
  outcomes(): readonly [string, Entry][] {
    this.revision.value;
    return [...this.entries];
  }
  admit(id: string, create: () => Entry | undefined): Entry | undefined {
    if (this.entries.has(id) || this.entries.size >= HUMAN_RETAINED) return;
    const entry = create();
    if (!entry) return;
    this.entries.set(id, entry);
    this.changed();
    return entry;
  }
  changed(): void { this.revision.value = this.revision.peek() + 1; }
  remove(id: string): void { if (this.drop(id)) this.changed(); }
  private drop(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.entries.delete(id);
    this.release?.(entry);
    return true;
  }
  reclaim(contains: (id: string) => boolean): void {
    let removed = false;
    for (const [id, entry] of this.entries) {
      if (entry.settled && entry.outcomeShown && !entry.uncertain && !contains(id)) removed = this.drop(id) || removed;
    }
    if (removed) this.changed();
  }
  /** Retired authority never survives as a recoverable action or a capacity charge. */
  retire(owner?: string): void {
    if (owner && [...this.entries.values()].some(entry => entry.uncertain)) this.retired.value = owner;
    for (const id of this.entries.keys()) this.drop(id);
    this.changed();
  }
  dismissRetired(): void { this.retired.value = undefined; }
}

export interface PendingItem {
  id: string;
  threadId: string;
  question: string;
  askedAt: string | undefined;
  answerSchema?: AnswerSchema | undefined;
}
export interface HeldInboxAction {
  id: string;
  question: string;
  action: "answer" | "decline" | "withdraw";
  text: string | undefined;
  discardable: boolean;
  choice: "check" | "restart" | undefined;
}

export interface PendingAdapter {
  readonly items: ReadonlySignal<PendingItem[]>;
  readonly error?: ReadonlySignal<OpError | undefined>;
  readonly loading?: ReadonlySignal<boolean>;
  readonly loadingMore?: ReadonlySignal<boolean>;
  readonly loaded?: ReadonlySignal<boolean>;
  readonly stale?: ReadonlySignal<boolean>;
  /**
   * The shown questions may be answered or withdrawn: the current owner confirmed them and the owner is
   * reachable (Studio issue 590). The controls and the adapter's own admission read this one fact.
   */
  readonly canAct: ReadonlySignal<boolean>;
  readonly hasMore?: ReadonlySignal<boolean>;
  /** True only when the last read reached the end of Core's list within the retention bound. */
  readonly complete?: ReadonlySignal<boolean>;
  /** The retention bound stopped Show more. */
  more?(): Promise<void>;
  /** Read the shown pages again after a failed read; nothing else (Studio issue 590). */
  retry?(): void;
  /** The local App holds demand while its Inbox navigation is mounted, including Inbox and Decisions. */
  observe?(): () => void;
  readonly exact?: ReadonlySignal<ExactQuestion | undefined>;
  handoff?(id: string, source?: { context: ThreadContext; row: PendingReply }): void;
  keepHandoff?(id: string | undefined): void;
  answer(id: string, input: ReplyInput): Promise<Outcome<unknown>>;
  cancel?(id: string): Promise<Outcome<unknown>>;
  held?(): readonly HeldInboxAction[];
  recover?(id: string): Promise<Outcome<unknown>>;
  discard?(id: string): void;
  close?(): void;
}

type ExactQuestion = { id: string; status: "loading" | "failed" | "unavailable" } | { id: string; item: PendingItem };

function humanQuestion(row: PendingReply): PendingItem | undefined {
  if (!row.asked_by || row.recipient.kind !== "name" || row.recipient.name !== "human") return undefined;
  return { id: row.message_id, threadId: row.asked_by, question: row.excerpt, askedAt: row.created_at, answerSchema: row.answer_schema };
}

type Connected = Extract<OwnerState, { state: "connected" }>;

type HumanRow = PendingReply & Partial<NamedRow>;
type ExactRow = PendingReply & NamedRow;

export class HumanInbox implements PendingAdapter {
  private readonly pages: PageRun<HumanRow, string>;
  /** The local App holds named demand while Inbox navigation is mounted. */
  private observed = false;
  /** One join per pager session; it outlives demand gaps so its latest unit can prove a rejoin. */
  private join?: NamedPageJoin<ExactRow>;
  private namedWatch?: ReturnType<ShellboyData["observeNamedRequests"]>;
  readonly items: ReadonlySignal<PendingItem[]>;
  readonly error: ReadonlySignal<OpError | undefined>;
  readonly hasMore: ReadonlySignal<boolean>;
  readonly loading: ReadonlySignal<boolean>;
  readonly loadingMore: ReadonlySignal<boolean>;
  readonly loaded: ReadonlySignal<boolean>;
  readonly stale: ReadonlySignal<boolean>;
  readonly canAct: ReadonlySignal<boolean>;
  readonly complete: ReadonlySignal<boolean>;
  /** The owner the retained pages belong to; any new owner value is a new scope. */
  private scope: Connected | undefined;
  private scopeEpoch = 0;
  private handoffSource?: { item: PendingItem };
  private handoffRead?: Cancel;
  private readonly exactSig = signal<ExactQuestion | undefined>(undefined);
  readonly exact: ReadonlySignal<ExactQuestion | undefined> = this.exactSig;
  private hint: (() => void) | undefined;
  private closed = false;
  private stop: () => void;
  private stopSession: () => void;
  private stopRows: () => void;
  private stopTitles: () => void;
  // At most the retained questions' duties. Keep only unconfirmed outcomes
  // across rereads; never replace their receipt with a fresh mutation identity.
  private readonly attempts = new InboxOutcomeLedger<InboxOutcome & { question: string; action: HeldInboxAction["action"]; input: ReplyInput | undefined; owner: string; operationId?: string | undefined; result?: Promise<Outcome<unknown>> | undefined }>();
  constructor(private readonly data: ShellboyData) {
    this.pages = new PageRun(data, row => row.message_id, "Invalid human inbox continuation", (cut, firstPage) => {
      if (firstPage && cut.header) {
        if (this.namedWatch) this.join?.baseline(cut.header);
        else this.join?.close();
      }
      const handoff = this.handoffSource;
      if (handoff && cut.complete && !cut.items.some(row => row.message_id === handoff.item.id)) this.clearHandoff();
    }, undefined, { extra: () => this.join?.retainedUnit, evicted: () => this.join?.close() });
    const state = this.pages.state;
    let source: readonly PendingReply[] | undefined; let mapped: PendingItem[] = [];
    // Same rows, same array: a loading flag or a failed reread does not re-render the list.
    this.items = computed(() => {
      const rows = state.value.items;
      if (rows !== source) { source = rows; mapped = rows.flatMap(duty => humanQuestion(duty) ?? []); }
      return mapped;
    });
    this.error = computed(() => state.value.error);
    this.hasMore = computed(() => state.value.cursor !== undefined);
    this.loading = computed(() => state.value.loading);
    this.loadingMore = computed(() => state.value.loadingMore === true);
    this.loaded = computed(() => state.value.loaded === true);
    this.stale = computed(() => { const s = state.value; return s.error !== undefined || !s.loaded || s.stale === true; });
    // Rows kept over an owner change are not confirmed (`stale`) until the new owner's first page.
    this.canAct = computed(() => { const s = state.value; return s.loaded === true && s.stale !== true && s.transportReady === true; });
    this.complete = computed(() => state.value.complete === true);
    // Observe disconnects even if reactive subscribers coalesce an unknown -> same-owner ABA.
    // A new owner value is a new scope (Studio issue 590): actions are revoked at once, and the shown rows
    // stay, unconfirmed, until the new owner's first page replaces them. The run is bound again, and that
    // binding alone reads, because the new owner's capabilities choose the page and its join. Another data
    // directory arrives as `owner-moved`, which empties the run first.
    this.stopSession = data.link.subscribe(event => {
      if (event.kind === "closed") { this.scope = undefined; this.revokeScope(); }
      if (event.kind !== "frame" || (event.frame.t !== "owner" && event.frame.t !== "hello")) return;
      const scope = this.currentScope();
      if (scope !== this.scope || (event.frame.t === "owner" && event.frame.event === "restarted")) {
        this.scope = scope;
        this.revokeScope();
        if (scope) this.rebind();
      }
    });
    this.scope = this.currentScope();
    this.request();
    let listHint = data.listHint.peek();
    this.stop = effect(() => {
      const next = data.listHint.value;
      if (next === listHint) return;
      listHint = next;
      untracked(() => { if (this.listRereads()) this.request(); });
    });
    this.stopTitles = data.trackThreadRows(function* () {
      for (const item of state.value.items) if (item.asked_by) yield item.asked_by;
    });
    this.stopRows = effect(() => {
      const s = state.value;
      const items = this.items.value;
      untracked(() => {
        this.resolveHandoff(items);
        if (!s.loaded || s.loading || s.error) return;
        const ids = new Set(items.map(i => i.id));
        if (this.handoffSource) ids.add(this.handoffSource.item.id);
        this.attempts.reclaim(id => ids.has(id));
      });
    });
  }

  private currentScope(): Connected | undefined {
    const owner = this.data.owner.peek();
    return !this.closed && this.data.connection.peek() === "open" && owner.state === "connected" && owner.info.instance_id ? owner : undefined;
  }
  /** Actions of the old scope end now; they return with the new owner's first accepted page. */
  private revokeScope(): void {
    ++this.scopeEpoch;
    this.clearHandoff();
  }
  handoff(id: string, source?: { context: ThreadContext; row: PendingReply }): void {
    this.clearHandoff();
    if (!this.scope || this.scope !== this.currentScope()) return;
    const items = this.items.peek();
    const item = items.find(item => item.id === id) ?? (
      source?.context.owner === this.data.ownerContext && source.context.threadId === source.row.asked_by && source.row.message_id === id
        ? humanQuestion(source.row) : undefined);
    if (!item) return;
    this.handoffSource = { item };
    this.resolveHandoff(items);
  }

  keepHandoff(id: string | undefined): void {
    if (this.handoffSource?.item.id !== id) this.clearHandoff();
  }

  private clearHandoff(): void {
    this.handoffSource = undefined;
    const read = this.handoffRead;
    this.handoffRead = undefined;
    this.exactSig.value = undefined;
    read?.cancel();
  }

  private resolveHandoff(items: readonly PendingItem[]): void {
    const item = this.handoffSource?.item;
    const scope = this.scope;
    if (!item || !scope || scope !== this.currentScope()) return;
    if (items.some(row => row.id === item.id)) {
      this.handoffRead?.cancel();
      this.handoffRead = undefined;
      this.exactSig.value = undefined;
      return;
    }
    if (this.exactSig.peek()) return;
    const cancel = new Cancel();
    this.handoffRead = cancel;
    this.exactSig.value = { id: item.id, status: "loading" };
    void this.data.operations.messageReceipt(this.data.threadContext(item.threadId), item.id, { cancel }).then(out => {
      if (this.handoffRead !== cancel || this.scope !== scope || scope !== this.currentScope()) return;
      this.handoffRead = undefined;
      this.exactSig.value = out.ok && out.value.named_recipient === "human" && out.value.receivedAsk?.reply_state === "pending"
        ? { id: item.id, item } : { id: item.id, status: !out.ok && !(out.error.kind === "owner" && out.error.code === "target_unavailable") ? "failed" : "unavailable" };
    });
  }

  private acceptedItem(id: string): PendingItem | undefined {
    const exact = this.exactSig.peek();
    return this.items.peek().find(row => row.id === id) ?? (exact?.id === id && "item" in exact ? exact.item : undefined);
  }

  /** A list hint rereads unless the named watch keeps the page current; an unconfirmed page always rereads. */
  private listRereads(): boolean { return !this.namedWatch || this.pages.state.peek().stale === true; }

  private capable(): boolean { return this.data.capabilities.peek().includes("events.named_request_fence"); }

  observe(): () => void {
    this.observed = true;
    if (!this.hint) this.request();
    else this.pages.resume("hint", true);
    this.attachNamed();
    return () => {
      if (!this.observed) return;
      this.observed = false;
      this.detachNamed();
    };
  }

  /** Join the accepted first page; a later first-page acceptance rejoins through onAccepted. */
  private attachNamed(): void {
    const join = this.join;
    if (!join || this.namedWatch || !this.observed) return;
    this.namedWatch = this.data.observeNamedRequests({}, raw => {
      join.receive(decodeNamedWait(raw, false, decodeNamedHumanRow), namedFenceOf((raw as { request?: unknown } | undefined)?.request));
    });
    const cut = this.pages.state.peek();
    // Only a confirmed page's header is a fence; a kept cut's header belongs to the owner before.
    if (cut.loaded && cut.header && !cut.stale) join.baseline(cut.header);
    else if (!cut.loading && !cut.refreshing) this.hint?.();
  }

  private detachNamed(): void {
    const watch = this.namedWatch;
    if (!watch || !this.join) return;
    this.namedWatch = undefined;
    watch.close();
    const unproven = !this.join.ready;
    this.join.suspend();
    if (!this.pages.state.peek().loaded) this.join.close();
    this.pages.cool(unproven);
  }

  /** A terminal fact retires the matching handoff here, inside or outside the accepted prefix. */
  private applyUnits(units: readonly NamedUnit<ExactRow>[]): void {
    batch(() => {
      const handoff = this.handoffSource?.item.id;
      if (handoff && units.some(unit => unit.facts.some(fact => fact.message_id === handoff && fact.disposition !== "pending"))) {
        this.handoffRead?.cancel();
        this.handoffRead = undefined;
        this.exactSig.value = { id: handoff, status: "unavailable" };
      }
      this.pages.applyExact(items => {
        let rows = items as readonly ExactRow[];
        for (const unit of units) rows = applyNamedUnit(rows, unit.facts);
        return rows;
      });
    });
  }

  private request(): void {
    if (this.closed || !this.scope || this.scope !== this.currentScope()) return;
    const exact = this.capable();
    if (exact && !this.observed) return;
    if (this.hint) { if (this.listRereads()) this.hint(); return; }
    this.bind(exact);
  }
  /** Bind the run for the current owner; a run bound before keeps its rows, stale, until this one reads. */
  private rebind(): void {
    const exact = this.capable();
    if (this.closed || !this.scope || this.scope !== this.currentScope()) return;
    if (exact && !this.observed) { this.pages.close(); return; }
    this.bind(exact);
  }
  private bind(exact: boolean): void {
    this.pages.observe(notify => {
      this.hint = notify;
      this.join = exact ? new NamedPageJoin<ExactRow>(fence => this.namedWatch?.replace({ fence }), units => this.applyUnits(units), () => this.pages.reread(), unit => this.pages.holdCrossing(unit)) : undefined;
      this.attachNamed();
      return { close: () => { this.namedWatch?.close(); this.namedWatch = undefined; this.join?.close(); this.join = undefined; this.hint = undefined; } };
    }, async (cursor, cancel) => {
      const page = exact ? await this.data.operations.namedHumanPage(cursor, { cancel })
        : await this.data.operations.namedReplyList("human", cursor, { cancel });
      if (!page.ok) return page;
      if (page.value.items.some(duty => !duty.asked_by)) return { ok: false, error: { kind: "invalid_response", message: "named reply lacks its asking Thread" } };
      const header = "changeCursor" in page.value && typeof page.value.changeCursor === "string" ? page.value.changeCursor : undefined;
      return { ok: true, value: { page: page.value, header } };
    }, { keep: true, rebinds: true });
  }
  more(): Promise<void> {
    return this.closed ? Promise.resolve() : this.pages.more();
  }
  retry(): void { if (!this.closed) this.hint?.(); }
  answer(id: string, input: ReplyInput): Promise<Outcome<unknown>> { return this.mutate(id, input); }
  cancel(id: string): Promise<Outcome<unknown>> { return this.mutate(id, undefined); }

  held(): readonly HeldInboxAction[] {
    this.data.owner.value; this.data.connection.value;
    this.items.value; this.exactSig.value;
    const owner = this.currentScope()?.info.instance_id;
    return this.attempts.held().map(([id, attempt]) => ({
      id, question: attempt.question, action: attempt.action,
      text: typeof attempt.input === "string" ? attempt.input : undefined, discardable: attempt.settled === true,
      choice: attempt.operationId ? "check" : owner === attempt.owner && !!this.acceptedItem(id) ? "restart" : undefined,
    }));
  }
  recovery(id: string) { return this.held().find(item => item.id === id)?.choice; }
  recover(id: string): Promise<Outcome<unknown>> {
    const attempt = this.attempts.get(id);
    return this.mutate(id, attempt?.input, true);
  }
  discard(id: string): void {
    const attempt = this.attempts.get(id);
    if (!attempt?.uncertain || !attempt.settled) return;
    this.attempts.remove(id);
  }

  private async mutate(id: string, input: ReplyInput | undefined, explicit = false): Promise<Outcome<unknown>> {
    const fail = (message: string): Outcome<unknown> => ({ ok: false, error: { kind: "bridge", code: "not_available", message } });
    const scope = this.scope; const epoch = this.scopeEpoch;
    const handoff = this.handoffSource;
    const authorized = () => !this.closed && !!scope && scope === this.scope && epoch === this.scopeEpoch && this.canAct.peek()
      && scope === this.currentScope() && !!this.acceptedItem(id);
    if (this.closed) return fail("human inbox is closed");
    let attempt = this.attempts.get(id);
    const check = explicit && attempt?.uncertain && attempt.operationId;
    const owner = scope?.info.instance_id;
    if (!check && (!authorized() || !owner)) return fail("question is no longer in the displayed human inbox");
    if (!check && attempt && attempt.owner !== owner) return fail("check the original reply from Core before retrying");
    if (attempt?.result) {
      // Legacy text/cancel callers can share the already admitted result; typed values never identify an attempt.
      return !explicit && !attempt.operationId && typeof input !== "object" && attempt.input === input && (input !== undefined || attempt.action === "withdraw") ? attempt.result : fail("resolve the previous question action before changing it");
    }
    if (explicit && !attempt?.uncertain) return fail("no uncertain action to recover");
    if (attempt?.uncertain && !check && !explicit) return fail("choose a new attempt or discard the previous action");
    if (!attempt) {
      if (this.attempts.full) return fail("reply outcome capacity reached; inspect previous outcomes");
      if (!authorized()) return fail("human inbox scope changed");
      const item = this.acceptedItem(id);
      if (!item || !owner) return fail("question is no longer in the displayed human inbox");
      attempt = this.attempts.admit(id, () => ({ question: item.question, action: input === undefined ? "withdraw" : typeof input === "object" && input.action === "decline" ? "decline" : "answer", input: typeof input === "object" ? structuredClone(input) : input, owner }));
      if (!attempt) return fail("question action could not be admitted");
    }
    const entry = attempt;
    if (!check && !authorized()) return fail("human inbox scope changed");
    entry.settled = false;
    const withdrawal = entry.action === "withdraw";
    const operation = check
      ? withdrawal ? this.data.operations.cancelReceipt(check, id) : this.data.operations.replyReceipt(check, id)
      : withdrawal ? this.data.operations.messageCancel(id) : this.data.operations.messageReply(id, entry.input!);
    entry.result = operation.then(out => {
      if (this.attempts.get(id) !== entry) return out;
      entry.settled = true;
      if (!check) {
        entry.uncertain = !out.ok && (out.error.kind === "unconfirmed" || out.error.kind === "invalid_response") ? true : undefined;
        entry.operationId = entry.uncertain ? out.operationId : undefined;
        if (typeof entry.input === "object" && (entry.operationId || !entry.uncertain)) entry.input = undefined;
      } else if (out.ok) entry.uncertain = undefined;
      this.attempts.changed();
      if (!out.ok) {
        entry.result = undefined;
        if (!entry.uncertain) this.attempts.remove(id);
      }
      entry.outcomeShown = true;
      if (check && out.ok && !this.items.peek().some(item => item.id === id)) this.attempts.remove(id);
      if (out.ok && withdrawal) {
        const failure = messageCancelFailure(out.value, id, "reply");
        if (failure !== undefined) {
          entry.result = undefined;
          // A definitive refusal must not replay the same mutation receipt on retry.
          this.attempts.remove(id);
          return fail(failure);
        }
      }
      if (out.ok && handoff?.item.id === id && this.handoffSource === handoff && this.scope === scope && this.scopeEpoch === epoch) {
        this.clearHandoff();
      }
      return out;
    });
    this.attempts.changed();
    return entry.result;
  }
  close(): void { this.closed = true; ++this.scopeEpoch; this.scope = undefined; this.stop(); this.stopSession(); this.stopRows(); this.stopTitles(); this.clearHandoff(); this.pages.close(); this.attempts.retire(); }
}
