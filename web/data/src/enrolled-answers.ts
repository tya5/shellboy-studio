import { applyNamedUnit, decodeNamedWait, isNamedCursor, isNamedOrder, NamedPageJoin, type NamedRow } from "./named-request-cut";
import { batch, computed, effect, signal, untracked } from "@preact/signals-core";
import type { EnrolledRequest } from "./enrolled-transport";
import type { OwnerContext } from "./owner-context";
import type { Outcome } from "./errors";
import { PageRun } from "./page-run";
import { HUMAN_PAGE_LIMIT, HUMAN_RETAINED } from "./human-inbox";
import type { ShellboyData } from "./store";
import type { PageRunStore } from "./page-run";
import { CopyMirror, enrolledCopyScope, type SessionCopy } from "./session-copy";

/** The operations the enrolled Inbox uses from the selected owner's store; never the full store (Studio 558 step 12). */
export type EnrolledStore = PageRunStore & Pick<ShellboyData, "ownerContext" | "observeNamedRequests" | "watchEnrolledQuestions">;

const TEXT_LIMIT = 64 * 1024;
const unavailable = (kind: "cancelled" | "invalid_response" = "invalid_response"): Outcome<never> => ({ ok: false, error: {
  kind: kind === "cancelled" ? "cancelled" : "invalid_response", diagnosticText: "Enrolled Inbox unavailable",
} });
const object = (v: unknown): Record<string, unknown> | undefined => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128;
const hex = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

type Identity = { grant: string; instance: string; epoch: string };
type QuestionId = { thread_id: string; message_id: string };
type Question = QuestionId & Partial<NamedRow> & { epoch: string; excerpt: string; text_answer: boolean; created_at?: string };
type Target = Identity & QuestionId & { attempt: string };
/** An unproved delivery waits for the existing read. Only a definite refusal leaves immediate feedback. */
/** `closed`: the remote closed the question before the reply; the send stays owned, and nothing waits after it. */
type Action = { sending: AbortController; closed?: true } | { waiting: true } | { failure: "not_applied" };
type Scope = Pick<Identity, "grant" | "instance"> & { owner: string; data: EnrolledStore };
type Cursor = Pick<Identity, "grant" | "instance"> & { cursor: string; depth: number };
const sameScope = (a: Cursor | Scope | Identity, b: Cursor | Scope | Identity) => a.grant === b.grant && a.instance === b.instance;
const key = (v: QuestionId) => JSON.stringify([v.thread_id, v.message_id]);
const messageOf = (id: string) => (JSON.parse(id) as [string, string])[1];
/** The reload copy's scope is the enrolled endpoint and grant; another instance under the same grant is the same scope (#650). */
const copyScope = (scope: Pick<Scope, "owner" | "grant">) => enrolledCopyScope(scope.owner, scope.grant);
const copyTarget = (id: string) => JSON.stringify(["question", id]);

function question(raw: unknown, epoch: string): Question | undefined {
  const row = object(raw);
  if (!row || !id(row.thread_id) || !id(row.message_id) || typeof row.excerpt !== "string" || typeof row.text_answer !== "boolean") return;
  const { thread_id, message_id, excerpt, text_answer } = row;
  return { epoch, thread_id, message_id, excerpt, text_answer,
    ...(typeof row.created_at === "string" && Number.isFinite(Date.parse(row.created_at)) && { created_at: row.created_at }), ...(isNamedOrder(row.order_key) && { order_key: row.order_key }) };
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

/** The remote adapter binds the enrolled Inbox to one accepted owner/grant/instance. */
/**
 * The tab's reload copy of the enrolled drafts (#650), and whether the selected enrolled Studio refused the person: the
 * one owner of a sign-in denial, from any enrolled read, which a change to another enrolled Studio is not.
 */
export type EnrolledCopy = { copy: SessionCopy; denied: () => boolean };

export class EnrolledAnswers {
  private readonly binding = signal<{ data: EnrolledStore; pages: PageRun<Question, QuestionHeader> }>();
  private readonly access = signal<"read_only" | "sign_in_needed" | undefined>();
  private readonly scope = signal<Scope>();
  private readonly focus = signal<string>();
  /**
   * Each question's draft (Studio issue 602). The remote Core accepts one reply per question too, so the answer is the
   * draft of its question: it leaves when the remote says the question is closed, when the person clears it, or with
   * another enrollment; an unsent draft is never evicted, so a new one is refused at the bound.
   */
  private readonly drafts = signal<ReadonlyMap<string, string>>(new Map());
  private readonly actions = signal<ReadonlyMap<string, Action>>(new Map());
  private observing = false;
  private readonly readGeneration = signal(0);
  readonly owner = computed(() => this.enrollment()?.endpoint);
  readonly state = computed(() => this.binding.value?.pages.state.value);
  readonly permission = computed(() => this.access.value);
  readonly count = computed(() => {
    const cut = this.state.value, scope = this.liveScope();
    // A cooled cut can still be displayed, but only under its accepted identity.
    return scope && cut?.loaded && cut.header && sameScope(scope, cut.header)
      ? { value: cut.items.length, exact: cut.coverage === "complete" } : undefined;
  });
  readonly current = computed(() => this.visibleQuestion(this.focus.value));
  readonly draft = computed(() => { const question = this.current.value; return question ? this.drafts.value.get(key(question)) ?? "" : ""; });
  private readonly action = computed(() => { const question = this.current.value; return question && this.actions.value.get(key(question)); });
  /** The focused question's send in flight, or the read that decides its wait, runs; editing stays open meanwhile. */
  readonly running = computed(() => { const action = this.action.value; return !!action && ("sending" in action || "waiting" in action && !!this.state.value?.loading); });
  /** The focused question's text is over the size the remote accepts; it is kept, and Send says why it is blocked. */
  readonly tooLong = computed(() => new TextEncoder().encode(this.draft.value).length > TEXT_LIMIT);
  /** Definite refusal of the focused question's last press. */
  readonly failure = computed(() => { const action = this.action.value; return action && "failure" in action ? action.failure : undefined; });
  readonly canSend = computed(() => {
    const question = this.current.value;
    const page = this.state.value;
    // The accepted cut supports picking and drafting, but not sending during a read, from a stale cut or while the remote
    // is unreachable: the question stays on the screen, blocked, so its draft and focus stay too.
    const action = this.action.value;
    return !!question?.text_answer && !!page && !page.loading && !page.refreshing && !page.stale && !page.unavailable && this.draft.value.trim() !== "" && !this.tooLong.value
      && !(action && ("sending" in action || "waiting" in action));
  });

  /** The tab's reload copy of the half-written answers of the confirmed grant (Studio #650). */
  private readonly reloadCopy: CopyMirror | undefined;

  constructor(private readonly enrollment: () => OwnerContext | null | undefined, private readonly store: () => EnrolledStore | undefined,
    private readonly enable: (intent?: "recheck") => void, private readonly request: EnrolledRequest, private readonly denyOwner: (endpoint: string) => void,
    private readonly nonce: () => string, private readonly reload?: EnrolledCopy) {
    // This lifetime belongs to the page, not to the folded or open Inbox.
    let previousEnrollment = this.enrollment(), previousStore = this.store();
    effect(() => {
      const nextEnrollment = this.enrollment(), nextStore = this.store();
      batch(() => {
        if (nextEnrollment !== previousEnrollment) {
          this.retireScope();
          this.drafts.value = new Map();
          this.access.value = undefined;
          this.binding.peek()?.pages.close();
          this.binding.value = undefined;
        } else if (previousStore && nextStore !== previousStore) this.retireScope();
        previousEnrollment = nextEnrollment;
        previousStore = nextStore;
      });
    });
    const mirror = this.reloadCopy = reload && new CopyMirror(reload.copy);
    if (!reload || !mirror) return;
    // The copy follows the drafts; it writes only under the grant whose copy was read when its first page confirmed it.
    effect(() => {
      const scope = this.scope.value;
      if (!scope) return;
      const key = copyScope(scope);
      if (!mirror.isActive(key)) return;
      const values = new Map([...this.drafts.value].map(([id, text]) => [copyTarget(id), { text }]));
      untracked(() => mirror.sync(key, values));
    });
    // The store goes with a refusal of the person, from whichever enrolled read saw it, or with another enrolled Studio.
    // Only a definite refusal ends the endpoint's copies; leaving or losing the owner merely suspends the mirror.
    effect(() => {
      if (this.store()) return;
      const denied = reload.denied(), endpoint = this.owner.value;
      untracked(() => {
        if (denied && endpoint) this.retireCopies(endpoint);
        else mirror.suspend();
      });
    });
  }

  /**
   * Reads the reload copy of a grant the remote just confirmed, once, in the step that binds the drafts to it (#650). A
   * restored answer is a draft like a typed one: it passes the same admission, and it is sent only from a page that lists
   * its question. Page memory holds the newer text: a question that kept its draft while access was missing keeps it, and
   * the mirror then copies it (#627).
   */
  private restoreCopy(scope: Pick<Scope, "owner" | "grant">): void {
    const entries = this.reloadCopy?.activate(copyScope(scope));
    if (!entries) return;
    for (const [target, value] of entries) {
      let id: unknown;
      try { id = (JSON.parse(target) as unknown[])[1]; } catch { continue; }
      const text = value && typeof value === "object" ? (value as { text?: unknown }).text : undefined;
      if (typeof id === "string" && typeof text === "string" && text !== "" && !this.drafts.peek().has(id)) this.admit(id, text);
    }
  }

  observe(): () => void {
    this.observing = true;
    this.enable();
    // The binding follows only a refresh request and the store; the link's state is the PageRun's, so a lost
    // remote never rebuilds the run and drops its accepted cut (Studio issue 602).
    const stopWatch = effect(() => {
      const watch = this.store()?.watchEnrolledQuestions(() => {});
      return () => watch?.close();
    });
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
        old?.pages.close();
        let startJoin: ((header: QuestionHeader) => void) | undefined;
        const pages = new PageRun<Question, QuestionHeader>(data, row => row.message_id, "Invalid enrolled Inbox continuation", (cut, read) => {
          const header = cut.header;
          if (!header) return;
          const owner = data.ownerContext.endpoint, scope = this.scope.peek();
          batch(() => {
            if (!scope || scope.data !== data || !sameScope(scope, header)) {
              // A restarted remote Core under the same grant only re-binds the scope; its sends and waits go on.
              const sameGrant = !!scope && scope.data === data && scope.grant === header.grant;
              if (scope && !sameGrant) this.retireScope();
              this.scope.value = { owner, data, grant: header.grant, instance: header.instance };
            }
            const accepted = { owner, grant: header.grant };
            const restore = read.firstPage && this.reloadCopy && !this.reloadCopy.isActive(copyScope(accepted));
            if (restore) this.restoreCopy(accepted);
            this.access.value = undefined;
            const listed = new Set(cut.items.map(key));
            const brought = new Set(cut.items.filter(row => read.brought.has(row.message_id)).map(key));
            // A read proves only the rows it brought: a waiting question among them is free again.
            // A complete first page without a question says it is closed: its draft goes, and the editor
            // if it is open. A partial page without it proves nothing: the question keeps waiting, its draft off screen.
            this.free(id => brought.has(id));
            if (read.firstPage && cut.coverage === "complete") this.forget(id => !listed.has(id) && !this.isSending(id));
          });
          if (read.firstPage) startJoin?.(header);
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
            if (applied) {
              const closed = new Set(units.flatMap(unit => unit.facts.flatMap(fact => fact.disposition !== "pending" ? [fact.message_id] : [])));
              this.forget(id => closed.has(messageOf(id)));
            }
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
          const stopTransport = data.observePageTransport(event => {
            if (event !== "unavailable") return;
            watch?.close(); watch = undefined;
            identity = undefined;
            join.close();
          });
          return { close: () => { startJoin = undefined; stopTransport(); watch?.close(); join.close(); legacy.close(); } };
        }, async (cursor, cancel) => {
          const next = cursor === undefined ? undefined : JSON.parse(cursor) as Cursor;
          const controller = new AbortController();
          const off = cancel.add(() => controller.abort());
          try {
            const reply = object(await this.request("questions", { cursor: next?.cursor }, controller.signal));
            if (cancel.cancelled || this.binding.peek() !== binding) return unavailable("cancelled");
            if (reply?.owner !== data.ownerContext.endpoint) return unavailable();
            if (reply.state === "sign_in_needed" || reply.state === "read_only") {
              batch(() => {
                this.refused(data.ownerContext.endpoint, reply.state === "read_only" ? "read_only" : "sign_in_needed");
              });
              return unavailable("cancelled");
            }
            const loaded = reply.state === "ready" ? decode(reply.result, next) : undefined;
            if (!loaded) return unavailable();
            if (!next && this.reload && this.reloadCopy) {
              const owner = data.ownerContext.endpoint, grant = loaded.header.grant;
              // A first page proves the grant even if a later continuation fails to publish any rows.
              if (!this.reloadCopy.isActive(copyScope({ owner, grant }))) this.reloadCopy.suspend();
              this.reload.copy.retireGrants(owner, grant);
            }
            return { ok: true, value: loaded };
          } finally { off(); }
        });
      });
    });
    // Coming back reads again if a question waits: the read decides it (Studio issue 602).
    if ([...this.actions.peek().values()].some(action => "waiting" in action)) this.binding.peek()?.pages.rereadKept();
    return () => {
      this.observing = false;
      stopWatch();
      stop();
      this.binding.peek()?.pages.cool();
    };
  }

  refresh(): void {
    const binding = this.binding.peek();
    if (!binding) { this.enable("recheck"); return; }
    // A Read only reply closed the questions run. An explicit check rebinds it to recheck the grant.
    if (this.access.peek()) this.readGeneration.value++;
    else void binding.pages.refresh();
  }
  more(): void { void this.binding.peek()?.pages.more(); }
  clearSelection(): void { this.focus.value = undefined; }

  pick(messageId: string): void {
    const question = this.visibleQuestion(undefined, messageId);
    if (!question || this.focus.peek() === key(question)) return;
    this.focus.value = key(question);
  }
  /** Keep the focused question's draft; false only when the bound refuses a new one, so the editor keeps what it had. */
  edit(text: string): boolean {
    const question = this.current.peek();
    return !!question && this.admit(key(question), text);
  }
  /** The one admission of a question's draft, typed or restored: empty text ends it; the bound refuses a new one. */
  private admit(id: string, text: string): boolean {
    const drafts = this.drafts.peek();
    if (text === "") { if (drafts.has(id)) this.drafts.value = new Map([...drafts].filter(([draft]) => draft !== id)); return true; }
    if (!drafts.has(id) && drafts.size >= HUMAN_RETAINED) return false;
    this.drafts.value = new Map(drafts).set(id, text);
    return true;
  }

  /** True only when the remote accepted the answer, also when its question closed before the reply. */
  async send(): Promise<boolean> {
    const question = this.current.peek(), scope = this.liveScope();
    if (!question || !scope || !this.canSend.peek()) return false;
    const { owner, grant, instance } = scope;
    const { epoch, thread_id, message_id } = question;
    const id = key(question), text = this.draft.peek();
    const pending = new AbortController();
    this.setAction(id, { sending: pending });
    const target = { grant, instance, epoch, thread_id, message_id, attempt: this.nonce() };
    // The press ends only by its own abort: a refusal, another grant, store or enrollment.
    const reply = object(await this.request("answer", { target, text }, pending.signal).catch(() => undefined));
    if (pending.signal.aborted) return false;
    const qualified = reply?.owner === owner ? reply : undefined;
    const value = qualified?.state === "ready" ? qualified.result : qualified?.state;
    const accepted = qualified?.state === "ready" && value === "answered";
    const action = this.actions.peek().get(id), closed = !!action && "closed" in action;
    if (!closed && qualified && (qualified.state === "not_applied" || qualified.state === "ready" && value === "not_applied")) {
      this.setAction(id, { failure: "not_applied" });
      return false;
    }
    batch(() => {
      // Without a definite refusal, keep the existing wait for a read begun after the reply (#602).
      this.setAction(id, closed ? undefined : { waiting: true });
      if (value === "read_only" || value === "sign_in_needed") this.refused(owner, value);
      else if (value === "grant_changed") {
        this.retireCopies(owner);
        this.retireScope();
        this.binding.peek()?.pages.reread();
      } else if (!closed) this.binding.peek()?.pages.rereadKept();
    });
    return accepted;
  }

  private setAction(id: string, action: Action | undefined): void {
    const actions = new Map(this.actions.peek());
    if (action) actions.set(id, action); else actions.delete(id);
    this.actions.value = actions;
  }
  private isSending(id: string): boolean { return "sending" in (this.actions.peek().get(id) ?? {}); }
  /** A read listed these waiting questions: they can be answered again, without a delivery claim. */
  private free(listed: (id: string) => boolean): void {
    const actions = this.actions.peek();
    if (![...actions].some(([id, action]) => "waiting" in action && listed(id))) return;
    this.actions.value = new Map([...actions].filter(([id, action]) => !("waiting" in action) || !listed(id)));
  }
  /** The remote said these questions are closed: their drafts, failures and the editor on them go. A send runs to its reply. */
  private forget(gone: (id: string) => boolean): void {
    const drafts = this.drafts.peek(), actions = this.actions.peek(), focus = this.focus.peek();
    if ([...drafts.keys()].some(gone)) this.drafts.value = new Map([...drafts].filter(([id]) => !gone(id)));
    if ([...actions.keys()].some(gone)) {
      this.actions.value = new Map([...actions].flatMap(([id, action]) => !gone(id) ? [[id, action] as const]
        : "sending" in action ? [[id, { ...action, closed: true as const }] as const] : []));
    }
    if (focus && gone(focus)) this.focus.value = undefined;
  }

  private liveScope(): Scope | undefined {
    const scope = this.scope.value;
    return scope && !this.access.value && scope.owner === this.owner.value && this.store() === scope.data ? scope : undefined;
  }

  private visibleQuestion(id?: string, messageId?: string): Question | undefined {
    const page = this.state.value, scope = this.liveScope();
    if (!scope || !page?.header || !sameScope(scope, page.header)) return;
    return page.items.find(row => id === undefined ? row.message_id === messageId : key(row) === id);
  }

  private retireCopies(owner: string): void {
    this.reloadCopy?.suspend();
    this.reload?.copy.retireGrants(owner);
  }

  private refused(owner: string, permission: "read_only" | "sign_in_needed"): void {
    this.retireCopies(owner);
    this.retire(permission);
    if (permission === "sign_in_needed") this.denyOwner(owner);
  }
  private retire(permission: "read_only" | "sign_in_needed"): void {
    this.access.value = permission;
    this.retireScope();
    this.binding.peek()?.pages.deny();
  }

  /** End send admission and feedback. Only enrollment retirement or question closure discards text. */
  private retireScope(): void {
    for (const action of this.actions.peek().values()) if ("sending" in action) action.sending.abort();
    batch(() => {
      this.scope.value = undefined;
      this.actions.value = new Map();
      this.focus.value = undefined;
    });
  }
}
