import { countFact } from "../system/components/StableValue";
import { EnrolledInbox } from "./EnrolledInbox";
import type { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { useEffect, useId, useLayoutEffect, useMemo } from "preact/hooks";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { errorMessage, statusLabel, type AppModel } from "../../../ui-core/src";
import { countFromCut, type CountCut, type CountEvidence } from "../../../ui-core/src/accepted-page";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import type { NamedInbox } from "../../../data/src/named-inbox";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { QuestionCard } from "../system/components/QuestionCard";
import { RequestParties } from "../system/components/RequestParties";
import { ListDivider } from "../system/components/ListDivider";
import { QuestionItem } from "../system/components/QuestionItem";

import { computed, useSignal } from "@preact/signals";
import type { ShownRows } from "../../../ui-core/src/threads";
import { useThreadRows } from "./thread-rows";
import { dispatchInboxAction, inboxAges, transitionInbox, type InboxIntent, type InboxState } from "./inbox-state";
import { ownerScope, peekOwnerScope } from "../../../ui-core/src/owner-connection";

function inboxFacts(model: AppModel, inbox: NamedInbox) {
  const pending = model.pending;
  const directory = inbox.names.state.value;
  const exact = pending.exact?.value;
  const target = exact && "item" in exact ? { ...exact.item, recipient: "human", sender: undefined } : undefined;
  return {
    exact, target, t: model.t.value, directory,
    human: {
      items: pending.items.value.map(item => ({ ...item, recipient: "human", sender: undefined })),
      loaded: pending.loaded?.value, loading: pending.loading?.value, error: pending.error?.value, canAct: pending.canAct.value,
      // The status bar's fact: whether the connection is lost is shown there, never repeated here (Studio issue 590).
      connected: model.connection.value === "connected",
      hasMore: pending.hasMore?.value, loadingMore: pending.loadingMore?.value, canRetry: !!pending.retry,
      // The same projection as the nav badge: the page cut, not the directory total (#308).
      count: model.pendingCount.value,
    },
    held: pending.held?.() ?? [], canRecover: !!pending.recover, canDiscard: !!pending.discard, canCancel: !!pending.cancel,
    groups: directory.items.filter(row => row.name !== "human").map(row => {
      const state = inbox.group(row.name)?.state.value;
      const items = (state?.items ?? []).map(item => ({ id: item.message_id, answerSchema: item.answer_schema, threadId: item.asked_by, question: item.excerpt, askedAt: item.created_at, recipient: row.name, sender: item.sender.label }));
      return { row, state, items };
    }),
  };
}

export type InboxViewState = Omit<ReturnType<typeof inboxFacts>, "exact" | "target"> & { target?: ReturnType<typeof inboxFacts>["target"] }
  & { local: InboxState; ages: ReadonlyMap<string, string>; rows: ShownRows };

export function runInboxAction(
  action: Parameters<typeof dispatchInboxAction>[1],
  sink: Parameters<typeof dispatchInboxAction>[0],
  read: () => InboxState,
  publish: (state: InboxState) => void,
  scope: () => { owner: NonNullable<InboxState["owner"]>; directory: string | undefined },
) {
  const before = read();
  const at = (state: InboxState, event: Parameters<typeof transitionInbox>[3]) => { const { owner, directory } = scope(); return transitionInbox(state, owner, directory, event); };
  const next = at(before, { type: "start", action });
  const request = next.request;
  if (!request || request === before.request) return;
  publish(next);
  const run = async () => {
    let result: Awaited<ReturnType<typeof dispatchInboxAction>>;
    try { result = await dispatchInboxAction(sink, request.action); }
    finally { publish(at(read(), { type: "result", request, result })); }
  };
  return run();
}

export function Inbox({ model, owners }: { model: AppModel; owners: OwnerSwitch | undefined }) {
  const inbox = useMemo(() => model.createNamedInbox(), [model]);
  useEffect(() => inbox.observe(), [inbox]);
  const local = useSignal<InboxState>({});
  const owner = ownerScope(model.data);
  const directory = model.data.ownerDataDir.value;
  const scope = () => ({ owner: peekOwnerScope(model.data), directory: model.data.ownerDataDir.peek() });
  const at = (state: InboxState, event: Parameters<typeof transitionInbox>[3]) => { const now = scope(); return transitionInbox(state, now.owner, now.directory, event); };
  const route = model.route.value;
  const requested = route.view === "inbox" ? route.messageId : undefined;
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
      case "pick":
        local.value = at(local.peek(), action);
        if (requested !== undefined) model.navigate({ view: "inbox" });
        return;
      case "moreHuman": await pending.more?.(); return;
      case "retryHuman": pending.retry?.(); return;
      case "moreRecipients": await inbox.names.more(); return;
      case "moreGroup": await inbox.group(action.name)?.more(); return;
      case "discard": pending.discard?.(action.id); local.value = at(local.peek(), action); return;
      default: return runInboxAction(action, pending, () => local.peek(), next => { local.value = next; }, scope);
    }
  };
  return <InboxView view={{ ...facts, local: current, ages, rows }} onIntent={action => void intent(action)}
    enrolled={owners && model.enrolledAnswers && { answers: model.enrolledAnswers, owners }} locale={model.lang.value} />;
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

export function InboxView({ view, onIntent, enrolled, locale }: { view: InboxViewState; onIntent(action: InboxIntent): void; enrolled?: { answers: EnrolledAnswers; owners: OwnerSwitch } | undefined; locale?: string }) {
  const { t, directory, human: pending, groups, held, rows, local, ages } = view;
  const failureId = useId();
  const visible = [...pending.items, ...groups.flatMap(group => group.items)];
  const current = local.current === undefined ? undefined : visible.find(item => item.id === local.current) ?? (view.target?.id === local.current ? view.target : undefined);
  const readOnly = current !== undefined && current.recipient !== "human";
  const busy = local.request !== undefined;
  // The rows of an owner that has not confirmed them, or of an unreachable one, are shown but not acted on (Studio issue 590).
  // A blocker shown elsewhere is referenced, never repeated, and nothing moves: a lost connection names the status bar's
  // connection status, a failed read names the list's failure (with its Retry), and a read in flight is the list's
  // aria-busy. Every blocked state is aria-disabled, so a focused action keeps the focus through a restart.
  const blocked = busy || !pending.canAct;
  const blockedReason = busy ? t("activity.actionPending") : undefined;
  const reading = !busy && !pending.canAct && pending.connected && !pending.error;
  const blockedBy = busy || pending.canAct ? undefined : !pending.connected ? CONNECTION_STATUS_ID : pending.error ? failureId : undefined;
  const failure = local.failure && { ...local.failure, message: t(local.failure.kind, { message: errorMessage(local.failure.error) }) };
  const threadTitle = (id: string | null, sender?: string) => id ? rows.get(id)?.summary.title : sender || t("inbox.unknownSender");
  const recovery = held.find(item => item.id === current?.id);
  const renderRow = (p: typeof visible[number]) => {
    const row = p.threadId && p.recipient === "human" ? rows.get(p.threadId) : undefined;
    const title = threadTitle(p.threadId, p.sender) || t("inbox.titleUnavailable");
    const pendingCount = countFact(row?.awaiting);
    return <QuestionItem locale={locale} key={p.id} title={title} count={pendingCount} age={ages.get(p.id)} question={p.question} current={p.id === current?.id} onClick={() => onIntent({ type: "pick", id: p.id })} />;
  };
  const { humanEmpty, allEmpty } = inboxEmptiness(pending.count, directory, groups);
  const showHumanSection = !humanEmpty;
  const showEmpty = !current && allEmpty && held.length === 0;
  return (
    <div class="inbox">
      <PageHeader title={t("view.inbox")} />
      <div class="qlist">
        {showEmpty ? <EmptyState role="empty.inbox" title={t("inbox.emptyTitle")} body={t("inbox.emptyBody")} /> : null}
        {!directory.loaded && directory.loading ? <p class="muted caption" role="status">{t("inbox.loadingRecipients")}</p> : null}
        {directory.error ? <p role="alert">{t(directory.loaded ? "inbox.refreshFailed" : "inbox.recipientsFailed")}</p> : null}
        {showHumanSection ? <div class="stack" role="region" aria-label={t("inbox.recipientYou")} aria-busy={reading || undefined}>
          <ListDivider locale={locale} label={t("inbox.recipientYou")} count={countFact(pending.count)} />
          {visible.filter(p => p.recipient === "human").map(renderRow)}
          {pending.loading && !pending.loaded && !pending.error ? <p class="muted caption" role="status">{t("inbox.loadingQuestions")}</p> : null}

          {pending.hasMore ? <Button variant="ghost" disabled={pending.loadingMore} reasonSlot disabledReason={t("inbox.loadingQuestions")} onClick={() => onIntent({ type: "moreHuman" })}>{t("inbox.more")}</Button> : null}
        </div> : null}
        {pending.error ? <Notice tone="bad" actions={pending.canRetry ? <Button variant="ghost" onClick={() => onIntent({ type: "retryHuman" })}>{t("action.retry")}</Button> : undefined}>
          <span id={failureId}>{t(pending.loaded ? "inbox.refreshFailed" : "inbox.questionsFailed")} {!pending.loaded ? errorMessage(pending.error) : null}</span>
        </Notice> : null}
        {!showEmpty ? groups.map(({ row, state, items }) => <div class="stack" key={row.name} role="region" aria-label={row.name}>
          <ListDivider locale={locale} label={row.name} count={countFact(row.pending)} />
          {items.map(renderRow)}
          {!state?.loaded && state?.loading && !state.error ? <p class="muted caption" role="status">{t("inbox.loadingQuestions")}</p> : null}
          {state?.error ? <p role="alert">{t(state.loaded ? "inbox.refreshFailed" : "inbox.questionsFailed")}</p> : null}
          {state?.cursor !== undefined ? <Button variant="ghost" disabled={state.loadingMore} reasonSlot disabledReason={t("inbox.loadingQuestions")} onClick={() => onIntent({ type: "moreGroup", name: row.name })}>{t("inbox.more")}</Button> : null}
        </div>) : null}
        {directory.cursor !== undefined ? <Button variant="ghost" disabled={directory.loadingMore} reasonSlot disabledReason={t("inbox.loadingRecipients")} onClick={() => onIntent({ type: "moreRecipients" })}>{t("inbox.moreRecipients")}</Button> : null}
        {enrolled && <EnrolledInbox answers={enrolled.answers} owners={enrolled.owners} lang={locale ?? "en"} t={t} />}
      </div>
      <div class="qdetail">
        {local.targetStatus ? <p role="status" class="caption muted">{t(({
          loading: "common.loading", failed: "inbox.questionsFailed", partial: "panel.partial", unavailable: "panel.requestUnavailable",
        } as const)[local.targetStatus])}</p> : null}
        {held.map(item => <Notice key={`held-${item.id}`} tone="wait" actions={<>
          {item.choice && view.canRecover ? <Button variant="warn" disabled={busy} reasonSlot disabledReason={t("inbox.recovering")} onClick={() => onIntent({ type: "recover", id: item.id, withdraw: item.action === "withdraw" })}>{item.choice === "check" ? t("composer.checkReceipt") : t("branches.tryAgain")}</Button> : null}
          {item.discardable && view.canDiscard ? <Button variant="ghost" disabled={busy} reasonSlot disabledReason={t("inbox.recovering")} onClick={() => onIntent({ type: "discard", id: item.id })}>{t("composer.discard")}</Button> : null}
        </>}>
          <div>{item.question}</div>
          <div>{item.action === "withdraw" ? t("work.cancel") : item.action === "decline" ? t("inbox.decline") : t("inbox.answer")}</div>
          {item.text !== undefined ? <div>{item.text}</div> : null}
          {failure?.id === item.id ? <div role="alert">{failure.message}</div> : null}
        </Notice>)}
        {current && !recovery ? (
          <QuestionCard
            key={current.id}
            id={current.id}
            heading={<RequestParties t={t} from={current.threadId ? { kind: "thread", id: current.threadId, title: threadTitle(current.threadId) } : { kind: "name", name: current.sender || t("inbox.unknownSender") }} to={{ kind: "name", name: current.recipient }} />}
            label={readOnly ? undefined : t("inbox.waitingLabel")}
            waitingWord={readOnly ? undefined : statusLabel(t, "awaiting")}
            readOnlyNote={readOnly ? t("inbox.answeredOutside") : undefined}
            question={current.question}
            typed={current.answerSchema ? { schema: current.answerSchema, t, field: failure?.id === current.id ? failure.field : undefined } : undefined}
            answerLabel={t("inbox.answer")}
            submitLabel={t("inbox.answerResume")}
            error={failure?.id === current.id ? failure.message : undefined}
            busy={blocked} disabledReason={blockedReason} blockedBy={blockedBy} reasonSlot emptyReason={t("inbox.answerEmpty")}
            onAnswer={(text) => onIntent({ type: "answer", id: current.id, input: text })}
            extra={!readOnly && view.canCancel ? <Button variant="ghost" aria-disabled={blocked || undefined} reasonSlot disabledReason={blockedReason} blockedBy={blockedBy} onClick={() => onIntent({ type: "cancel", id: current.id })}>{t("work.cancel")}</Button> : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}
