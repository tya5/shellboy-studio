import { useEffect, useRef, useState } from "preact/hooks";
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
  const submission = useRef<{ text: string; after: number }>();
  useEffect(() => {
    const sent = submission.current;
    if (!sent) return;
    if (state.messages.some(message => message.human && message.sequence > sent.after && message.text === sent.text)) {
      submission.current = undefined;
      setDraft(current => current === sent.text ? "" : current);
    } else if (state.problem || !active) {
      submission.current = undefined;
    }
  }, [active, state.messages, state.problem]);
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
      {state.messages.map(message => <HelpChatMessage key={state.generation + ":" + message.sequence}
        speaker={t(message.human ? "rescue.you" : "rescue.assistant")}>
        {message.text}{message.truncated && <> {t("rescue.truncated")}</>}
      </HelpChatMessage>)}
      <div role="status">{state.phase === "starting" ? t("rescue.starting") : state.phase === "stopping" ? t("rescue.stopping") : state.waiting ? t("rescue.waiting") : null}</div>
      {state.problem && <Notice tone="bad">{t(`rescue.${state.problem}`)}</Notice>}
      {state.phase === "ready" && <HelpChatInput label={t("rescue.message")} send={t("rescue.send")} text={draft} disabled={state.waiting}
        onChange={setDraft} onSend={() => {
          if (new TextEncoder().encode(draft).length > 8192) { setFeedback(t("rescue.tooLong")); return; }
          if (action({ t: "rescue_send", generation: state.generation, text: draft })) submission.current = { text: draft, after: state.messages.at(-1)?.sequence ?? 0 };
        }} />}
      {mainReady && <div><Button onClick={close} disabled={state.phase === "stopping"}>{t("rescue.return")}</Button></div>}
    </HelpChat>
    {feedback && <Notice tone="bad">{feedback}</Notice>}
  </>;
}
