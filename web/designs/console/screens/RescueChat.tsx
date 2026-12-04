import { useEffect, useState } from "preact/hooks";
import { defaultBridgeUrl, ShellboyData, WebSocketTransport, type RescueState, type Transport } from "../../../data/src";
import { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { HelpChat, HelpChatArea } from "../system/components";
import { Notice } from "../system/components/Notice";
import { OrderedHistory } from "./Conversation";
import { ConversationComposer, UnconfirmedSendNotice } from "./ConversationComposer";

export function RescueChat({ model, state, mainReady, transport }: { model: AppModel; state: RescueState; mainReady: boolean; transport?: Transport }) {
  const t = model.t.value;
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => { if (!state.problem) setDismissed(null); }, [state.problem]);
  const action = async (open: boolean) => {
    if (pending || (!open && !state.session)) return;
    setPending(true);
    setFeedback("");
    const result = await model.data.link.rescueAction(open ? { action: "open" } : { action: "close", session: state.session! });
    setPending(false);
    if (!result.ok) setFeedback(result.error.message);
  };
  const open = state.starting || !!state.session;
  return <HelpChatArea>
    {(!mainReady || open) && !state.closing && <HelpChat title={t("rescue.ask")} open={open} onToggle={pending || state.starting || open ? undefined : () => void action(true)}>
      <p>{t("rescue.disclosure")}</p>
      {mainReady && <p role="status">{t("rescue.mainReady")}</p>}
      {state.starting && <p role="status">{t("rescue.starting")}</p>}
      {state.seed_problem && <p role="status">{t(`rescue.seed.${state.seed_problem.kind}`, { reason: state.seed_problem.reason })}</p>}
      {state.session && state.thread && <Conversation key={state.session} main={model} session={state.session} thread={state.thread} transport={transport} />}
      {state.session && <div><Button disabled={pending} disabledReason={t("activity.actionPending")} onClick={() => void action(false)}>{t("rescue.close")}</Button></div>}
    </HelpChat>}
    {state.closing && <p role="status">{t("rescue.exporting")}</p>}
    {state.problem && state.problem !== dismissed && <Notice tone="bad" actions={
      <Button variant="ghost" onClick={() => setDismissed(state.problem)}>{t("rescue.dismiss")}</Button>
    }>{state.problem}</Notice>}
    {feedback && <Notice tone="bad">{feedback}</Notice>}
  </HelpChatArea>;
}

export function Conversation({ main, session, thread, transport }: { main: AppModel; session: string; thread: string; transport?: Transport }) {
  const [conversation, setConversation] = useState<AppModel>();
  useEffect(() => {
    const data = new ShellboyData({
      retainedBudget: main.data.retainedBudget,
      transport: transport ?? new WebSocketTransport({ url: () => defaultBridgeUrl().replace(/\/ws$/, `/rescue-ws/${encodeURIComponent(session)}`) }),
      schedule: callback => void requestAnimationFrame(callback),
    });
    const model = new AppModel({ data });
    model.applyRoute({ view: "conversation", threadId: thread });
    model.start();
    setConversation(model);
    return () => { model.dispose(); data.stop(); };
  }, [main, session, thread, transport]);
  if (!conversation) return null;
  const handle = conversation.handle.value;
  return <>
    {handle && <OrderedHistory model={conversation} handle={handle} win={conversation.longReader.value} t={main.t.value} />}
    <UnconfirmedSendNotice model={conversation} />
    <ConversationComposer model={conversation} />
  </>;
}
