import { applyNamedUnit, decodeNamedWait, namedFenceOf, NamedPageJoin, type NamedRow, type NamedUnit } from "./named-request-cut";
import type { AnswerSchema, ReplyInput } from "./typed-answer";
// Human inbox: the shared PageRun over `message.list {to: human}`. Show more appends a
// page; the named units carry each change, and a list hint reads nothing (#620). Owned by AppModel; close cancels
// reads/subscriptions. No polling.
import { batch, computed, effect, signal, untracked, type ReadonlySignal } from "@preact/signals-core";
import type { ThreadContext } from "./owner-context";
import { Cancel, decodeNamedHumanRow, messageCancelFailure, REPLY_PAGE_SIZE } from "./operations";
import { PageRun, pageContinuationBlock, type AcceptedRead } from "./page-run";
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
  sender?: PendingReply["sender"];
  question: string;
  askedAt: string | undefined;
  answerSchema?: AnswerSchema | undefined;
}
export interface PendingAdapter {
  readonly items: ReadonlySignal<PendingItem[]>;
  readonly error?: ReadonlySignal<OpError | undefined>;
  readonly loading?: ReadonlySignal<boolean>;
  readonly loadingMore?: ReadonlySignal<boolean>;
  readonly confirmed?: ReadonlySignal<boolean>;
  readonly loaded?: ReadonlySignal<boolean>;
  readonly stale?: ReadonlySignal<boolean>;
  /**
   * The shown questions may be answered or withdrawn: the current owner confirmed them and the owner is
   * reachable (Studio issue 590). The controls and the adapter's own admission read this one fact.
   */
  readonly canAct: ReadonlySignal<boolean>;
  readonly hasMore?: ReadonlySignal<boolean>;
  /** Why Show more cannot read now: the same admission as its request; "failed" while the list's read has failed (Studio issue 602). */
  readonly moreBlocked?: ReadonlySignal<"unavailable" | "busy" | "failed" | undefined>;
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
 * The handed-off question as its reader publishes it, in one value (Studio issue 602): its first read, closed, or the
 * shown question. `unconfirmed`: the current owner has not confirmed it, so nothing on it may be sent; `reading`: its
 * read runs; `error`: its last read failed without a definite answer. Once shown, or after a failed first read, the
 * question keeps its item.
 */
type ExactQuestion = ({ id: string; status: "loading" } | { id: string; status: "unavailable"; disposition?: "replied" | "cancelled" } | { id: string; item: PendingItem })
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

function humanQuestion(row: PendingReply, threadId = row.thread_id): PendingItem | undefined {
  if (!threadId || row.recipient.kind !== "name" || row.recipient.name !== "human") return undefined;
  return { id: row.message_id, threadId, sender: row.sender, question: row.excerpt, askedAt: row.created_at, answerSchema: row.answer_schema };
}

type Connected = Extract<OwnerState, { state: "connected" }>;

type HumanRow = PendingReply & Partial<NamedRow>;
type ExactRow = PendingReply & NamedRow;
/** A question held apart from the rows, and its one exact read (Studio issue 602). */
type Held = { item: PendingItem; read?: Cancel };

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
  readonly moreBlocked: ReadonlySignal<"unavailable" | "busy" | "failed" | undefined>;
  readonly loading: ReadonlySignal<boolean>;
  readonly loadingMore: ReadonlySignal<boolean>;
  readonly confirmed: ReadonlySignal<boolean>;
  readonly loaded: ReadonlySignal<boolean>;
  readonly stale: ReadonlySignal<boolean>;
  readonly canAct: ReadonlySignal<boolean>;
  readonly complete: ReadonlySignal<boolean>;
  /** The owner the retained pages belong to; any new owner value is a new scope. */
  private scope: Connected | undefined;
  /** The handed-off question on screen; its item and read are held with the others. */
  private shown?: string;
  private readonly exactSig = signal<ExactQuestion | undefined>(undefined);
  readonly exact: ReadonlySignal<ExactQuestion | undefined> = this.exactSig;
  private hint: (() => void) | undefined;
  private closed = false;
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
  /**
   * The questions held apart from the rows, by ID: on screen by handoff, being sent, or waiting after a reply. Each owns
   * its one exact read (`readQuestion`); nothing else reads a question (Studio issue 602).
   */
  private readonly held = new Map<string, Held>();
  constructor(private readonly data: ShellboyData) {
    this.pages = new PageRun(data, row => row.message_id, "Invalid human inbox continuation", (cut, read) => {
      if (read.firstPage && cut.header) {
        if (this.namedWatch) this.join?.baseline(cut.header);
        else this.join?.close();
      }
      this.settle(cut, read);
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
    // A Show more after a failed read could neither prove a waiting question nor keep the failure's Retry: it waits for it.
    this.moreBlocked = computed(() => { const s = state.value; return pageContinuationBlock(s) ?? (s.error ? "failed" : undefined); });
    this.loading = computed(() => state.value.loading);
    this.loadingMore = computed(() => state.value.loadingMore === true);
    this.confirmed = computed(() => state.value.loaded === true && state.value.stale !== true);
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
    // directory arrives as `owner-moved`, which empties the run first. A resync keeps the owner but retired every
    // read in flight, as a reconnect does: it is a new scope of the same owner, bound and read again once (Studio #668).
    this.stopSession = data.link.subscribe(event => {
      if (event.kind === "closed") { this.scope = undefined; this.revokeScope(); }
      if (event.kind !== "frame" || (event.frame.t !== "owner" && event.frame.t !== "hello" && event.frame.t !== "resync")) return;
      const scope = this.currentScope();
      if (scope !== this.scope || event.frame.t === "resync" || (event.frame.t === "owner" && event.frame.event === "restarted")) {
        this.scope = scope;
        this.revokeScope();
        if (scope) { this.rebind(); this.readHeld(); }
      }
    });
    // Another data directory is another set of questions: the handoff and every held answer go with the old rows;
    // an answer is never offered to another set of data (Studio issues 590, 602).
    this.stopMoved = data.observePageTransport(event => { if (event === "owner-moved") { this.leave(); this.forget(() => true); } });
    // The named units carry every change of a question once the first page is accepted; a failed first page is read
    // again by Retry or a new connection, never by a list hint (Studio issue 620).
    this.scope = this.currentScope();
    // The handed-off question's Thread name is held with the question, as the rows' names are (Studio issues 590, 602).
    const exact = this.exactSig;
    this.stopTitles = data.trackThreadRows(function* () {
      for (const item of state.value.items) if (item.thread_id) yield item.thread_id;
      const question = exact.value;
      if (question && "item" in question) yield question.item.threadId;
    });
    this.stopRows = effect(() => { const items = this.items.value; untracked(() => this.showListed(items)); });
  }

  private currentScope(): Connected | undefined {
    const owner = this.data.owner.peek();
    return !this.closed && this.data.connection.peek() === "open" && owner.state === "connected" && owner.info.instance_id ? owner : undefined;
  }
  /**
   * Actions of the old scope end now; they return with the new owner's first accepted page. Every held question and its
   * half-written answer stay; their reads end, and the new owner confirms them again (Studio issue 602).
   */
  private revokeScope(): void {
    for (const held of this.held.values()) { held.read?.cancel(); held.read = undefined; }
    const view = this.exactSig.peek();
    if (view) this.exactSig.value = { ...withoutRead(view), unconfirmed: true };
  }
  handoff(id: string, source?: { context: ThreadContext; row: PendingReply }): void {
    if (this.shown !== id) this.leave();
    if (!this.scope || this.scope !== this.currentScope()) return;
    const item = this.items.peek().find(item => item.id === id) ?? this.held.get(id)?.item ?? (
      source?.context.owner === this.data.ownerContext && source.context.threadId === source.row.asked_by && source.row.message_id === id
        ? humanQuestion(source.row, source.context.threadId) : undefined);
    if (!item) return;
    if (!this.held.has(id)) this.held.set(id, { item });
    this.show(id);
  }

  /** Any Inbox route with a question's ID shows a held question again, and reads it if no read runs (Studio issue 602). */
  keepHandoff(id: string | undefined): void {
    if (id === this.shown) return;
    this.leave();
    if (id !== undefined && this.held.has(id)) this.show(id);
  }

  private show(id: string): void {
    const held = this.held.get(id)!;
    this.shown = id;
    // A question shown again keeps its item while it is read; only the first opening shows Reading.
    if (this.actionsSig.peek().has(id)) this.exactSig.value = { id, item: held.item, unconfirmed: true, ...held.read && { reading: true } };
    this.showListed(this.items.peek());
  }

  /** Leaving the screen stops showing the question; its read and item stay only while it is being sent or waits. */
  private leave(): void {
    const id = this.shown;
    if (id === undefined) return;
    this.shown = undefined;
    this.exactSig.value = undefined;
    this.release(id);
  }

  retryHandoff(): void { if (!this.closed && this.shown !== undefined) this.readQuestion(this.shown); }

  /**
   * The shown question as the rows list it, or by its own read when they do not. A row of an unconfirmed cut shows the
   * question unconfirmed, so a later page without it keeps the card while the question's own read runs (Studio issue 628).
   */
  private showListed(items: readonly PendingItem[]): void {
    const id = this.shown, held = id === undefined ? undefined : this.held.get(id);
    if (!held) return;
    const row = items.find(item => item.id === id);
    if (!row) return this.readQuestion(id!);
    held.item = row;
    if (!this.actionsSig.peek().get(id!)?.waiting) this.stopRead(id!);
    this.exactSig.value = this.pages.state.peek().stale ? { id: id!, item: row, unconfirmed: true, ...held.read && { reading: true } } : { id: id!, item: row };
  }

  private readHeld(): void { for (const id of [...this.held.keys()]) this.readQuestion(id); }

  /**
   * The one exact read of a question (Studio issue 602). It runs when the question is held (not closed), no row lists it,
   * and it waits or is on screen without the current owner's confirmation; a running read is kept. Pending: its item is
   * current and the wait ends, keeping the failure of the last press. Any other definite answer, or not found: closed.
   * Any other failure: item, draft and wait stay; on screen with the failure and its Retry. A late result (another scope,
   * or a read the reply, a close or a listing cancelled) is dropped.
   */
  private readQuestion(id: string): void {
    const held = this.held.get(id), scope = this.scope;
    if (!held || held.read || !scope || scope !== this.currentScope() || this.items.peek().some(row => row.id === id)) return;
    const view = this.shown === id ? this.exactSig.peek() : undefined;
    const confirmed = !!view && "item" in view && !view.unconfirmed;
    if (!this.actionsSig.peek().get(id)?.waiting && (this.shown !== id || confirmed)) return;
    const cancel = new Cancel();
    held.read = cancel;
    // The failure stays until the read answers.
    if (this.shown === id) this.exactSig.value = view && "item" in view ? { ...view, reading: true } : { id, status: "loading", reading: true };
    void this.data.operations.messageReceipt(this.data.threadContext(held.item.threadId), id, { cancel }).then(out => {
      if (held.read !== cancel || this.held.get(id) !== held || this.scope !== scope) return;
      held.read = undefined;
      const pending = out.ok && out.value.named_recipient === "human" && out.value.receivedAsk?.reply_state === "pending";
      if (!pending && (out.ok || out.error.kind === "owner" && out.error.code === "target_unavailable")) {
        const disposition = out.ok && out.value.named_recipient === "human" ? out.value.receivedAsk?.reply_state : undefined;
        this.forget(question => question === id, () => disposition === "replied" || disposition === "cancelled" ? disposition : undefined);
        return;
      }
      if (this.shown === id) this.exactSig.value = out.ok ? { id, item: held.item } : { id, item: held.item, unconfirmed: true, error: out.error };
      if (pending) this.free(id);
    });
  }

  private stopRead(id: string): void {
    const held = this.held.get(id);
    if (!held?.read) return;
    held.read.cancel();
    held.read = undefined;
    const view = this.shown === id ? this.exactSig.peek() : undefined;
    if (view?.reading) this.exactSig.value = withoutRead(view);
  }

  /** A question no longer on screen, sent or waiting is not held. */
  private release(id: string): void {
    const action = this.actionsSig.peek().get(id);
    if (this.shown === id || action?.sending || action?.waiting) return;
    this.held.get(id)?.read?.cancel();
    this.held.delete(id);
  }

  private acceptedItem(id: string): PendingItem | undefined {
    return this.items.peek().find(row => row.id === id) ?? this.held.get(id)?.item;
  }

  observe(): () => void {
    this.observed = true;
    if (!this.hint) this.request();
    else this.pages.resume("hint", true);
    this.attachNamed();
    // Coming back reads if any question waits after a reply (Studio issue 602).
    if ([...this.actionsSig.peek().values()].some(action => action.waiting)) this.pages.rereadKept();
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
      // The owner's terminal fact closes a question, being sent, waiting or not; a pending fact frees nothing.
      const closed = new Map(units.flatMap(unit => unit.facts.flatMap(fact => fact.disposition !== "pending" ? [[fact.message_id, fact.disposition] as const] : [])));
      if (closed.size) this.forget(id => closed.has(id), id => {
        const disposition = closed.get(id);
        return disposition === "replied" || disposition === "cancelled" ? disposition : undefined;
      });
      this.pages.applyExact(items => {
        let rows = items as readonly ExactRow[];
        for (const unit of units) rows = applyNamedUnit(rows, unit.facts);
        return rows;
      });
    });
  }

  private request(): void {
    if (this.closed || !this.observed || this.hint || !this.scope || this.scope !== this.currentScope()) return;
    this.bind();
  }
  /** Bind the run for the current owner; a run bound before keeps its rows, stale, until this one reads. */
  private rebind(): void {
    if (this.closed || !this.scope || this.scope !== this.currentScope()) return;
    if (!this.observed) { this.pages.close(); return; }
    this.bind();
  }
  private bind(): void {
    this.pages.observe(notify => {
      this.hint = notify;
      this.join = new NamedPageJoin<ExactRow>(fence => this.namedWatch?.replace({ fence }), units => this.applyUnits(units), () => this.pages.reread(), unit => this.pages.holdCrossing(unit));
      this.attachNamed();
      return { close: () => { this.namedWatch?.close(); this.namedWatch = undefined; this.join?.close(); this.join = undefined; this.hint = undefined; } };
    }, async (cursor, cancel) => {
      const page = await this.data.operations.namedHumanPage(cursor, { cancel });
      if (!page.ok) return page;
      return { ok: true, value: { page: page.value, header: page.value.changeCursor } };
    }, { keep: true, rebinds: true });
  }
  more(): Promise<void> {
    return this.closed || this.moreBlocked.peek() === "failed" ? Promise.resolve() : this.pages.more();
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

  /**
   * The owner said these questions are closed: drafts, sends, waits, failures and held items go, and the shown one says
   * it is unavailable. A reply in flight then finds nothing to wait for.
   */
  private forget(gone: (id: string) => boolean, dispositionOf?: (id: string) => "replied" | "cancelled" | undefined): void {
    batch(() => {
      const drafts = this.draftsSig.peek(), actions = this.actionsSig.peek();
      if ([...drafts.keys()].some(gone)) this.draftsSig.value = new Map([...drafts].filter(([id]) => !gone(id)));
      if ([...actions.keys()].some(gone)) this.actionsSig.value = new Map([...actions].filter(([id]) => !gone(id)));
      for (const [id, held] of [...this.held]) if (gone(id)) { held.read?.cancel(); this.held.delete(id); }
      if (this.shown !== undefined && gone(this.shown)) {
        const current = this.exactSig.peek();
        const disposition = dispositionOf?.(this.shown) ?? (current && "status" in current && current.status === "unavailable" ? current.disposition : undefined);
        this.exactSig.value = { id: this.shown, status: "unavailable", ...disposition && { disposition } };
      }
    });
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
   * reply cancels the question's running read and starts the list's read; the next accepted read decides (`settle`).
   */
  private async send(id: string, input: ReplyInput | undefined): Promise<Outcome<unknown>> {
    const fail = (message: string): Outcome<unknown> => ({ ok: false, error: { kind: "bridge", code: "not_available", diagnosticText: message } });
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
    if (!this.held.has(id)) this.held.set(id, { item });
    const out = await (action === "withdraw" ? this.data.operations.messageCancel(id) : this.data.operations.messageReply(id, input!));
    if (this.closed) return out;
    const refusal = out.ok && action === "withdraw" ? messageCancelFailure(out.value, id, "reply") : undefined;
    const accepted = out.ok && refusal === undefined;
    // Closed meanwhile (the owner's terminal fact, another data directory): nothing waits.
    if (this.actionsSig.peek().get(id)?.sending === action) {
      this.stopRead(id);
      this.setAction(id, { waiting: true, ...!accepted && { failure: { action, error: out.ok ? refusal! : out.error } } });
      this.pages.rereadKept();
    }
    return refusal !== undefined ? { ok: false, error: refusal } : out;
  }

  /**
   * An accepted read decides what it proves (Studio issue 602). The reply's read cancelled any list read that began
   * before it, so it proves only the rows it brought: a waiting question among them is free again, with the failure of
   * its last press. Only an accepted complete first page closes a question by absence; a question being sent is decided
   * by its reply. A partial first page proves nothing about the others: their own read asks.
   */
  private settle(cut: { items: readonly HumanRow[]; complete?: boolean; stale?: boolean }, read: AcceptedRead): void {
    if (cut.stale) return;
    const listed = new Set(cut.items.flatMap(row => humanQuestion(row) ? [row.message_id] : []));
    batch(() => {
      for (const [id, action] of this.actionsSig.peek()) if (action.waiting && listed.has(id) && read.brought.has(id)) this.free(id);
      if (!read.firstPage) return;
      const actions = this.actionsSig.peek();
      const absent = (id: string) => !listed.has(id) && !actions.get(id)?.sending;
      if (cut.complete) this.forget(absent);
      else this.readHeld();
    });
  }
  /** The wait ends: the question may be answered again, with the failure of its last press. */
  private free(id: string): void {
    const failure = this.actionsSig.peek().get(id)?.failure;
    this.setAction(id, failure ? { failure } : undefined);
    this.stopRead(id);
    this.release(id);
  }
  close(): void { this.closed = true; this.scope = undefined; this.stopSession(); this.stopMoved(); this.stopRows(); this.stopTitles(); this.leave(); this.pages.close(); this.forget(() => true); }
}
