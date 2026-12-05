import { useSignal } from "@preact/signals";
import { useEffect, useLayoutEffect, useState } from "preact/hooks";
import { defaultBridgeUrl, ShellboyData, WebSocketTransport, type RescueState, type Transport } from "../../../data/src";
import { AppModel } from "../../../ui-core/src";
import { OrderedHistory } from "./Conversation";
import { ConversationComposer, UnconfirmedSendNotice } from "./ConversationComposer";
import { RescueChat } from "./RescueChat";
import { transitionRescueChat, type RescueChatState, type RescueIntent } from "./rescue-chat-state";

/** Owns the rescue view's actions and the separately scoped conversation. */
export function AppRescue({ model, state, mainReady }: { model: AppModel; state: RescueState; mainReady: boolean }) {
  const local = useSignal<RescueChatState>({});
  const projected = transitionRescueChat(local.value, { type: "frame", rescue: state });
  useLayoutEffect(() => { local.value = transitionRescueChat(local.peek(), { type: "frame", rescue: state }); }, [state]);
  useLayoutEffect(() => () => { local.value = {}; }, [model]);

  const onIntent = (intent: RescueIntent) => {
    const rescue = model.data.rescue.peek();
    if (!rescue) return;
    const before = transitionRescueChat(local.peek(), { type: "frame", rescue });
    const next = transitionRescueChat(before, { type: "intent", rescue, intent });
    local.value = next;
    const request = next.pending;
    if (!request || request === before.pending) return;
    void model.data.link.rescueAction(request.command).then(reply => {
      local.value = transitionRescueChat(local.peek(), { type: "result", rescue: model.data.rescue.peek(), request, reply });
    });
  };

  return <RescueChat view={{ t: model.t.value, state, mainReady, local: projected }} onIntent={onIntent}>
    {!state.closing && state.session && state.thread && <AppRescueConversation key={JSON.stringify([state.session, state.thread])}
      main={model} session={state.session} thread={state.thread} />}
  </RescueChat>;
}

export function AppRescueConversation({ main, session, thread, transport }: { main: AppModel; session: string; thread: string; transport?: Transport }) {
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
