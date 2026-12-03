import { useState } from "preact/hooks";
import type { RescueState } from "../../../data/src/protocol";
import type { AppModel } from "../../../ui-core/src";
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
    if (new TextEncoder().encode(draft).length > 8192) { setFeedback(t("rescue.tooLong")); return; }
    const text = draft;
    setSubmitting(true);
    setFeedback("");
    try {
      const result = await model.data.link.call("rescue.send", { generation: state.generation, text }, { mutation: true }).promise;
      if (result.ok && result.response.ok) setDraft(current => current === text ? "" : current);
      else setFeedback(t(!result.ok && (result.error.kind === "unconfirmed" || ("code" in result.error && result.error.code === "rescue_unconfirmed"))
        ? "rescue.sendUnknown" : "rescue.sendRefused"));
    } finally { setSubmitting(false); }
  };
  const action = (frame: Parameters<typeof model.data.link.rescueAction>[0]) => {
    const sent = model.data.link.rescueAction(frame);
    setFeedback(sent ? "" : t("rescue.notSent"));
    return sent;
  };
  const close = () => action({ t: "rescue_close", generation: state.generation });
  return <>
    <HelpChat title={t("rescue.title")} open={active} onToggle={mainReady || state.phase === "stopping" ? undefined : open => {
      if (open && !active) action({ t: "rescue_open" });
      if (!open && active) close();
    }}>
      <p>{t("rescue.about")}</p>
      {mainReady && <p role="status">{t("rescue.ready")}</p>}
      {state.thread_id && <p>{t("rescue.savedAt")} <code>{state.profile}</code> · <code>{state.thread_id}</code></p>}
      {state.earlier_messages && <p>{t("rescue.earlier")}</p>}
      {state.messages.map(message => <HelpChatMessage key={state.generation + ":" + message.sequence}
        speaker={t(message.human ? "rescue.you" : "rescue.assistant")}>
        {message.text}{message.truncated && <> {t("rescue.truncated")}</>}
      </HelpChatMessage>)}
      <div role="status">{state.phase === "starting" ? t("rescue.starting") : state.phase === "stopping" ? t("rescue.stopping") : state.waiting ? t("rescue.waiting") : null}</div>
      {state.problem && <Notice tone="bad">{t(`rescue.${state.problem}`)}</Notice>}
      {state.phase === "ready" && <HelpChatInput label={t("rescue.message")} send={t("rescue.send")} text={draft} disabled={state.waiting || submitting} onChange={setDraft} onSend={() => void submit()} />}
      {mainReady && <div><Button onClick={close} disabled={state.phase === "stopping"}>{t("rescue.return")}</Button></div>}
    </HelpChat>
    {feedback && <Notice tone="bad">{feedback}</Notice>}
  </>;
}
