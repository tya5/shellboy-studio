import { SchedulerContext } from "../system/scheduler-context";
import type { ComponentChildren } from "preact";
import { useSignal } from "@preact/signals";
import { useContext, useEffect, useLayoutEffect, useState } from "preact/hooks";
import { defaultBridgeUrl, ShellboyData, WebSocketTransport, type CallReply, type RescueRequest, type RescueState, type Transport } from "../../../data/src";
import { AppModel } from "../../../ui-core/src";
import { OrderedHistory } from "./Conversation";
import { ConversationComposer, UnconfirmedSendNotice } from "./ConversationComposer";
import { RescueChat, type RescueChatView } from "./RescueChat";
import { rescuePlacement, transitionRescueChat, type RescueChatState, type RescueIntent } from "./rescue-chat-state";

export function AppRescuePlacement({ startupVisible, state, startup, rescue, normal }: {
  startupVisible: boolean; state: RescueState | null;
  startup: ComponentChildren; rescue: ComponentChildren; normal(): ComponentChildren;
}) {
  const placement = rescuePlacement(startupVisible, state);
  if (placement === "startup") return <>{startup}{rescue}</>;
  return <>{placement === "shell" ? rescue : null}{normal()}</>;
}

/** Owns the rescue view's actions; the app supplies live facts and the exact command sink. */
export function AppRescue({ t, state, mainReady, readRescue, send, scope, children }: {
  t: RescueChatView["t"]; state: RescueState; mainReady: boolean;
  readRescue(): RescueState | null; send(command: RescueRequest): Promise<CallReply>;
  scope: object; children?: ComponentChildren;
}) {
  const local = useSignal<RescueChatState>({});
  const projected = transitionRescueChat(local.value, { type: "frame", rescue: state });
  useLayoutEffect(() => { local.value = transitionRescueChat(local.peek(), { type: "frame", rescue: state }); }, [state]);
  useLayoutEffect(() => () => { local.value = {}; }, [scope]);

  const onIntent = (intent: RescueIntent) => {
    const rescue = readRescue();
    if (!rescue) return;
    const before = transitionRescueChat(local.peek(), { type: "frame", rescue });
    const next = transitionRescueChat(before, { type: "intent", rescue, intent });
    local.value = next;
    const request = next.pending;
    if (!request || request === before.pending) return;
    void send(request.command).then(reply => {
      local.value = transitionRescueChat(local.peek(), { type: "result", rescue: readRescue(), request, reply });
    });
  };

  return <RescueChat view={{ t, state, mainReady, local: projected }} onIntent={onIntent}>{children}</RescueChat>;
}

export function AppRescueConversation({ main, session, thread, transport }: { main: AppModel; session: string; thread: string; transport?: Transport }) {
  const scheduler = useContext(SchedulerContext);
  const [conversation, setConversation] = useState<AppModel>();
  useEffect(() => {
    const data = new ShellboyData({
      ownerContext: main.ownerContext,
      retainedBudget: main.data.retainedBudget,
      transport: transport ?? new WebSocketTransport({ url: () => defaultBridgeUrl().replace(/\/ws$/, `/rescue-ws/${encodeURIComponent(session)}`) }),
      schedule: callback => void scheduler.frame(callback),
    });
    const model = new AppModel({ data, scheduler });
    model.applyRoute({ view: "conversation", threadId: thread });
    model.start();
    setConversation(model);
    return () => { model.dispose(); data.stop(); };
  }, [main, session, thread, transport, scheduler]);
  if (!conversation) return null;
  const handle = conversation.handle.value;
  return <>
    {handle && <OrderedHistory model={conversation} handle={handle} win={conversation.longReader.value} t={main.t.value} />}
    <UnconfirmedSendNotice model={conversation} />
    <ConversationComposer model={conversation} />
  </>;
}
