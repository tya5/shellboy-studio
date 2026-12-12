import { useEffect, useState } from "preact/hooks";
import type { EnrolledAnswers } from "../../../data/src/enrolled-answers";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section, SectionRow } from "../system/components/Section";

export function EnrolledInbox({ answers, lang }: { answers: EnrolledAnswers; lang: string }) {
  const endpoint = answers.owner.value;
  const [open, setOpen] = useState(false);
  if (!endpoint) return null;
  const owner = new URL(endpoint).host;
  return <Section title={lang === "ja" ? `${owner} の受信箱` : `Inbox on ${owner}`} disclosure={{ open, onToggle: event => setOpen(event.currentTarget.open) }}>
    {open && <EnrolledQuestions answers={answers} owner={owner} ja={lang === "ja"} />}
  </Section>;
}

function EnrolledQuestions({ answers, owner, ja }: { answers: EnrolledAnswers; owner: string; ja: boolean }) {
  useEffect(() => answers.observe(), [answers]);
  const page = answers.state.value, permission = answers.permission.value, current = answers.current.value;
  const result = answers.result.value;
  const busy = result === "sending" || result === "checking";
  const held = result === "unconfirmed" || result === "verify_on_owner";
  const captions = {
    sending: ja ? `${owner} に送信中` : `Sending to ${owner}`,
    checking: ja ? `${owner} で確認中` : `Checking on ${owner}`,
    answered: ja ? `${owner} で回答済み` : `Answered on ${owner}`,
    stale: ja ? "この質問にはもう回答できません" : "This question can no longer be answered",
    refused: ja ? "回答は送信されませんでした" : "Answer refused",
    not_sent: ja ? "回答は送信されませんでした" : "Answer not sent",
    unconfirmed: ja ? "回答を確認できません" : "Answer not confirmed",
    verify_on_owner: ja ? `${owner} で回答を確認してください` : `Verify the answer on ${owner}`,
  };
  const refresh = ja ? "更新" : "Refresh";
  return <div data-enrolled-inbox>
    <Button variant="ghost" disabled={busy || page?.loading || page?.refreshing} onClick={() => answers.refresh()}>{refresh}</Button>
    {permission === "read_only" && <Notice title={ja ? "読み取り専用" : "Read only"}>{ja ? "接続先で回答を許可してください" : `Allow answering on ${owner} to see its human requests here.`}</Notice>}
    {permission === "sign_in_needed" && <Notice title={ja ? "サインインが必要" : "Sign-in needed"} />}
    {!permission && (page?.error || page?.transportReady === false) && <Notice title={ja ? "利用できません" : "Unavailable"} />}
    {!permission && page?.emptyAllowed && <p role="status">{ja ? "待機中の質問はありません" : "No questions awaiting an answer"}</p>}
    {!permission && !page?.error && page?.transportReady !== false && page?.items.map(row => <SectionRow key={row.message_id}>
      <Button variant="ghost" disabled={busy} onClick={() => answers.pick(row.message_id)}>{row.excerpt || row.message_id}</Button>
    </SectionRow>)}
    {!permission && page?.cursor && <Button variant="list-action" disabled={busy || page.loadingMore || page.refreshing || !!page.error} onClick={() => answers.more()}>{ja ? "さらに表示" : "Show more"}</Button>}
    {current && (current.text_answer ? <section class="q" aria-label={ja ? `${owner} への回答` : `Answer to ${owner}`}>
      <div class="question-card-text">{current.excerpt}</div>
      <label for="enrolled-answer-text">{ja ? `${owner} への回答` : `Answer to ${owner}`}</label>
      <textarea id="enrolled-answer-text" value={answers.draft.value} disabled={busy || held} onInput={e => answers.edit(e.currentTarget.value)} />
      <div class="acts"><Button variant="primary" disabled={!answers.canSend.value || held} onClick={() => void answers.send()}>{ja ? "回答を送信" : "Send answer"}</Button></div>
    </section> : <Notice>{ja ? `${owner} で回答してください` : `Answer this question on ${owner}.`}</Notice>)}
    {result && <p role="status">{captions[result]}</p>}
    {answers.canCheck.value && <Button onClick={() => void answers.check()}>{ja ? "回答を確認" : "Check answer"}</Button>}
  </div>;
}
