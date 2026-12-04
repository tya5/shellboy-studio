import { answerErrorPointer } from "../../../data/src/typed-answer";
import { clockAge } from "./clock-display";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { errorMessage, formatCount, statusLabel, type AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { EmptyState } from "../system/components/EmptyState";
import { NamedInbox } from "../../../data/src/named-inbox";
import { Section } from "../system/components/Section";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { QuestionCard } from "../system/components/QuestionCard";
import { RequestParties } from "../system/components/RequestParties";
import { QuestionItem } from "../system/components/QuestionItem";

export function Inbox({ model }: { model: AppModel }) {
  const t = model.t.value;
  const items = model.pending.items.value;
  const inbox = useMemo(() => new NamedInbox(model.data), [model]);
  useEffect(() => inbox.observe(), [inbox]);
  const directory = inbox.names.state.value;
  const human = directory.items.find(row => row.name === "human");
  const groups = directory.items.filter(row => row.name !== "human").map(row => {
    const page = inbox.group(row.name);
    const state = page?.state.value;
    const items = (state?.items ?? []).map(item => ({ id: item.message_id, answerSchema: item.answer_schema, threadId: item.asked_by, question: item.excerpt, askedAt: item.created_at, recipient: row.name, sender: item.sender.label }));
    return { row, page, state, items };
  });
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [failure, setFailure] = useState<{ id: string; message: string; field?: string | undefined }>();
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
      if (!out.ok) setFailure({ id, message: t(kind, { message: errorMessage(out.error) }), field: answerErrorPointer(out.error) });
    } finally { running.current = undefined; setBusy(undefined); }
  };
  const renderRow = (p: typeof visible[number]) => {
    const summary = p.threadId ? model.rowById.value.get(p.threadId)?.summary : undefined;
    const count = p.recipient === "human" ? summary?.awaiting_named_count : undefined;
    const title = (threadTitle(p.threadId, p.sender) || t("inbox.titleUnavailable")) + (count === undefined ? "" : ` (${formatCount({ count, exact: summary?.awaiting_named_count_exact !== false })})`);
    return <QuestionItem key={p.id} title={title} age={clockAge(model.now, p.askedAt)} question={p.question} current={p.id === current?.id} onClick={() => setPicked(p.id)} />;
  };
  const directoryComplete = directory.complete === true;
  const namedGroupsEmpty = groups.every(({ state, items }) => state?.complete === true && items.length === 0);
  const pendingComplete = model.pending.complete?.value === true;
  const humanEmpty = pendingComplete && items.length === 0;
  const showHumanSection = items.length > 0 || !pendingComplete;
  const showEmpty = humanEmpty && held.length === 0 && directoryComplete && namedGroupsEmpty;
  return (
    <div class="inbox">
      <PageHeader title={t("view.inbox")} />
      <div class="qlist">
        {showEmpty ? <EmptyState role="empty.inbox" title={t("inbox.emptyTitle")} body={t("inbox.emptyBody")} /> : null}
        {!directory.loaded && directory.loading ? <p class="muted caption" role="status">{t("inbox.loadingRecipients")}</p> : null}
        {directory.error ? <p role="alert">{t(directory.loaded ? "inbox.refreshFailed" : "inbox.recipientsFailed")}</p> : null}
        {showHumanSection ? <Section title={t("inbox.recipientYou")} count={human ? formatCount(human.pending) : undefined}>
          {visible.filter(p => p.recipient === "human").map(renderRow)}
          {model.pending.loading?.value && !model.pending.loaded?.value && !model.pending.error?.value ? <p class="muted caption" role="status">{t("inbox.loadingQuestions")}</p> : null}

          {model.pending.hasMore?.value ? <Button variant="ghost" disabled={model.pending.loadingMore?.value} disabledReason={t("inbox.loadingQuestions")} onClick={() => void model.pending.more?.()}>{t("inbox.more")}</Button> : null}
        </Section> : null}
        {model.pending.error?.value ? <p role="alert">{t(model.pending.loaded?.value ? "inbox.refreshFailed" : "inbox.questionsFailed")} {!model.pending.loaded?.value ? errorMessage(model.pending.error.value) : null}</p> : null}
        {!showEmpty ? groups.map(({ row, page, state, items }) => <Section key={row.name} title={row.name} count={formatCount(row.pending)}>
          {items.map(renderRow)}
          {!state?.loaded && state?.loading && !state.error ? <p class="muted caption" role="status">{t("inbox.loadingQuestions")}</p> : null}
          {state?.error ? <p role="alert">{t(state.loaded ? "inbox.refreshFailed" : "inbox.questionsFailed")}</p> : null}
          {state?.cursor !== undefined ? <Button variant="ghost" disabled={state.loadingMore} disabledReason={t("inbox.loadingQuestions")} onClick={() => void page?.more()}>{t("inbox.more")}</Button> : null}
        </Section>) : null}
        {directory.cursor !== undefined ? <Button variant="ghost" disabled={directory.loadingMore} disabledReason={t("inbox.loadingRecipients")} onClick={() => void inbox.names.more()}>{t("inbox.moreRecipients")}</Button> : null}
      </div>
      <div class="qdetail">
        {held.map(item => <Notice key={`held-${item.id}`} tone="wait" actions={<>
          {item.choice && model.pending.recover ? <Button variant="warn" disabled={busy !== undefined} disabledReason={t("inbox.recovering")} onClick={() => void actOn(item.id, () => model.pending.recover!(item.id), item.input === undefined ? "work.cancelFailed" : "inbox.answerFailed")}>{item.choice === "check" ? t("composer.checkReceipt") : t("branches.tryAgain")}</Button> : null}
          {item.discardable && model.pending.discard ? <Button variant="ghost" onClick={() => { model.pending.discard?.(item.id); setFailure(undefined); }}>{t("composer.discard")}</Button> : null}
        </>}>
          <div>{item.question}</div>
          <div>{item.input === undefined ? t("work.cancel") : typeof item.input === "object" && item.input.action === "decline" ? t("inbox.decline") : t("inbox.answer")}</div>
          {item.text !== undefined ? <div>{item.text}</div> : typeof item.input === "object" && item.input.action === "accept" ? <div>{JSON.stringify(item.input.answer)}</div> : null}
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
            answerSchema={current.answerSchema}
            field={failure?.id === current.id ? failure.field : undefined}
            declineLabel={t("inbox.decline")}
            numberLabel={t("inbox.numberRepresentation")} groupGuidance={(required, min, max) => [required ? t("inbox.requiredField") : "", min !== undefined ? t("inbox.minChoices", { count: min }) : "", max !== undefined ? t("inbox.maxChoices", { count: max }) : ""].filter(Boolean).join(" ")}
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
