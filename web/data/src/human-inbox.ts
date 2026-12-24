import { applyNamedUnit, decodeNamedWait, namedFenceOf, NamedPageJoin, type NamedRow, type NamedUnit } from "./named-request-cut";
import type { AnswerSchema, ReplyInput } from "./typed-answer";
// Human inbox: the shared PageRun over `message.list {to: human}`. Show more appends a
// page; a list hint re-reads the loaded pages (#105). Owned by AppModel; close cancels
// reads/subscriptions. No polling.
import { batch, computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import type { ThreadContext } from "./owner-context";
import { Cancel, decodeNamedHumanRow, messageCancelFailure, REPLY_PAGE_SIZE } from "./operations";
import { PageRun, pageContinuationBlock } from "./page-run";
import { REPLY_RETENTION } from "./replies";
import type { OwnerState, PendingReply } from "./protocol";
import type { ShellboyData } from "./store";
import type { Outcome, OpError } from "./errors";

export const HUMAN_PAGE_LIMIT = REPLY_PAGE_SIZE;
/** Questions retained across Show more; also the bound of the drafts. */
export const HUMAN_RETAINED = REPLY_RETENTION;
/**
 * The draft of one question: its text, or its typed fields as the form holds them (Studio issue 602). It is the only
 * place an answer lives; it leaves when the owner says the question is closed, when the person clears it, or with
 * another data directory.
 */
export type QuestionDraft = { readonly text: string } | { readonly fields: ReadonlyMap<string, unknown> };
/**
 * The one send in flight on a question, its wait for the next read after the reply, and the failure of the last press,
 * shown in the question's card. No reply closes or frees a question; the next read that began after it decides.
 */
export type QuestionAction = {
  readonly sending?: "answer" | "decline" | "withdraw";
  readonly waiting?: true;
  readonly failure?: { readonly action: "answer" | "decline" | "withdraw"; readonly error: OpError };
};

export interface PendingItem {
  id: string;
  threadId: string;
  question: string;
  askedAt: string | undefined;
  answerSchema?: AnswerSchema | undefined;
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
  /** Why Show more cannot read now: the same admission as its request (Studio issue 602). */
  readonly moreBlocked?: ReadonlySignal<"unavailable" | "busy" | undefined>;
  /** True only when the last read reached the end of Core's list within the retention bound. */
  readonly complete?: ReadonlySignal<boolean>;
  /** The retention bound stopped Show more. */
  more?(): Promise<void>;
  /** Read the shown pages again after a failed read; nothing else (Studio issue 590). */
  retry?(): void;
  /** The local App holds demand while its Inbox navigation is mounted, including Inbox and Decisions. */
  observe?(): () => void;
  readonly exact?: ReadonlySignal<ExactQuestion | undefined>;
  /** Read the handed-off question again after its read failed (Studio issue 602). */
  retryHandoff?(): void;
  handoff?(id: string, source?: { context: ThreadContext; row: PendingReply }): void;
  keepHandoff?(id: string | undefined): void;
  answer(id: string, input: ReplyInput): Promise<Outcome<unknown>>;
  cancel?(id: string): Promise<Outcome<unknown>>;
  /** Each question's draft (Studio issue 602). */
  readonly drafts?: ReadonlySignal<ReadonlyMap<string, QuestionDraft>>;
  /** Keep the person's draft of a question; false when the retained bound refuses a new one. */
  editDraft?(id: string, draft: QuestionDraft | undefined): boolean;
  /** Each question's send in flight and the failure of its last press. */
  readonly actions?: ReadonlySignal<ReadonlyMap<string, QuestionAction>>;
  close?(): void;
}

/**
 * The handed-off question as its reader publishes it, in one value (Studio issue 602): its read state, or the shown
 * question. `unconfirmed`: the current owner has not confirmed it yet, so nothing on it may be sent; `reading`: its
 * read runs; `error`: its last read failed without a definite answer.
 */
type ExactQuestion = ({ id: string; status: "loading" | "failed" | "unavailable" } | { id: string; item: PendingItem })
  & { unconfirmed?: true; reading?: true; error?: OpError };

/** The question and its confirmation, without its read state. */
function withoutRead(question: ExactQuestion): ExactQuestion {
  const { reading: _reading, error: _error, ...rest } = question;
  return rest;
}

/**
 * The one condition for sending on a shown question: the list's `canAct`, and for the handed-off question also its own
 * confirmation by the current owner (Studio issues 590, 602). The screen and the adapter's admission both read it.
 */
export function questionActable(canAct: boolean, exact: ExactQuestion | undefined, id: string): boolean {
  return canAct && !(exact?.id === id && "item" in exact && exact.unconfirmed);
}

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
  readonly moreBlocked: ReadonlySignal<"unavailable" | "busy" | undefined>;
  readonly loading: ReadonlySignal<boolean>;
  readonly loadingMore: ReadonlySignal<boolean>;
  readonly loaded: ReadonlySignal<boolean>;
  readonly stale: ReadonlySignal<boolean>;
  readonly canAct: ReadonlySignal<boolean>;
  readonly complete: ReadonlySignal<boolean>;
  /** The owner the retained pages belong to; any new owner value is a new scope. */
  private scope: Connected | undefined;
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
  private stopMoved: () => void;
  // At most the retained questions' drafts: an unsent draft is the person's work and is never evicted, so a new one is
  // refused at the bound (Studio issue 602).
  private readonly draftsSig = signal<ReadonlyMap<string, QuestionDraft>>(new Map());
  readonly drafts: ReadonlySignal<ReadonlyMap<string, QuestionDraft>> = this.draftsSig;
  private readonly actionsSig = signal<ReadonlyMap<string, QuestionAction>>(new Map());
  readonly actions: ReadonlySignal<ReadonlyMap<string, QuestionAction>> = this.actionsSig;
  /** Each question that waits after a reply, with its own read when a partial page does not list it (Studio issue 602). */
  private readonly waits = new Map<string, { item: PendingItem; read?: Cancel }>();
  constructor(private readonly data: ShellboyData) {
    this.pages = new PageRun(data, row => row.message_id, "Invalid human inbox continuation", (cut, firstPage) => {
      if (firstPage && cut.header) {
        if (this.namedWatch) this.join?.baseline(cut.header);
        else this.join?.close();
      }
      this.settleWaiting(cut, firstPage);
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
    this.moreBlocked = computed(() => pageContinuationBlock(state.value));
    this.loading = computed(() => state.value.loading);
    this.loadingMore = computed(() => state.value.loadingMore === true);
    this.loaded = computed(() => state.value.loaded === true);
    this.stale = computed(() => { const s = state.value; return s.error !== undefined || !s.loaded || s.stale === true; });
    // Rows kept over an owner change are not confirmed (the cut's one "unconfirmed" fact, published as `stale`) until the
    // new owner's first page (Studio issues 590, 603). The handed-off question adds its own confirmation (`questionActable`).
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
        if (scope) { this.rebind(); this.resolveHandoff(this.items.peek()); }
      }
    });
    // Another data directory is another set of questions: the handoff and every held answer go with the old rows;
    // an answer is never offered to another set of data (Studio issues 590, 602).
    this.stopMoved = data.observePageTransport(event => { if (event === "owner-moved") { this.clearHandoff(); this.forgetAll(); } });
    this.scope = this.currentScope();
    this.request();
    let listHint = data.listHint.peek();
    this.stop = effect(() => {
      const next = data.listHint.value;
      if (next === listHint) return;
      listHint = next;
      untracked(() => { if (this.listRereads()) this.request(); this.resolveHandoff(this.items.peek()); });
    });
    // The handed-off question's Thread name is held with the question, as the rows' names are (Studio issues 590, 602).
    const exact = this.exactSig;
    this.stopTitles = data.trackThreadRows(function* () {
      for (const item of state.value.items) if (item.asked_by) yield item.asked_by;
      const question = exact.value;
      if (question && "item" in question) yield question.item.threadId;
    });
    this.stopRows = effect(() => {
      const s = state.value;
      const items = this.items.value;
      untracked(() => {
        this.resolveHandoff(items);
        // A confirmed complete page without a question says it is closed: its draft and failure go with the row. A question
        // being sent or waiting after a reply is decided by the next read after the reply (Studio issue 602).
        if (!s.loaded || s.loading || s.error || s.stale || s.complete !== true) return;
        const ids = new Set(items.map(i => i.id));
        if (this.handoffSource) ids.add(this.handoffSource.item.id);
        const actions = this.actionsSig.peek();
        this.forget(id => !ids.has(id) && !actions.get(id)?.sending && !this.waits.has(id));
      });
    });
  }

  private currentScope(): Connected | undefined {
    const owner = this.data.owner.peek();
    return !this.closed && this.data.connection.peek() === "open" && owner.state === "connected" && owner.info.instance_id ? owner : undefined;
  }
  /**
   * Actions of the old scope end now; they return with the new owner's first accepted page. The handoff's question
   * and its half-written answer stay; its outstanding read ends, and the new owner confirms it again (Studio issue 602).
   */
  private revokeScope(): void {
    // A waiting question keeps waiting; the new owner's first accepted page decides it.
    for (const wait of this.waits.values()) { wait.read?.cancel(); wait.read = undefined; }
    this.handoffRead?.cancel();
    this.handoffRead = undefined;
    const shown = this.exactSig.peek();
    if (this.handoffSource && shown) this.exactSig.value = { ...withoutRead(shown), unconfirmed: true };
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

  retryHandoff(): void { if (!this.closed) this.resolveHandoff(this.items.peek()); }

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
    const before = this.exactSig.peek();
    if (this.handoffRead || (before && !before.unconfirmed)) return;
    const cancel = new Cancel();
    this.handoffRead = cancel;
    // A question already shown stays shown, with its failure, while the new owner is asked about it.
    this.exactSig.value = before && "item" in before ? { ...before, reading: true } : { id: item.id, status: "loading", reading: true };
    void this.data.operations.messageReceipt(this.data.threadContext(item.threadId), item.id, { cancel }).then(out => {
      if (this.handoffRead !== cancel || this.scope !== scope || scope !== this.currentScope()) return;
      this.handoffRead = undefined;
      // Only a definite answer (answered, withdrawn, not found) removes a question already shown; any other failure
      // keeps it, its text and the blocked state with the failure and its Retry on that question only, and the next
      // list hint or owner change reads it again (Studio issue 602).
      const definite = out.ok || (out.error.kind === "owner" && out.error.code === "target_unavailable");
      const shown = this.exactSig.peek();
      if (!definite && shown && "item" in shown) { this.exactSig.value = { ...withoutRead(shown), error: out.error }; return; }
      this.exactSig.value = out.ok && out.value.named_recipient === "human" && out.value.receivedAsk?.reply_state === "pending"
        ? { id: item.id, item } : { id: item.id, status: definite ? "unavailable" : "failed" };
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
    // Coming back reads if any question waits after a reply (Studio issue 602).
    if (this.waits.size) this.pages.rereadKept();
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
      // The owner's terminal fact closes a question, waiting or not; a pending fact frees nothing.
      const closed = new Set(units.flatMap(unit => unit.facts.flatMap(fact => fact.disposition !== "pending" ? [fact.message_id] : [])));
      if (closed.size) this.forget(id => closed.has(id));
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
  answer(id: string, input: ReplyInput): Promise<Outcome<unknown>> { return this.send(id, input); }
  cancel(id: string): Promise<Outcome<unknown>> { return this.send(id, undefined); }

  editDraft(id: string, draft: QuestionDraft | undefined): boolean {
    if (this.closed) return false;
    const drafts = this.draftsSig.peek();
    if (draft === undefined) { if (drafts.has(id)) this.draftsSig.value = new Map([...drafts].filter(([key]) => key !== id)); return true; }
    if (!drafts.has(id) && drafts.size >= HUMAN_RETAINED) return false;
    this.draftsSig.value = new Map(drafts).set(id, draft);
    return true;
  }

  /** The owner said these questions are closed, or the data directory is another one: drafts, waits and failures go. */
  private forget(gone: (id: string) => boolean): void {
    batch(() => {
      const drafts = this.draftsSig.peek(), actions = this.actionsSig.peek();
      if ([...drafts.keys()].some(gone)) this.draftsSig.value = new Map([...drafts].filter(([id]) => !gone(id)));
      if ([...actions].some(([id, action]) => gone(id) && !action.sending)) this.actionsSig.value = new Map([...actions].filter(([id, action]) => action.sending || !gone(id)));
    });
    for (const [id, wait] of [...this.waits]) if (gone(id)) { wait.read?.cancel(); this.waits.delete(id); }
  }
  private forgetAll(): void {
    batch(() => { this.draftsSig.value = new Map(); this.actionsSig.value = new Map(); });
    for (const wait of this.waits.values()) wait.read?.cancel();
    this.waits.clear();
  }
  private setAction(id: string, action: QuestionAction | undefined): void {
    const actions = new Map(this.actionsSig.peek());
    if (action) actions.set(id, action); else actions.delete(id);
    this.actionsSig.value = actions;
  }

  /**
   * One rule for Answer, Decline and Withdraw (Studio issue 602): Core accepts one reply per question, so pressing again
   * can never deliver twice. No reply closes or frees its question, because a refusal may mean "not now": whatever comes
   * back, the question waits, blocked with its draft kept and editable, and the failure of this press on its card. The
   * reply starts a read that cancels any read already running; the next accepted read decides (`settleWaiting`).
   */
  private async send(id: string, input: ReplyInput | undefined): Promise<Outcome<unknown>> {
    const fail = (message: string): Outcome<unknown> => ({ ok: false, error: { kind: "bridge", code: "not_available", message } });
    const scope = this.scope;
    if (this.closed) return fail("human inbox is closed");
    const current = this.actionsSig.peek().get(id);
    if (current?.sending || current?.waiting) return fail("an action on this question is being sent");
    const item = this.acceptedItem(id);
    if (!scope || scope !== this.currentScope() || !questionActable(this.canAct.peek(), this.exact.peek(), id) || !item) {
      return fail("question is no longer in the displayed human inbox");
    }
    const action = input === undefined ? "withdraw" : typeof input === "object" && input.action === "decline" ? "decline" : "answer";
    this.setAction(id, { sending: action });
    const out = await (action === "withdraw" ? this.data.operations.messageCancel(id) : this.data.operations.messageReply(id, input!));
    if (this.closed) return out;
    const refusal = out.ok && action === "withdraw" ? messageCancelFailure(out.value, id, "reply") : undefined;
    const accepted = out.ok && refusal === undefined;
    // Closed meanwhile (a terminal fact, another data directory): nothing waits.
    if (this.actionsSig.peek().get(id)?.sending !== action) return refusal !== undefined ? fail(refusal) : out;
    this.waits.set(id, { item });
    this.setAction(id, { waiting: true, ...!accepted && { failure: { action, error: out.ok ? { kind: "invalid_response", message: refusal! } : out.error } } });
    this.pages.rereadKept();
    return refusal !== undefined ? fail(refusal) : out;
  }

  /**
   * The next accepted read after a reply decides each waiting question (Studio issue 602). The reply's read cancelled
   * any read that began before it, so every accepted read here began after it. Listed: free again, with the failure of
   * the last press. A complete page without it: closed. A partial page without it proves nothing: its own exact read
   * decides. Show more proves only the rows it brings.
   */
  private settleWaiting(cut: { items: readonly HumanRow[]; complete?: boolean; stale?: boolean }, firstPage: boolean): void {
    if (!this.waits.size || cut.stale) return;
    const listed = new Set(cut.items.flatMap(row => humanQuestion(row) ? [row.message_id] : []));
    batch(() => {
      for (const [id, wait] of [...this.waits]) {
        if (listed.has(id)) this.free(id);
        else if (!firstPage) continue;
        else if (cut.complete) this.closeQuestion(id);
        else this.readWaiting(id, wait);
      }
    });
  }
  private free(id: string): void {
    this.waits.get(id)?.read?.cancel();
    this.waits.delete(id);
    const failure = this.actionsSig.peek().get(id)?.failure;
    this.setAction(id, failure ? { failure } : undefined);
  }
  private closeQuestion(id: string): void {
    this.forget(question => question === id);
    if (this.handoffSource?.item.id !== id) return;
    this.handoffRead?.cancel();
    this.handoffRead = undefined;
    this.exactSig.value = { id, status: "unavailable" };
  }
  /** The exact read of a waiting question that a partial page does not list; a failed read leaves it waiting. */
  private readWaiting(id: string, wait: { item: PendingItem; read?: Cancel }): void {
    wait.read?.cancel();
    const cancel = new Cancel(), scope = this.scope;
    wait.read = cancel;
    const handoff = this.handoffSource?.item.id === id;
    if (handoff) {
      this.handoffRead?.cancel();
      this.handoffRead = cancel;
      const shown = this.exactSig.peek();
      this.exactSig.value = shown && "item" in shown ? { ...withoutRead(shown), reading: true } : { id, status: "loading", reading: true };
    }
    void this.data.operations.messageReceipt(this.data.threadContext(wait.item.threadId), id, { cancel }).then(out => {
      if (wait.read !== cancel || this.waits.get(id) !== wait || this.scope !== scope) return;
      wait.read = undefined;
      const own = handoff && this.handoffRead === cancel;
      if (own) this.handoffRead = undefined;
      const pending = out.ok && out.value.named_recipient === "human" && out.value.receivedAsk?.reply_state === "pending";
      if (pending) { if (own) this.exactSig.value = { id, item: wait.item }; this.free(id); }
      else if (out.ok || (out.error.kind === "owner" && out.error.code === "target_unavailable")) this.closeQuestion(id);
      else if (own) { const shown = this.exactSig.peek(); if (shown) this.exactSig.value = { ...withoutRead(shown), error: out.error }; }
    });
  }
  close(): void { this.closed = true; this.scope = undefined; this.stop(); this.stopSession(); this.stopMoved(); this.stopRows(); this.stopTitles(); this.clearHandoff(); this.pages.close(); this.forgetAll(); }
}
