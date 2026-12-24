import { useEffect, useId, useState } from "preact/hooks";
import type { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import { Button } from "../system/components/Button";
import { QuestionCard } from "../system/components/QuestionCard";
import { Notice } from "../system/components/Notice";
import { QuestionItem } from "../system/components/QuestionItem";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { ownerStateView } from "../system/components/StatusMark";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { countFact } from "../system/components/StableValue";
import type { AppModel } from "../../../ui-core/src/model";
import { panelPageState } from "../../../ui-core/src/accepted-page";

type Translate = AppModel["t"]["value"];

/** The enrolled Studio's group. Its state is the mark in the heading; nothing is inserted above the rows (Studio issue 608). */
export function EnrolledInbox({ answers, owners, lang, t }: { answers: EnrolledAnswers; owners: OwnerSwitch; lang: string; t: Translate }) {
  const endpoint = answers.owner.value;
  const [open, setOpen] = useState(false);
  const stateId = useId();
  if (!endpoint) return null;
  const owner = new URL(endpoint).host;
  const label = lang === "ja" ? `${owner} の受信箱` : `Inbox on ${owner}`;
  const page = answers.state.value;
  const loading = open && !page?.loaded && !!page?.loading;
  const fact = answers.count.value;
  // One state of the group, read by the mark and by the rows and Show more: the Studio's last answer, or
  // unreachable while the group is open and its own page failed (its Refresh stands beside the mark).
  const state = owners.state.value ?? (open && page?.unavailable ? "unavailable" : undefined);
  return <ThreadGroup label={label} ownerState={ownerStateView(state, t, stateId)} verbatim locale={lang} count={fact && countFact(fact.value, fact.exact)}
    countCaption={n => t("sidebar.ownQuestions", { n })} lowerBoundLabel={value => t("org.bandCountMinimum", { value })}
    countLoading={loading} refresh={{ label: lang === "ja" ? "更新" : "Refresh", busy: page?.refreshing,
      disabled: page?.loading || page?.refreshing, run: () => answers.refresh() }} fold={{ open,
    show: t("sidebar.expand"), hide: t("sidebar.collapse"),
    onToggle: () => setOpen(!open),
  }}>
    {open && <EnrolledQuestions answers={answers} owner={owner} ja={lang === "ja"} t={t} blockedBy={state ? stateId : undefined} />}
  </ThreadGroup>;
}

function EnrolledQuestions({ answers, owner, ja, t, blockedBy }: { answers: EnrolledAnswers; owner: string; ja: boolean; t: Translate; blockedBy: string | undefined }) {
  useEffect(() => answers.observe(), [answers]);
  const page = answers.state.value, permission = answers.permission.value, current = answers.current.value;
  const captions = {
    answered: ja ? `${owner} で回答済み` : `Answered on ${owner}`,
    stale: ja ? "この質問にはもう回答できません" : "This question can no longer be answered",
    refused: ja ? "回答は送信されませんでした" : "Answer refused",
    not_sent: ja ? "回答は送信されませんでした" : "Answer not sent",
    unconfirmed: ja ? "回答を確認できません" : "Answer not confirmed",
  };
  const reference = (excerpt: string) => excerpt.trim() || (ja ? "本文のない質問" : "Question with no text");
  const failure = answers.failure.value;
  const draft = answers.draft.value;
  const answered = answers.answered.value;
  // While its send runs or it waits for the next read, the card gives the same reason as the local card (Studio issue 602).
  const pending = answers.pending.value;
  return <section aria-label={ja ? `${owner} の質問と回答` : `Questions and answers on ${owner}`}>
    {permission === "read_only" && <Notice icon="status.readOnly" title={ja ? "読み取り専用" : "Read only"} />}
    {!permission && panelPageState(page, false) === "empty" && <p role="status">{ja ? "待機中の質問はありません" : "No questions awaiting an answer"}</p>}
    {!permission && page?.items.map(row =>
      <QuestionItem key={row.message_id} title={owner} question={reference(row.excerpt)}
        current={row.message_id === current?.message_id} blockedBy={blockedBy} onClick={() => answers.pick(row.message_id)} />)}
    {!permission && page?.cursor && <Button variant="list-action" disabled={page.loadingMore || page.refreshing} aria-disabled={!!blockedBy || undefined} blockedBy={blockedBy} onClick={() => answers.more()}>{ja ? "さらに表示" : "Show more"}</Button>}
    {answered && <section key={answered.id} aria-label={ja ? `回答の結果: ${reference(answered.question)}` : `Answer outcome: ${reference(answered.question)}`}>
      <Notice><div>{`${captions.answered}: ${reference(answered.question)}`}</div></Notice>
    </section>}
    {current && <QuestionCard key={current.message_id} id={`enrolled-${current.message_id}`} question={current.excerpt}
      label={owner} answerLabel={ja ? `${owner} への回答` : `Answer to ${owner}`} submitLabel={ja ? "回答を送信" : "Send answer"}
      readOnlyNote={current.text_answer ? undefined : ja ? `${owner} で回答してください` : `Answer this question on ${owner}.`}
      draft={{ value: draft ? { text: draft } : undefined, edit: next => answers.edit(next && "text" in next ? next.text : ""), refused: t("inbox.draftCapacity") }}
      error={failure && captions[failure]} busy={!answers.canSend.value} disabledReason={pending ? t("activity.actionPending") : undefined} onAnswer={() => void answers.send()} />}
  </section>;
}
