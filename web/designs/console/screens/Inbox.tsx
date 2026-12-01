import { clockAge } from "./clock-display";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { errorMessage, formatCount, statusLabel, STATUS_KEYS, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { NamedInbox } from "../../../data/src/named-inbox";
import { Section } from "../system/components/Section";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { QuestionCard } from "../system/components/QuestionCard";
import { RequestParties } from "../system/components/RequestParties";
import { QuestionItem } from "../system/components/QuestionItem";
import { StatusMark } from "../system/components/StatusMark";

export function Inbox({ model }: { model: AppModel }) {
  const t = model.t.value;
  const items = model.pending.items.value;
  const counts = model.counts.value;
  const inbox = useMemo(() => new NamedInbox(model.data), [model]);
  useEffect(() => inbox.observe(), [inbox]);
  inbox.groupMembership.value;
  const directory = inbox.names.state.value;
  const human = directory.items.find(row => row.name === "human");
  const groups = directory.items.filter(row => row.name !== "human").map(row => {
    const page = inbox.group(row.name);
    const state = page?.state.value;
    const items = (state?.items ?? []).map(item => ({ id: item.message_id, threadId: item.asked_by, question: item.excerpt, askedAt: item.created_at, recipient: row.name, sender: item.sender.label }));
    return { row, page, state, items };
  });
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  const [busy, setBusy] = useState<string>();
  const running = useRef<string | undefined>(undefined);
  const previous = useRef<string | undefined>(undefined);
  const humanItems = items.map(item => ({ ...item, recipient: "human", sender: undefined }));
  const visible = [...humanItems, ...groups.flatMap(group => group.items)];
  const current = visible.find(p => p.id === picked) ?? visible.find(p => p.id === previous.current) ?? visible[0];
  const readOnly = current !== undefined && current.recipient !== "human";
  const threadTitle = (id: string | null, sender?: string) => id ? model.rowById.value.get(id)?.summary.title : sender || t("inbox.unknownSender");
  previous.current = current?.id;
  const held = model.pending.held?.() ?? [];
  const recovery = held.find(item => item.id === current?.id);
  const actOn = async (id: string, operation: () => ReturnType<typeof model.pending.answer>, kind: "inbox.answerFailed" | "work.cancelFailed") => {
    if (running.current !== undefined) return;
    running.current = id;
    setBusy(id);
    setFailure(undefined);
    try {
      const out = await operation();
      if (!out.ok) setFailure({ id, message: t(kind, { message: errorMessage(out.error) }) });
    } finally { running.current = undefined; setBusy(undefined); }
  };
  const renderRow = (p: typeof visible[number]) => {
    const summary = p.threadId ? model.rowById.value.get(p.threadId)?.summary : undefined;
    const count = p.recipient === "human" ? summary?.awaiting_named_count : undefined;
    const title = (threadTitle(p.threadId, p.sender) || t("inbox.titleUnavailable")) + (count === undefined ? "" : ` (${formatCount({ count, exact: summary?.awaiting_named_count_exact !== false })})`);
    return <QuestionItem key={p.id} title={title} age={clockAge(model.now, p.askedAt)} question={p.question} current={p.id === current?.id} onClick={() => setPicked(p.id)} />;
  };
  const others = STATUS_KEYS.filter((k) => k !== "awaiting" && (counts[k] ?? 0) > 0);
  const completePage = (state: { loaded?: boolean; complete?: boolean; cursor?: string; error?: unknown; loading?: boolean; loadingMore?: boolean; refreshing?: boolean } | undefined) =>
    state?.loaded === true && state.complete === true && state.cursor === undefined && !state.error && !state.loading && !state.loadingMore && !state.refreshing;
  const groupsLoaded = groups.every(({ state }) => completePage(state));
  const pendingComplete = model.pending.loaded?.value === true && model.pending.complete?.value === true
    && !model.pending.hasMore?.value && !model.pending.error?.value && !model.pending.loading?.value
    && !model.pending.loadingMore?.value && !model.pending.stale?.value;
  const humanEmpty = pendingComplete && items.length === 0;
  const showHumanSection = items.length > 0 || !pendingComplete;
  const showEmpty = humanEmpty && held.length === 0 && completePage(directory) && groupsLoaded && groups.every(group => group.items.length === 0);
  return (
    <div class="inbox">
      <PageHeader title={t("view.inbox")} />
      <div class="qlist">
        {showEmpty ? <EmptyState role="empty.inbox" title={t("inbox.emptyTitle")} body={t("inbox.emptyBody")} /> : null}
        {!directory.loaded && directory.loading ? <p class="muted caption" role="status">{t("inbox.loadingRecipients")}</p> : null}
        {directory.error ? <p role="alert">{t(directory.loaded ? "inbox.refreshFailed" : "inbox.recipientsFailed")}</p> : null}
        {showHumanSection ? <Section title={t("inbox.recipientYou")} count={formatCount(human?.pending ?? { count: items.length, exact: true })}>
          {visible.filter(p => p.recipient === "human").map(renderRow)}
          {model.pending.loading?.value && !model.pending.loaded?.value && !model.pending.error?.value ? <p class="muted caption" role="status">{t("inbox.loadingQuestions")}</p> : null}

          {model.pending.hasMore?.value ? <Button variant="ghost" disabled={model.pending.loadingMore?.value} onClick={() => void model.pending.more?.()}>{t("inbox.more")}</Button> : null}
        </Section> : null}
        {model.pending.error?.value ? <p role="alert">{t(model.pending.loaded?.value ? "inbox.refreshFailed" : "inbox.questionsFailed")} {!model.pending.loaded?.value ? errorMessage(model.pending.error.value) : null}</p> : null}
        {!showEmpty ? groups.map(({ row, page, state, items }) => <Section key={row.name} title={row.name} count={formatCount(row.pending)}>
          {items.map(renderRow)}
          {!state?.loaded && state?.loading && !state.error ? <p class="muted caption" role="status">{t("inbox.loadingQuestions")}</p> : null}
          {state?.error ? <p role="alert">{t(state.loaded ? "inbox.refreshFailed" : "inbox.questionsFailed")}</p> : null}
          {state?.cursor !== undefined ? <Button variant="ghost" disabled={state.loadingMore} onClick={() => void page?.more()}>{t("inbox.more")}</Button> : null}
        </Section>) : null}
        {directory.cursor !== undefined ? <Button variant="ghost" disabled={directory.loadingMore} onClick={() => void inbox.names.more()}>{t("inbox.moreRecipients")}</Button> : null}
        {others.length > 0 ? (
          <div class="other">
            <h2 class="group-label">{t("inbox.other")}</h2>
            {others.map((k) => (
              <div key={k}>
                <StatusMark status={k} label={statusLabel(t, k)} idleWord />
                <span class="mono">{counts[k]}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div class="qdetail">
        {held.map(item => <Notice key={`held-${item.id}`} tone="wait" actions={<>
          {item.choice && model.pending.recover ? <Button variant="warn" disabled={busy !== undefined} onClick={() => void actOn(item.id, () => model.pending.recover!(item.id), item.text === undefined ? "work.cancelFailed" : "inbox.answerFailed")}>{item.choice === "check" ? t("composer.checkReceipt") : t("branches.tryAgain")}</Button> : null}
          <Button variant="outline" disabled={!item.discardable} onClick={() => { model.pending.discard?.(item.id); setFailure(undefined); }}>{t("composer.discard")}</Button>
        </>}>
          <div>{item.question}</div>
          <div>{item.text === undefined ? t("work.cancel") : t("inbox.answer")}</div>
          {item.text === undefined ? null : <div>{item.text}</div>}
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
            answerLabel={t("inbox.answer")}
            submitLabel={t("inbox.answerResume")}
            error={failure?.id === current.id ? failure.message : undefined}
            busy={busy !== undefined}
            onAnswer={(text) => { void actOn(current.id, () => model.pending.answer(current.id, text), "inbox.answerFailed"); }}
            extra={!readOnly && model.pending.cancel ? <Button variant="ghost" disabled={busy !== undefined} onClick={() => void actOn(current.id, () => model.pending.cancel!(current.id), "work.cancelFailed")}>{t("work.cancel")}</Button> : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}
