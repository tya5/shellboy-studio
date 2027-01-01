import { displayThreadTitle } from "../../../ui-core/src/threads";
import { QuestionBody, useChoicePictures, useQuestionBody } from "./question-body";
import { ConversationImageViewer } from "./ConversationImageViewer";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { EnrolledRoute, InboxOpener, InboxRow as EntryRow } from "../../../ui-core/src/route";
import { useInboxTurns, type InboxList } from "./inbox-alone";
import { SidePanelBack } from "./SidePanelBinding";
import { countFact } from "../system/components/StableValue";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { ownerStateView } from "../system/components/StatusMark";
import { formatAge } from "../../../ui-core/src/format";
import type { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MutableRef } from "preact/hooks";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { ACTION_PENDING, HELD, READY, type ControlState } from "../system/connection-status";
import { statusLabel, type AppModel, type DesignContext } from "../../../ui-core/src";
import { readFailed, panelPageState, countFromCut, type CountCut, type CountEvidence } from "../../../ui-core/src/accepted-page";
import { LoadingRows } from "../system/components/LoadingRows";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import type { NamedInbox } from "../../../data/src/named-inbox";
import { questionActable, type QuestionAction, type QuestionDraft } from "../../../data/src/human-inbox";
import { pageContinuationBlock } from "../../../data/src/page-run";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { QuestionCard } from "../system/components/QuestionCard";
import { RequestParties } from "../system/components/RequestParties";
import { ListDivider } from "../system/components/ListDivider";
import { QuestionItem } from "../system/components/QuestionItem";

import { computed, useSignal } from "@preact/signals";
import type { ShownRows } from "../../../ui-core/src/threads";
import { useThreadRows } from "./thread-rows";
import { dispatchInboxAction, inboxAges, nextHumanQuestion, rowStatus, transitionInbox, type InboxIntent, type InboxState } from "./inbox-state";
import { ownerScope, peekOwnerScope } from "../../../ui-core/src/owner-connection";
import { answerErrorPointer } from "../../../data/src/typed-answer";
import { openFailureKey } from "../../../ui-core/src/reply-failure";

// Show more keeps its place over a loss: a lost connection names the status bar's connection status, a failed read names
// that failure. Its caption shows only while the person's own Show more runs; a reread blocks it with no caption, so
// nothing below moves (Studio issue 602).
function MoreButton({ block, more, busyReason, failureId, unavailableBy = CONNECTION_STATUS_ID, onClick, children }: { block: "unavailable" | "busy" | "failed" | undefined; more: boolean | undefined; busyReason: string; failureId?: string; unavailableBy?: string; onClick(): void; children: string }) {
  // Its own page read runs: only dimmed, the words its description. A background reread keeps it focusable and says
  // nothing; a failed list or a lost connection names where that is shown (Studio issues 602, 624).
  const state: ControlState = block === "busy" ? more ? { kind: "running", words: busyReason } : HELD
    : block === "failed" ? { kind: "unavailable", by: failureId } : block === "unavailable" ? { kind: "unavailable", by: unavailableBy } : READY;
  return <Button variant="list-action" reasonSlot state={state} onClick={onClick}>{children}</Button>;
}

function inboxFacts(model: AppModel, inbox: NamedInbox) {
  const pending = model.pending;
  const directory = inbox.names.state.value;
  const exact = pending.exact?.value;
  const target = exact && "item" in exact ? { ...exact.item, recipient: "human" } : undefined;
  return {
    exact, target, t: model.t.value, directory,
    human: {
      items: pending.items.value.map(item => ({ ...item, recipient: "human" })),
      confirmed: pending.confirmed?.value, loaded: pending.loaded?.value, loading: pending.loading?.value, error: pending.error?.value, canAct: pending.canAct.value,
      // The status bar's fact: whether the connection is lost is shown there, never repeated here (Studio issue 590).
      connected: model.connection.value === "connected",
      hasMore: pending.hasMore?.value, moreBlocked: pending.moreBlocked?.value, loadingMore: pending.loadingMore?.value, canRetry: !!pending.retry,
      // The same projection as the nav badge: the page cut, not the directory total (#308).
      count: model.pendingCount.value,
    },
    drafts: pending.drafts?.value ?? new Map<string, QuestionDraft>(), actions: pending.actions?.value ?? new Map<string, QuestionAction>(),
    editDraft: pending.editDraft?.bind(pending), canRetryHandoff: !!pending.retryHandoff, canCancel: !!pending.cancel,
    groups: directory.items.filter(row => row.name !== "human").map(row => {
      const state = inbox.group(row.name)?.state.value;
      const items = (state?.items ?? []).map(item => ({ id: item.message_id, answerSchema: item.answer_schema, threadId: item.thread_id, question: item.excerpt, askedAt: item.created_at, recipient: row.name, sender: item.sender }));
      return { row, state, items };
    }),
  };
}

export type InboxViewState = Omit<ReturnType<typeof inboxFacts>, "exact" | "target"> & { exact?: ReturnType<typeof inboxFacts>["exact"]; target?: ReturnType<typeof inboxFacts>["target"] }
  & { local: InboxState; ages: ReadonlyMap<string, string>; rows: ShownRows };

/** The question the shown history entry names, and the ways to and from it. */
export type InboxEntry = {
  /** Phone width: a question and the list take turns. */
  narrow: boolean;
  question: string | undefined; row: EntryRow | undefined; fromList: InboxOpener | undefined; visit: object | undefined; directory: string | undefined;
  /** The visit whose own answer or withdrawal was accepted. */
  answered: { current: object | undefined };
  next(id: string, replace: boolean): void; leave(): void; clear(): void;
};

export function Inbox({ model, narrow = false, owners, context, nextQuestion }: { model: AppModel; narrow?: boolean; owners: OwnerSwitch | undefined; context?: DesignContext; nextQuestion?: MutableRef<(() => boolean) | undefined> }) {
  const inbox = useMemo(() => model.createNamedInbox(), [model]);
  useEffect(() => inbox.observe(), [inbox]);
  const local = useSignal<InboxState>({});
  const owner = ownerScope(model.data);
  const directory = model.data.ownerDataDir.value;
  const scope = () => ({ owner: peekOwnerScope(model.data), directory: model.data.ownerDataDir.peek() });
  const at = (state: InboxState, event: Parameters<typeof transitionInbox>[3]) => { const now = scope(); return transitionInbox(state, now.owner, now.directory, event); };
  const route = model.route.value;
  const requested = route.view === "inbox" ? route.messageId : undefined;
  const row = route.view === "inbox" ? route.inboxRow : undefined;
  const alone = narrow && (requested ?? row) !== undefined;
  const answered = useRef<object>();
  /**
   * The person's own accepted answer or withdrawal leaves its question, only while the visit it was sent from still shows.
   * The press decides that it leaves: a question that stood alone. The width when the outcome arrives decides nothing.
   */
  const follow = async (sent: Promise<boolean>, same: () => boolean = () => true) => {
    if (!alone) return;
    const visit = model.visit.peek();
    if (!await sent || !same() || model.visit.peek() !== visit) return;
    answered.current = visit;
    model.leaveInboxQuestion();
  };
  const facts = inboxFacts(model, inbox);
  const visible = [...facts.human.items, ...facts.groups.flatMap(group => group.items)];
  // HumanInbox and NamedInbox hold the asking Threads' rows; the Inbox reads the ones it shows (Studio issue 612).
  const rows = useThreadRows(model.data, [...new Set([...visible, ...(facts.target ? [facts.target] : [])].flatMap(item => item.threadId ?? []))], false);
  const { human, exact } = facts;
  const target = requested === undefined ? undefined : {
    id: requested,
    humanIds: [...human.items.map(item => item.id), ...(facts.target ? [facts.target.id] : [])],
    status: exact?.id === requested && "status" in exact ? exact.status : human.error ? "failed" : !human.loaded ? "loading"
      : human.count?.exact ? "unavailable" : "partial",
  } as const;
  const snapshot = { type: "visible", ids: visible.map(item => item.id), target } as const;
  const current = transitionInbox(local.value, owner, directory, snapshot);
  useLayoutEffect(() => { local.value = at(local.peek(), snapshot); }, [model, owner, directory, current.current, current.targetStatus]);
  const ages = useMemo(() => {
    let published = new Map<string, string>();
    return computed(() => {
      const now = model.now.value;
      const next = inboxAges(visible, now);
      if (next.size !== published.size || [...next].some(([id, age]) => published.get(id) !== age)) published = next;
      return published;
    });
  }, [model, visible]).value;
  const intent = async (action: InboxIntent) => {
    const pending = model.pending;
    switch (action.type) {
      case "clearTarget": model.navigate({ view: "inbox" }); return;
      case "pick":
        local.value = at(local.peek(), action);
        if (narrow) {
          if ((requested ?? row?.messageId) === action.id) return;
          if (action.recipient === undefined || action.recipient === "human") model.openInboxQuestion(action.id, { list: "human", id: action.id });
          else model.navigate({ view: "inbox", inboxRow: { messageId: action.id, recipient: action.recipient, directory }, fromList: { list: action.recipient, id: action.id } });
        } else if (requested !== undefined || row) model.navigate({ view: "inbox" });
        return;
      case "openEnrolled": model.navigate({ view: "inbox", inboxRow: action.row, fromList: { list: action.row.endpoint, id: action.row.messageId } }); return;
      case "moreHuman": await pending.more?.(); return;
      case "retryHuman": pending.retry?.(); return;
      case "retryHandoff": pending.retryHandoff?.(); return;
      case "retryRecipients": await (inbox.names.state.peek().loaded ? inbox.names.refreshPrefix() : inbox.names.refresh()); return;
      case "retryGroup": { const run = inbox.group(action.name); if (run) await (run.state.peek().loaded ? run.refreshPrefix() : run.refresh()); return; }
      case "moreRecipients": await inbox.names.more(); return;
      case "moreGroup": await inbox.group(action.name)?.more(); return;
      default: {
        const sent = dispatchInboxAction(pending, action);
        const from = peekOwnerScope(model.data);
        if (sent) await follow(sent.then(out => out.ok), () => peekOwnerScope(model.data) === from);
      }
    }
  };
  const entry: InboxEntry = { narrow, question: requested, row, fromList: route.view === "inbox" ? route.fromList : undefined, visit: model.visit.value, directory, answered,
    next: (id, replace) => replace ? model.openInboxQuestion(id, route.view === "inbox" ? route.fromList : undefined, "replace") : model.openInboxQuestion(id, { list: "human", id }),
    leave: () => model.leaveInboxQuestion(), clear: () => model.navigate({ view: "inbox" }, "replace") };
  return <InboxView model={model} context={context} nextQuestion={nextQuestion} entry={entry} view={{ ...facts, local: current, ages, rows }} onIntent={action => void intent(action)}
    enrolled={owners && model.enrolledAnswers && { answers: model.enrolledAnswers, owners, now: model.now.value, open: route => model.navigate(route), sent: accepted => void follow(accepted) }} locale={model.lang.value} />;
}

const exactZero = (count: CountEvidence) => count?.exact === true && count.count === 0;

/**
 * Inbox emptiness is an exact zero, which only a complete empty cut gives (Section README: counts; screens/README,
 * read-backed empty lines): a refresh or a failed reread cannot take a published empty back. `human` is the
 * You count (the nav badge's projection, #308); the directory needs only its complete cut.
 */
export function inboxEmptiness(human: CountEvidence, directory: CountCut & { readonly items: readonly unknown[] },
  groups: readonly { readonly state: CountCut; readonly items: readonly unknown[] }[]) {
  const humanEmpty = exactZero(human);
  return { humanEmpty, allEmpty: humanEmpty && countFromCut(directory, directory.items.length)?.exact === true
    && groups.every(({ state, items }) => exactZero(countFromCut(state, items.length))) };
}

type EnrolledInput = { answers: EnrolledAnswers; owners: OwnerSwitch; now?: number; open(route: EnrolledRoute): void; /** An answer is on its way; the value says whether it was accepted. */ sent?(accepted: Promise<boolean>): void };
type InboxRow = { id: string; title: string; question: string; count?: ReturnType<typeof countFact>; age?: string; current: boolean; blockedBy?: string; pick(): void };

function useEnrolledQuestions(source: EnrolledInput | undefined, t: AppModel["t"]["value"], locale: string, asked: Extract<EntryRow, { endpoint: string }> | undefined, narrow: boolean) {
  const [fold, setFold] = useState(asked?.endpoint);
  useLayoutEffect(() => { if (asked) setFold(asked.endpoint); }, [asked?.endpoint, asked?.messageId]);
  const answers = source?.answers;
  const endpoint = answers?.owner.value;
  const open = endpoint !== undefined && (fold === endpoint || narrow && asked?.endpoint === endpoint);
  const markId = useId();
  useEffect(() => open ? answers?.observe() : undefined, [answers, endpoint, open]);
  if (!source || !answers || !endpoint) return undefined;
  const owner = new URL(endpoint).host, ja = locale === "ja";
  const page = answers.state.value, permission = answers.permission.value;
  const mark = source.owners.state.value ?? (permission === "sign_in_needed" ? "sign_in_needed"
    : open && page?.unavailable && (page.loaded || page.error) ? "unavailable" : undefined); // Before its first answer nothing has failed.
  const blockedBy = mark ? markId : undefined;
  const titleOf = (id: string) => permission ? undefined : source.owners.listedQuestionTitle(endpoint, id, t);
  const picked = open && !permission ? answers.current.value : undefined;
  const count = answers.count.value;
  const reason = !answers.running.value && !blockedBy && answers.tooLong.value ? t("inbox.answerTooLong") : undefined;
  const state: ControlState = answers.running.value ? { kind: "running", words: t(ACTION_PENDING) } : blockedBy ? { kind: "unavailable", by: blockedBy } : !answers.canSend.value && !!answers.draft.value.trim() && !reason ? HELD : READY;
  return {
    endpoint, grant: page?.header?.grant, failed: !!permission || !!mark, page, openConversation: source.open, label: ja ? `${owner} の受信箱` : `Inbox on ${owner}`, open,
    fold: () => setFold(open ? undefined : endpoint), ownerState: ownerStateView(mark, t, markId),
    count: count && countFact({ count: count.value, exact: count.exact }), loading: open && !page?.loaded && !!page?.loading,
    refresh: { label: ja ? "更新" : "Refresh", state: page?.refreshing ? { kind: "running" as const, words: t("common.loadingRows") } : page?.loading ? HELD : undefined, run: () => answers.refresh() },
    permission, empty: !permission && panelPageState(page, false) === "empty",
    rows: (open && !permission ? page?.items ?? [] : []).map(row => ({ id: row.message_id, title: titleOf(row.thread_id) ?? t("inbox.titleUnavailable"), question: row.excerpt,
      age: source.now === undefined ? undefined : formatAge(row.created_at, source.now), blockedBy, pick: () => answers.pick(row.message_id) })),
    more: open && !permission && page?.cursor !== undefined ? { block: mark ? "unavailable" as const : pageContinuationBlock(page), busy: page.loadingMore, run: () => answers.more() } : undefined,
    clearSelection: () => answers.clearSelection(), markId, picked, detailKey: picked && JSON.stringify([endpoint, page?.header?.grant, picked.thread_id, picked.message_id]),
    title: picked && titleOf(picked.thread_id), state, reason, failure: answers.failure.value && t("inbox.answerNotAccepted"),
    readOnlyNote: ja ? `${owner} で回答してください` : `Answer this question on ${owner}.`,
    pick: (id: string) => answers.pick(id),
    send: () => { const accepted = answers.send(); if (source.sent) source.sent(accepted); }, draft: answers.draft.value,
    edit: (next: QuestionDraft | undefined) => answers.edit(next && "text" in next ? next.text : ""),
  };
}

export function InboxView({ model, context, view, onIntent, enrolled, locale, nextQuestion, entry }: { entry?: InboxEntry; model?: AppModel; context?: DesignContext | undefined; nextQuestion?: MutableRef<(() => boolean) | undefined> | undefined; view: InboxViewState; onIntent(action: InboxIntent): void; enrolled?: EnrolledInput | undefined; locale?: string }) {
  const { t, directory, human: pending, groups, rows, local, ages } = view;
  const narrow = !!entry?.narrow, asked = entry?.row;
  const askedPeer = asked && "endpoint" in asked ? asked : undefined, askedName = asked && "recipient" in asked ? asked : undefined;
  const peer = useEnrolledQuestions(enrolled, t, locale ?? "en", askedPeer, narrow);
  const failureId = useId();
  const handoffFailureId = useId();
  const visible = [...pending.items, ...groups.flatMap(group => group.items)];
  const localQuestion = visible.find(item => item.id === local.current);
  // The question the entry names by its row. In another data directory, or under another endpoint or grant, it names nothing.
  const seenIn = useRef<object>();
  const seen = !!entry?.visit && seenIn.current === entry.visit;
  const namedList = askedName && groups.find(group => group.row.name === askedName.recipient);
  const namedFrom = namedList ? namedList.state : directory;
  const namedQuestion = askedName && namedList?.items.find(item => item.id === askedName.messageId);
  const peerQuestion = askedPeer && peer?.picked?.message_id === askedPeer.messageId ? peer.picked : undefined;
  const rowState = askedName ? entry?.directory !== undefined && askedName.directory !== entry.directory ? "absent"
      : rowStatus(namedFrom, readFailed(namedFrom?.error), !!namedQuestion, seen)
    : !askedPeer ? undefined
    : enrolled && enrolled.owners.remote.value === undefined ? "loading"
    : peer?.endpoint !== askedPeer.endpoint || peer.grant !== undefined && peer.grant !== askedPeer.grant ? "absent"
    : !peerQuestion && peer.rows.some(row => row.id === askedPeer.messageId) ? "loading" // The effect below picks it.
    : rowStatus(peer.page, peer.failed, !!peerQuestion, seen);
  useLayoutEffect(() => {
    if (rowState === "shown") seenIn.current = entry?.visit;
    else if (rowState === "absent") entry?.clear();
    if (askedPeer && !peerQuestion && rowState !== "absent") peer?.pick(askedPeer.messageId);
  });
  const named = entry?.question !== undefined || rowState !== undefined && rowState !== "absent";
  const alone = narrow && named;
  const detail = narrow && !alone ? { kind: "local" as const, question: undefined }
    : view.target && view.target.id === local.current ? { kind: "local" as const, question: view.target }
    : local.targetStatus ? { kind: "targetStatus" as const, status: local.targetStatus }
    : rowState === "shown" ? peerQuestion ? { kind: "enrolled" as const, question: peerQuestion } : { kind: "local" as const, question: namedQuestion }
    : rowState && rowState !== "absent" ? { kind: "targetStatus" as const, status: rowState }
    : peer?.picked ? { kind: "enrolled" as const, question: peer.picked }
    : { kind: "local" as const, question: localQuestion };
  const wanted = detail.kind === "local" ? detail.question : undefined;
  const scope = model && ownerScope(model.data);
  const [shown, setShown] = useState<{ scope: typeof scope; id: string }>();
  const previous = wanted && shown?.scope === scope && shown?.id !== wanted.id && shown
    ? visible.find(item => item.id === shown.id) : undefined;
  const request = useQuestionBody(model, wanted?.id, wanted?.threadId, shown?.scope === scope ? shown?.id : undefined, wanted?.recipient === "human" ? wanted.answerSchema : undefined);
  const holding = !narrow && previous !== undefined && !request.ready && view.target?.id !== wanted?.id;
  const current = holding ? previous : wanted;
  useLayoutEffect(() => {
    if (!current) { if (shown) setShown(undefined); }
    else if (shown?.id !== current.id || shown.scope !== scope) setShown({ scope, id: current.id });
  }, [current?.id, scope, shown]);
  const enrolledDetail = detail.kind === "enrolled" ? detail.question : undefined;
  const readOnly = current !== undefined && current.recipient !== "human";
  const pictures = useChoicePictures(model, request, readOnly ? undefined : current?.id, current?.threadId);
  // A question's send in flight, and its wait for the next read after the reply, block its actions but never its
  // editing (Studio issue 602).
  const action = current ? view.actions.get(current.id) : undefined;
  // The rows of an owner that has not confirmed them, or of an unreachable one, are shown but not acted on (Studio issue 590).
  // A blocker shown elsewhere is referenced, never repeated, and nothing moves: a lost connection names the status bar's
  // connection status, a failed read names the list's failure (with its Retry), and a read in flight is the list's
  // aria-busy. Every blocked state is aria-disabled, so a focused action keeps the focus through a restart.
  // The handed-off question adds its own confirmation, read and failure; they block that question only (Studio issue 602).
  // A waiting question names "current action" only while the press or the read that decides it runs; otherwise the true
  // reason: the connection, the list's failure, then the question's own failure.
  const exact = view.exact && "item" in view.exact ? view.exact : undefined;
  const actable = (id: string) => questionActable(pending.canAct, exact, id);
  const handoff = exact && exact.id === current?.id ? exact : undefined;
  const running = !!action?.sending || !!action?.waiting && (!!pending.loading || !!handoff?.reading);
  const blockerOf = (id: string) => running || actable(id) && !action?.waiting ? undefined : !pending.connected ? CONNECTION_STATUS_ID
    : pending.error ? failureId : !pending.canAct ? undefined : exact?.error ? handoffFailureId : undefined;
  const blocked = running || !!action?.waiting || !current || !actable(current.id);
  const blockedBy = current ? blockerOf(current.id) : undefined;
  // The running action only dims the card's buttons; its words are their description (Studio issue 624). Waiting for the
  // read that decides the question keeps them focusable with nothing to say.
  const cardState: ControlState = running ? { kind: "running", words: t(ACTION_PENDING) } : blockedBy ? { kind: "unavailable", by: blockedBy } : blocked ? HELD : READY;
  const reading = !running && !pending.canAct && pending.connected && !pending.error;
  // The failure of the last press shows once its wait ends with the question open; a typed answer's field error stays at its
  // field with Core's words (Studio issue 625).
  const failed = action?.failure && !action.waiting ? action.failure : undefined;
  const field = failed && answerErrorPointer(failed.error);
  const failure = failed && { message: field ? refusalWords(t, failed.action === "withdraw" ? "message.cancel" : "message.reply", failed.error) : t(openFailureKey(failed.action === "withdraw" ? "withdraw" : "answer", failed.error)), field };
  const threadTitle = (id: string | null | undefined, sender?: string) => id ? displayThreadTitle(t, rows.get(id)?.summary) : sender || t("inbox.unknownSender");
  // Each list's rows by name; a recipient can never be "human", so it names the You list.
  const lists: InboxList[] = [{ key: "human", ids: pending.items.map(item => item.id) }, ...groups.map(group => ({ key: group.row.name, ids: group.items.map(item => item.id) })),
    ...peer ? [{ key: peer.endpoint, ids: peer.rows.map(row => row.id) }] : []];
  const page = useRef<HTMLDivElement>(null);
  const openRow = entry?.question !== undefined ? { list: "human", id: entry.question } : askedName ? { list: askedName.recipient, id: askedName.messageId }
    : askedPeer && { list: askedPeer.endpoint, id: askedPeer.messageId };
  const from = useRef<InboxOpener>();
  const turns = useInboxTurns({ root: page, narrow, open: named ? openRow : undefined, visit: entry?.visit, lists, returnsTo: visit => visit && entry!.answered.current === visit ? "place" : from.current });
  useLayoutEffect(() => { from.current = named ? entry?.fromList : undefined; });
  const widened = useRef(false);
  useLayoutEffect(() => { widened.current = !!entry && !narrow; });
  const pick = (id: string, recipient: string) => { peer?.clearSelection(); onIntent({ type: "pick", id, recipient }); };
  useLayoutEffect(() => {
    if (!nextQuestion) return;
    nextQuestion.current = () => {
      const id = nextHumanQuestion(pending.confirmed, pending.items, narrow ? entry?.question : current?.id);
      if (!id) return false;
      if (narrow) { peer?.clearSelection(); entry!.next(id, alone); return true; }
      pick(id, "human");
      turns.focusRow("human", id);
      return true;
    };
    return () => { nextQuestion.current = undefined; };
  });
  const questionRow = (list: string, row: InboxRow) => <QuestionItem locale={locale} key={row.id} title={row.title} count={row.count} age={row.age} question={row.question} current={!narrow && row.current} blockedBy={row.blockedBy} buttonRef={turns.register(list, row.id)} onClick={row.pick} />;
  const renderRow = (p: typeof visible[number]) => {
    const row = p.threadId && p.recipient === "human" ? rows.get(p.threadId) : undefined;
    const title = threadTitle(p.sender && p.sender.kind !== "model" ? undefined : p.sender?.thread_id ?? p.threadId, p.sender?.label) || t("inbox.titleUnavailable");
    const pendingCount = countFact(row?.awaiting);
    return questionRow(p.recipient, { id: p.id, title, count: pendingCount, age: ages.get(p.id), question: p.question, current: p.id === current?.id, pick: () => pick(p.id, p.recipient) });
  };
  const { humanEmpty, allEmpty } = inboxEmptiness(pending.count, directory, groups);
  const showHumanSection = !humanEmpty || readFailed(pending.error);
  // This message speaks for the entire Inbox, not for one owner group.
  const showEmpty = !peer && !view.target && !localQuestion && allEmpty;
  const retryState = (busy: boolean | undefined, label: string): ControlState => !pending.connected
    ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : busy ? { kind: "running", words: label } : READY;
  const failureMessage = (subject: string, loaded?: boolean) => t(loaded ? "section.namedStale" : "section.namedFailure", { subject });
  // What a list says of its own read, the same beside its rows and on the screen of one of its questions.
  const directoryState = <>
    {!directory.loaded && directory.loading && !readFailed(directory.error) ? <LoadingRows rows={1} label={t("inbox.loadingRecipients")} /> : null}
    {readFailed(directory.error) ? <Notice tone="bad" actions={<Button variant="retry" state={retryState(directory.loading || directory.refreshing, t("inbox.loadingRecipients"))} onClick={() => onIntent({ type: "retryRecipients" })}>{t("action.retry")}</Button>}>
      {failureMessage(t("inbox.readRecipients"), directory.loaded)}</Notice> : null}
  </>;
  const humanFailure = readFailed(pending.error) ? <Notice tone="bad" actions={pending.canRetry ? <Button variant="retry"
    state={retryState(pending.loading || pending.moreBlocked === "busy", t("inbox.loadingQuestions"))} onClick={() => onIntent({ type: "retryHuman" })}>{t("action.retry")}</Button> : undefined}>
    <span id={failureId}>{!pending.loaded && pending.error ? refusalWords(t, "read", pending.error) : failureMessage(t("inbox.readQuestions"), pending.loaded)}</span>
  </Notice> : null;
  const groupState = ({ row, state }: typeof groups[number]) => <>
    {!state?.loaded && state?.loading && !state.error ? <LoadingRows rows={1} label={t("inbox.loadingQuestions")} /> : null}
    {state && readFailed(state.error) ? <Notice tone="bad" actions={<Button variant="retry" state={retryState(state.loading || state.refreshing, t("inbox.loadingQuestions"))} onClick={() => onIntent({ type: "retryGroup", name: row.name })}>{t("action.retry")}</Button>}>
      {failureMessage(t("inbox.readQuestions"), state.loaded)}</Notice> : null}
  </>;
  const peerFailure = peer?.failed ? <Notice {...peer.ownerState ? { tone: "bad" as const } : { icon: "status.readOnly" as const }} title={peer.label}
    actions={<Button variant="retry" state={peer.refresh.state} onClick={peer.refresh.run}>{t("action.retry")}</Button>}>
    <span id={peer.markId}>{peer.ownerState?.label ?? t("owners.readOnly")}</span>
  </Notice> : null;
  // The failure of the open question's list, with its Retry: it follows the question, so the question never moves.
  const listFailure = !alone ? null : entry?.question !== undefined ? humanFailure
    : askedPeer ? peerFailure
    : rowState === "failed" ? namedList ? groupState(namedList) : directoryState : null;
  // Each list's own continuation, in the list and where a question alone needs the rest of it.
  const humanMore = pending.hasMore ? <MoreButton block={pending.moreBlocked} more={pending.loadingMore} busyReason={t("inbox.loadingQuestions")} failureId={failureId} onClick={() => onIntent({ type: "moreHuman" })}>{t("inbox.more")}</MoreButton> : null;
  const groupMore = ({ row, state }: typeof groups[number]) => state?.cursor !== undefined ? <MoreButton block={pageContinuationBlock(state)} more={state.loadingMore} busyReason={t("inbox.loadingQuestions")} onClick={() => onIntent({ type: "moreGroup", name: row.name })}>{t("inbox.more")}</MoreButton> : null;
  const directoryMore = directory.cursor !== undefined ? <MoreButton block={pageContinuationBlock(directory)} more={directory.loadingMore} busyReason={t("inbox.loadingRecipients")} onClick={() => onIntent({ type: "moreRecipients" })}>{t("inbox.moreRecipients")}</MoreButton> : null;
  const peerMore = peer?.more ? <MoreButton block={peer.more.block} more={peer.more.busy} busyReason={t("inbox.loadingQuestions")} unavailableBy={peer.markId} failureId={peer.markId} onClick={peer.more.run}>{t("inbox.more")}</MoreButton> : null;
  const listMore = !alone || detail.kind !== "targetStatus" || detail.status !== "partial" ? null
    : entry?.question !== undefined ? humanMore : askedPeer ? peerMore : namedList ? groupMore(namedList) : directoryMore;
  const inbox = (
    <div class="inbox" ref={page} {...turns.handlers}>
      {alone ? null : <PageHeader title={t("view.inbox")} />}
      {alone ? null : <div class="qlist">
        {showEmpty ? <EmptyState role="empty.inbox" title={t("inbox.emptyTitle")} body={t("inbox.emptyBody")} /> : null}
        {directoryState}
        {showHumanSection ? <div class="stack" role="region" aria-label={t("inbox.recipientYou")} aria-busy={reading || undefined}>
          <ListDivider flush locale={locale} label={t("inbox.recipientYou")} count={countFact(pending.count)} />
          {humanFailure}
          {pending.items.map(renderRow)}
          {pending.loading && !pending.loaded && !pending.error ? <LoadingRows rows={1} label={t("inbox.loadingQuestions")} /> : null}
          {humanMore}
        </div> : null}
        {!showEmpty ? groups.map(group => { const { row, items } = group; return <div class="stack" key={row.name} role="region" aria-label={row.name}>
          <ListDivider flush locale={locale} label={row.name} count={countFact(row.pending)} />
          {groupState(group)}
          {items.map(renderRow)}
          {groupMore(group)}
        </div>; }) : null}
        {directoryMore}
        {peer ? <ThreadGroup label={peer.label} locale={locale} verbatim count={peer.count} countLoading={peer.loading}
          lowerBoundLabel={value => t("org.bandCountMinimum", { value })}
          ownerState={peer.ownerState} refresh={peer.refresh} fold={{ open: peer.open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), onToggle: peer.fold }}>
          {peer.open && <div class="stack">
            {peer.permission === "read_only" ? <Notice icon="status.readOnly" title={t("owners.readOnly")} /> : null}
            {peer.loading ? <LoadingRows rows={1} label={t("inbox.loadingQuestions")} /> : null}
            {peer.empty ? <p role="status">{t("inbox.emptyTitle")}</p> : null}
            {peer.rows.map(row => questionRow(peer.endpoint, { ...row, current: enrolledDetail?.message_id === row.id,
              pick: () => {
                row.pick();
                if (narrow) { if (peer.grant !== undefined) onIntent({ type: "openEnrolled", row: { messageId: row.id, endpoint: peer.endpoint, grant: peer.grant } }); }
                else if (view.target || local.targetStatus || asked) onIntent({ type: "clearTarget" });
              } }))}
            {peerMore}
          </div>}
        </ThreadGroup> : null}
      </div>}
      {narrow && !alone ? null : <div class="qdetail">
        {alone ? <div class="panel-detail-head" key={JSON.stringify(openRow)}><SidePanelBack t={t} tabLabel={t("view.inbox")} arrived={!widened.current || !page.current?.contains(document.activeElement)} onBack={entry!.leave} /></div> : null}
        {detail.kind === "targetStatus" && !(detail.status === "failed" && listFailure) ? <p role="status" class="caption muted">{t(({
          loading: "common.loading", failed: "inbox.questionsFailed", partial: "panel.partial", unavailable: "panel.requestUnavailable",
        } as const)[detail.status])}</p> : null}
        {listMore}
        {peer && enrolledDetail ? <QuestionCard key={peer.detailKey} id={`enrolled-${enrolledDetail.message_id}`}
          heading={<RequestParties t={t} from={{ kind: "thread", id: enrolledDetail.thread_id, title: peer.title, destination: { route: { view: "enrolled", endpoint: peer.endpoint, threadId: enrolledDetail.thread_id }, open: peer.openConversation } }} to={{ kind: "name", name: "human" }} />}
          label={t("inbox.waitingLabel")} waitingWord={statusLabel(t, "awaiting")} question={enrolledDetail.excerpt}
          answerLabel={t("inbox.answer")} submitLabel={t("inbox.answerResume")} readOnlyNote={enrolledDetail.text_answer ? undefined : peer.readOnlyNote}
          draft={{ value: peer.draft ? { text: peer.draft } : undefined, edit: peer.edit, refused: t("inbox.draftCapacity") }}
          error={peer.failure} state={peer.state} reason={peer.reason} emptyReason={t("inbox.answerEmpty")} onAnswer={peer.send} /> : current ? (
          <QuestionCard
            key={current.id}
            id={current.id}
            heading={<RequestParties t={t} from={current.threadId && (!current.sender || current.sender.kind === "model") ? { kind: "thread", id: current.sender?.thread_id ?? current.threadId, title: threadTitle(current.sender?.thread_id ?? current.threadId) } : { kind: "name", name: current.sender?.label || t("inbox.unknownSender") }} to={{ kind: "name", name: current.recipient }} />}
            label={readOnly ? undefined : t("inbox.waitingLabel")}
            waitingWord={readOnly ? undefined : statusLabel(t, "awaiting")}
            readOnlyNote={readOnly ? t("inbox.answeredOutside") : undefined}
            question={model ? <QuestionBody model={model} excerpt={current.question} id={current.id} threadId={current.threadId} read={request} active={!holding} moved={pictures?.moved}
              sample={context && { context, chosen: local.picked === current.id || view.target?.id === current.id, choose: () => onIntent({ type: "pick", id: current.id, recipient: current.recipient }) }} /> : current.question}
            typed={current.answerSchema ? { schema: current.answerSchema, t, field: failure?.field, pictures } : undefined}
            answerLabel={t("inbox.answer")}
            submitLabel={t("inbox.answerResume")}
            error={failure?.message}
            draft={view.editDraft && !readOnly ? { value: view.drafts.get(current.id), edit: next => view.editDraft!(current.id, next), refused: t("inbox.draftCapacity") } : undefined}
            state={cardState} emptyReason={t("inbox.answerEmpty")} aria-busy={handoff?.reading || alone && !readOnly && reading}
            onAnswer={(text) => onIntent({ type: "answer", id: current.id, input: text })}
            extra={!readOnly && view.canCancel ? <Button variant="ghost" state={cardState} reasonSlot onClick={() => onIntent({ type: "cancel", id: current.id })}>{t("work.cancel")}</Button> : undefined}
          />
        ) : null}
        {handoff?.error ? <Notice tone="bad" actions={view.canRetryHandoff ? <Button variant="retry"
          state={retryState(handoff.reading, t("inbox.loadingQuestions"))} onClick={() => onIntent({ type: "retryHandoff" })}>{t("action.retry")}</Button> : undefined}>
          <span id={handoffFailureId}>{failureMessage(t("inbox.readQuestions"), true)}</span>
        </Notice> : null}
        {listFailure}
      </div>}
    </div>
  );
  return model ? <ConversationImageViewer model={model}>{inbox}</ConversationImageViewer> : inbox;
}
