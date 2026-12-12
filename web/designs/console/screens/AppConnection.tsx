import { useShellExtent } from "../system/shell-extent";
import type { ComponentChildren } from "preact";
import type { StartupStage } from "../../../data/src/protocol";
import type { StartupProgressRecord } from "../../../data/src/startup-progress";
import { formatRoute } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { BrandLogo } from "../system/components/BrandLogo";
import { StatusMark } from "../system/components/StatusMark";
import { StartupProgress } from "./StartupPlan";
import { protocolRefusalText } from "./StartupTroubleshooting";
import { transitionAppConnection, type AppConnectionState, type projectAppConnection } from "./app-connection-state";

type View = ReturnType<typeof projectAppConnection>;

export function AppConnectionFooter({ view: { status, refusal }, t, coreStatus }: { view: View; t: Translate; coreStatus?: ComponentChildren }) {
  const extent = useShellExtent<HTMLElement>("block");
  return <footer ref={extent} class={`status${status === "connected" ? "" : " status-attention"}`}>
    {status === "connected" && coreStatus ? coreStatus : <StatusMark feedback
      status={status === "connected" ? "completed" : status === "disconnected" || status === "mismatch" ? "recovery" : "waiting"}
      label={t(`conn.${status}`)} />}
    {status === "connected" ? null : <span>{status === "mismatch" ? refusal && protocolRefusalText(refusal, t) : t(`conn.guidance.${status}`)}</span>}
    {status === "mismatch" ? <a class="nav-link" href="https://github.com/tya5/shellboy-studio/releases">{t("conn.releaseNotes")}</a>
      : status === "disconnected" ? <a class="nav-link" href={formatRoute({ view: "setup" })}>{t("setup.openConnection")}</a> : null}
    <div class="right">
      {status === "connected" ? <span>{t("conn.live")}</span> : null}
    </div>
  </footer>;
}

export function AppStartupChrome({ view, t, stage, record, trouble, onQuit }: {
  view: View; t: Translate; stage?: StartupStage | null; record: StartupProgressRecord | null;
  trouble?: ComponentChildren; onQuit: () => void;
}) {
  return <>
    <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
    {view.detached ? <main class="startup-troubleshooting"><div role="status">{t("launcher.exitDeferred")}</div></main>
      : view.startup?.kind === "trouble" ? trouble
      : view.startup?.kind === "progress" ? <StartupProgress stage={stage} record={record} t={t} quitNotSent={view.quitNotSent} onQuit={onQuit} /> : null}
  </>;
}

export function dispatchStartupExit(link: { launcherAction(action: "exit"): boolean; stop(): void }, state: AppConnectionState, publish: (state: AppConnectionState) => void) {
  const next = transitionAppConnection(state, { type: "exitResult", sent: link.launcherAction("exit") });
  publish(next.state);
  if (next.stopLink) link.stop();
}
