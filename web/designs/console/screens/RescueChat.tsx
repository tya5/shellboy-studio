import { computed } from "@preact/signals-core";
import { useEffect, useState } from "preact/hooks";
import { defaultBridgeUrl, ShellboyData, WebSocketTransport, type RescueState } from "../../../data/src";
import { AppModel } from "../../../ui-core/src";
import { materializeHistoryPresentation } from "../../../ui-core/src/conversation";
import { Button } from "../system/components/Button";
import { HelpChat, HelpChatArea, HelpChatMessage } from "../system/components";
import { Notice } from "../system/components/Notice";
import { startupLocationFacts } from "./StartupTroubleshooting";
import { startupPlanFacts } from "./StartupPlan";
import { ConversationComposer } from "./ConversationComposer";

export function RescueChat({ model, state, mainReady }: { model: AppModel; state: RescueState; mainReady: boolean }) {
  const t = model.t.value;
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const [facts, setFacts] = useState("");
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

function Conversation({ main, session, thread, facts }: { main: AppModel; session: string; thread: string; facts: string }) {
  const t = main.t.value;
  const [conversation, setConversation] = useState<ReturnType<typeof openRescueConversation>>();
  useEffect(() => {
    const rescue = openRescueConversation(main, session, thread);
    rescue.model.data.start();
    setConversation(rescue);
    return () => { rescue.model.dispose(); rescue.model.data.stop(); };
  }, [main, session, thread]);
  return <>
    {conversation?.rows.value.map(row => row.type === "message" && <HelpChatMessage key={row.id} speaker={t(row.speaker.kind === "you" ? "rescue.you" : "rescue.assistant")}>
      {row.text}{row.truncated && <> {t("rescue.truncated")}</>}
    </HelpChatMessage>)}
    {conversation && <ConversationComposer model={conversation.model} firstMessagePrefix={`Help the person understand the startup problem and propose next steps. Ask before changing anything.\n\nStudio startup facts (a snapshot):\n${facts}\n\nUser message:\n`} />}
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
