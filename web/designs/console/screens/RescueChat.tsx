import { effect } from "@preact/signals-core";
import { useEffect, useState } from "preact/hooks";
import { defaultBridgeUrl, ShellboyData, WebSocketTransport, type RescueState, type Transport } from "../../../data/src";
import { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { HelpChat, HelpChatArea } from "../system/components";
import { Notice } from "../system/components/Notice";
import { startupLocationFacts } from "./StartupTroubleshooting";
import { startupPlanFacts } from "./StartupPlan";
import { OrderedHistory } from "./Conversation";
import { ConversationComposer } from "./ConversationComposer";

export function RescueChat({ model, state, mainReady }: { model: AppModel; state: RescueState; mainReady: boolean }) {
  const t = model.t.value;
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const [facts, setFacts] = useState<string>();
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => { if (!state.problem) setDismissed(null); }, [state.problem]);
  const action = async (open: boolean) => {
    if (pending || (!open && !state.session)) return;
    if (open) setFacts(rescueStartupFacts(model));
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
      {state.session && state.thread && <Conversation key={state.session} main={model} session={state.session} thread={state.thread} facts={facts} />}
      {state.session && <div><Button disabled={pending} onClick={() => void action(false)}>{t("rescue.close")}</Button></div>}
    </HelpChat>}
    {state.closing && <p role="status">{t("rescue.exporting")}</p>}
    {state.problem && state.problem !== dismissed && <Notice tone="bad" actions={
      <Button variant="ghost" onClick={() => setDismissed(state.problem)}>{t("rescue.dismiss")}</Button>
    }>{state.problem}</Notice>}
    {feedback && <Notice tone="bad">{feedback}</Notice>}
  </HelpChatArea>;
}

export function rescueStartupFacts(model: AppModel): string {
  const t = model.t.value;
  const launcher = model.data.launcher.value;
  if (!launcher) return "";
  const record = model.data.startupProgress.value;
  const locations = startupLocationFacts({ ...launcher, startup_stage: model.data.startupStage.value ?? launcher.startup_stage }, model.data.dataDir.value, t);
  return [launcher.failure ? t(`desktop.failure.${launcher.failure.kind}`) : t("core.starting"),
    ...(record ? startupPlanFacts(record, t) : []), ...locations.map(({ key, value }) => `${key}: ${value}`)].join("\n");
}

export function Conversation({ main, session, thread, facts, transport }: { main: AppModel; session: string; thread: string; facts?: string; transport?: Transport }) {
  const [conversation, setConversation] = useState<AppModel>();
  useEffect(() => {
    const data = new ShellboyData({
      retainedBudget: main.data.retainedBudget,
      transport: transport ?? new WebSocketTransport({ url: () => defaultBridgeUrl().replace(/\/ws$/, `/rescue-ws/${encodeURIComponent(session)}`) }),
      schedule: callback => void requestAnimationFrame(callback),
    });
    const model = new AppModel({ data });
    model.applyRoute({ view: "conversation", threadId: thread });
    const ready = effect(() => {
      if (model.connection.value !== "connected" || model.handle.value?.threadId !== thread) return;
      // Core is not connected until after data.start(), so the disposer exists here.
      ready();
      if (facts !== undefined) void model.send(`Help the person understand the startup problem and propose next steps. Ask before changing anything.\n\nStudio startup facts (a snapshot):\n${facts}`);
      setConversation(model);
    });
    model.start();
    return () => { ready(); model.dispose(); data.stop(); };
  }, [main, session, thread, transport, facts]);
  if (!conversation) return null;
  const handle = conversation.handle.value;
  return <>
    {handle && <OrderedHistory model={conversation} handle={handle} win={conversation.longReader.value} t={main.t.value} />}
    <ConversationComposer model={conversation} embedded />
  </>;
}
