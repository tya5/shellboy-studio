import { ConversationComposerFocus, MountedConversation } from "./conversation-host";
import { SchedulerContext } from "../system/scheduler-context";
import type { ComponentChildren } from "preact";
import { effect, useSignal } from "@preact/signals";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ShellboyData, WebSocketTransport, type CallReply, type RescueRequest, type RescueState, type Transport } from "../../../data/src";
import { AppModel } from "../../../ui-core/src";
import { ownSendRow } from "../../../ui-core/src/own-send-presentation";
import { OrderedHistory } from "./Conversation";
import { ConversationComposer, unconfirmedSendActions } from "./ConversationComposer";
import { ConversationRow, rowCharacter } from "../system/components/ConversationRow";
import { RescueChat, type RescueChatView } from "./RescueChat";
import { rescuePlacement, transitionRescueChat, type RescueChatState, type RescueIntent } from "./rescue-chat-state";

export function AppRescuePlacement({ startupVisible, state, startup, rescue, normal }: {
  startupVisible: boolean; state: RescueState | null;
  startup: ComponentChildren; rescue: ComponentChildren; normal: ComponentChildren;
}) {
  const placement = rescuePlacement(startupVisible, state);
  if (placement === "startup") return <>{startup}{rescue}</>;
  return <>{placement === "shell" ? rescue : null}{normal}</>;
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

/** Rescue's one footer row: always mounted, it changes in place between idle and an unconfirmed own send (no Work panel, so no open control or count). */
export function RescueHeldRow({ model }: { model: AppModel }) {
  const focusComposer = useContext(ConversationComposerFocus);
  const t = model.t.value;
  const record = model.attachmentFooterSend(model.selectedId.value);
  const send = ownSendRow(record, model.selectedId.value);
  return send.kind === "unconfirmed" && record?.state === "unconfirmed"
    ? <ConversationRow kind="held" character={rowCharacter("failed")} word={t("composer.pending.unconfirmed")} text={send.text} rowActions={unconfirmedSendActions(model, model.binding.value, record, focusComposer)} />
    : <ConversationRow kind="held" character={rowCharacter(undefined)} word={t("rescue.pendingNone")} muted />;
}

export function AppRescueConversation({ main, session, thread, transport }: { main: AppModel; session: string; thread: string; transport?: Transport }) {
  const scheduler = useContext(SchedulerContext);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [conversation, setConversation] = useState<AppModel>();
  useEffect(() => {
    const data = new ShellboyData({
      ownerContext: main.ownerContext,
      retainedBudget: main.data.retainedBudget,
      connect: endpoint => transport ?? new WebSocketTransport({ url: endpoint }),
      rescueSession: session,
      schedule: callback => void scheduler.frame(callback),
    });
    // The preference has one owner: the main app's model, which the page's preferences keep current. Rescue mirrors it, it never resolves its own.
    // Rescue's Core has its own data directory, so its reload copy is its own scope of the same tab copy (#650).
    const model = new AppModel({ data, scheduler, lang: main.lang.peek(), copy: main.sessionCopy, rescueConversation: true });
    const followLanguage = effect(() => { model.lang.value = main.lang.value; });
    model.applyRoute({ view: "conversation", threadId: thread });
    model.start();
    setConversation(model);
    return () => { followLanguage(); model.dispose(); data.stop(); };
  }, [main, session, thread, transport, scheduler]);
  if (!conversation) return null;
  const binding = conversation.binding.value;
  return <MountedConversation.Provider value={binding}><ConversationComposerFocus.Provider value={() => composer.current}>
    {binding && <OrderedHistory model={conversation} binding={binding} win={binding.longReader.value} t={main.t.value} />}
    <RescueHeldRow model={conversation} />
    <ConversationComposer model={conversation} binding={binding} textareaRef={composer} />
  </ConversationComposerFocus.Provider></MountedConversation.Provider>;
}
