import { computed } from "@preact/signals-core";
import { useEffect, useState } from "preact/hooks";
import { defaultBridgeUrl, ShellboyData, WebSocketTransport, type RescueState } from "../../../data/src";
import { AppModel } from "../../../ui-core/src";
import { materializeHistoryPresentation } from "../../../ui-core/src/conversation";
import { Button } from "../system/components/Button";
import { HelpChat, HelpChatArea, HelpChatInput, HelpChatMessage } from "../system/components";
import { Notice } from "../system/components/Notice";
import { startupMessage } from "./StartupTroubleshooting";

export function RescueChat({ model, state, mainReady }: { model: AppModel; state: RescueState; mainReady: boolean }) {
  const t = model.t.value;
  const [notSent, setNotSent] = useState(false);
  const [facts, setFacts] = useState("");
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => { if (!state.problem) setDismissed(null); }, [state.problem]);
  const phase = model.data.launcher.value;
  const action = (open: boolean) => {
    if (open) {
      const stage = model.data.startupStage.value ?? phase?.startup_stage;
      const failure = phase?.failure?.kind;
      setFacts([failure ? t(`desktop.failure.${failure}`) : undefined, startupMessage(stage, t)].filter(Boolean).join("\n"));
      setNotSent(!model.data.link.rescueAction({ action: "open" }));
    } else if (state.session) {
      setNotSent(!model.data.link.rescueAction({ action: "close", session: state.session }));
    }
  };
  const open = state.starting || !!state.session;
  return <HelpChatArea>
    {(!mainReady || open) && !state.closing && <HelpChat title={t("rescue.ask")} open={open} onToggle={state.starting || open ? undefined : action}>
      <p>{t("rescue.disclosure")}</p>
      {mainReady && <p role="status">{t("rescue.mainReady")}</p>}
      {state.starting && <p role="status">{t("rescue.starting")}</p>}
      {state.session && state.thread && <Conversation key={state.session} main={model} session={state.session} thread={state.thread} facts={facts} />}
      {state.session && <div><Button onClick={() => action(false)}>{t("rescue.close")}</Button></div>}
    </HelpChat>}
    {state.closing && <p role="status">{t("rescue.exporting")}</p>}
    {state.problem && state.problem !== dismissed && <Notice tone="bad" actions={
      <Button variant="ghost" onClick={() => setDismissed(state.problem)}>{t("rescue.dismiss")}</Button>
    }>{state.problem}</Notice>}
    {notSent && <Notice tone="bad">{t("core.notSent")}</Notice>}
  </HelpChatArea>;
}

function Conversation({ main, session, thread, facts }: { main: AppModel; session: string; thread: string; facts: string }) {
  const t = main.t.value;
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [includeFacts, setIncludeFacts] = useState(true);
  const [conversation, setConversation] = useState<ReturnType<typeof openRescueConversation>>();
  useEffect(() => {
    const rescue = openRescueConversation(main, session, thread);
    rescue.model.data.start();
    setConversation(rescue);
    return () => { rescue.model.dispose(); rescue.model.data.stop(); };
  }, [main, session, thread]);
  const submit = async () => {
    if (!conversation || busy) return;
    const text = draft;
    const body = includeFacts ? `Help the person understand the startup problem and propose next steps. Ask before changing anything.\n\nStudio startup facts:\n${facts}\n\nUser message:\n${text}` : text;
    setBusy(true);
    setFeedback("");
    try {
      const outcome = await conversation.model.ops.messageSend({ thread_id: thread, text: body });
      if (outcome.ok) { setDraft(current => current === text ? "" : current); setIncludeFacts(false); }
      else {
        if (outcome.error.kind === "unconfirmed") setIncludeFacts(false);
        setFeedback(outcome.error.message);
      }
    } finally { setBusy(false); }
  };
  return <>
    {conversation?.rows.value.map(row => row.type === "message" && <HelpChatMessage key={row.id} speaker={t(row.speaker.kind === "you" ? "rescue.you" : "rescue.assistant")}>
      {row.text}{row.truncated && <> {t("rescue.truncated")}</>}
    </HelpChatMessage>)}
    <HelpChatInput label={t("rescue.message")} send={t("rescue.send")} text={draft} disabled={busy || conversation?.model.data.owner.value.state !== "connected"} onChange={setDraft} onSend={() => void submit()} />
    {feedback && <Notice tone="bad">{feedback}</Notice>}
  </>;
}

function openRescueConversation(main: AppModel, session: string, thread: string) {
  const data = new ShellboyData({
    retainedBudget: main.data.retainedBudget,
    transport: new WebSocketTransport({ url: () => defaultBridgeUrl().replace(/\/ws$/, `/rescue-ws/${encodeURIComponent(session)}`) }),
    schedule: callback => void requestAnimationFrame(callback),
  });
  const model = new AppModel({ data });
  model.applyRoute({ view: "conversation", threadId: thread });
  const rows = computed(() => {
    const snapshot = model.longReader.value?.acceptedView.current;
    return snapshot ? materializeHistoryPresentation(snapshot.rows, undefined, snapshot.revision ?? 0).rows : [];
  });
  return { model, rows };
}
