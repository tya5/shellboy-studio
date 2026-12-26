import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { ComponentChildren } from "preact";
import type { RescueState } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { Button, IconButton } from "../system/components/Button";
import { HelpChat, HelpChatArea } from "../system/components";
import { Notice } from "../system/components/Notice";
import { rescueChatOpen, type RescueChatState, type RescueIntent } from "./rescue-chat-state";
import { running } from "../system/connection-status";

export type RescueChatView = { t: AppModel["t"]["value"]; state: RescueState; mainReady: boolean; local: RescueChatState };

export function RescueChat({ view, onIntent, children }: { view: RescueChatView; onIntent(intent: RescueIntent): void; children?: ComponentChildren }) {
  const { t, state, mainReady, local } = view;
  const open = rescueChatOpen(state);
  const pending = !!local.pending;
  return <HelpChatArea>
    {(!mainReady || open) && !state.closing && <HelpChat title={t("rescue.ask")} open={open} onToggle={pending || open ? undefined : () => onIntent("open")}>
      {mainReady && <p role="status">{t("rescue.mainReady")}</p>}
      {state.starting && <p role="status">{t("rescue.starting")}</p>}
      {state.seed_problem && <p role="status">{t(`rescue.seed.${state.seed_problem.kind}`, { reason: state.seed_problem.reason })}</p>}
      {children}
      {state.session && <div><Button variant="ghost" state={pending ? running(t("activity.actionPending")) : undefined} onClick={() => onIntent("close")}>{t("rescue.end")}</Button></div>}
    </HelpChat>}
    {state.closing && <p role="status">{t("rescue.exporting")}</p>}
    {state.problem && state.problem !== local.dismissed && <Notice tone="bad" actions={
      <IconButton glyph="settings.close" label={t("rescue.dismiss")} onClick={() => onIntent("dismiss")} />
    }>{state.problem}</Notice>}
    {local.feedback && <Notice tone="bad">{refusalWords(t, local.feedback.command.action === "open" ? "rescue.open" : "rescue.close", local.feedback.error)}</Notice>}
  </HelpChatArea>;
}
