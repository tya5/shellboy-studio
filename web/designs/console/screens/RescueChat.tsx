import { useEffect, useState } from "preact/hooks";
import type { RescueState } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { openRescueHistory } from "../../../ui-core/src/rescue-history";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { HelpChat, HelpChatInput, HelpChatMessage } from "../system/components/HelpChat";
import { Notice } from "../system/components/Notice";

export function RescueChat({ model, state, mainReady, t }: { model: AppModel; state: RescueState; mainReady: boolean; t: Translate }) {
  const active = state.phase !== "closed";
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submit = async () => {
    if (submitting || state.waiting) return;
    if (new TextEncoder().encode(draft).length > state.max_message_bytes) { setFeedback(t("rescue.tooLong")); return; }
    const text = draft;
    setSubmitting(true);
    setFeedback("");
    try {
      const result = await model.data.link.call("rescue.send", { generation: state.generation, text }, { mutation: true }).promise;
      if (result.ok && result.response.ok) setDraft(current => current === text ? "" : current);
      else {
        const code = !result.ok && "code" in result.error ? result.error.code : undefined;
        setFeedback(t(code === "rescue_message_too_long" ? "rescue.tooLong"
          : !result.ok && (result.error.kind === "unconfirmed" || code === "rescue_unconfirmed")
            ? "rescue.sendUnknown" : "rescue.sendRefused"));
      }
    } finally { setSubmitting(false); }
  };
  const action = (frame: Parameters<typeof model.data.link.rescueAction>[0]) => {
    const sent = model.data.link.rescueAction(frame);
    setFeedback(sent ? "" : t("rescue.notSent"));
    return sent;
  };
  const close = () => action({ t: "rescue_close", generation: state.generation });
  return <>
    <HelpChat title={t("rescue.title")} open={active} onToggle={mainReady ? undefined : open => {
      if (open && !active) action({ t: "rescue_open" });
      if (!open && active) close();
    }}>
      <p>{t("rescue.about")}</p>
      {mainReady && <p role="status">{t("rescue.ready")}</p>}
      {state.thread_id && <p>{t("rescue.savedAt")} <code>{state.profile}</code> · <code>{state.thread_id}</code></p>}
      {state.thread_id && state.phase === "ready" && <RescueHistory key={state.thread_id} main={model} thread={state.thread_id} t={t} />}
      <div role="status">{state.phase === "starting" ? t("rescue.starting") : state.waiting ? t("rescue.waiting") : null}</div>
      {state.problem && <Notice tone="bad">{t(`rescue.${state.problem}`)}</Notice>}
      {state.phase === "ready" && <HelpChatInput label={t("rescue.message")} send={t("rescue.send")} text={draft} disabled={state.waiting || submitting} onChange={setDraft} onSend={() => void submit()} />}
      {mainReady && <div><Button onClick={close}>{t("rescue.return")}</Button></div>}
    </HelpChat>
    {feedback && <Notice tone="bad">{feedback}</Notice>}
  </>;
}

function RescueHistory({ main, thread, t }: { main: AppModel; thread: string; t: Translate }) {
  const [reader, setReader] = useState<ReturnType<typeof openRescueHistory>>();
  useEffect(() => {
    const history = openRescueHistory(main, thread);
    history.start();
    setReader(history);
    return () => history.close();
  }, [main, thread]);
  return <>{reader?.rows.value.map(row => row.type === "message" &&
    <HelpChatMessage key={row.id} speaker={t(row.speaker.kind === "you" ? "rescue.you" : "rescue.assistant")}>
      {row.text}{row.truncated && <> {t("rescue.truncated")}</>}
    </HelpChatMessage>)}</>;
}
