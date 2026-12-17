import { useShellExtent } from "../system/shell-extent";
import type { ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import type { StartupStage } from "../../../data/src/protocol";
import type { StartupProgressRecord } from "../../../data/src/startup-progress";
import { formatRoute } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { Popover } from "../system/components/Popover";
import { BrandLogo } from "../system/components/BrandLogo";
import { StatusMark } from "../system/components/StatusMark";
import { StartupProgress } from "./StartupPlan";
import { protocolRefusalText } from "./StartupTroubleshooting";
import { transitionAppConnection, type AppConnectionState, type projectAppConnection } from "./app-connection-state";

type View = ReturnType<typeof projectAppConnection>;

export function AppConnectionFooter({ view: { status, refusal }, t, coreStatus, phone = false }: { view: View; t: Translate; coreStatus?: ComponentChildren; phone?: boolean }) {
  const extent = useShellExtent<HTMLElement>("block");
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const close = () => setAnchor(null);
  const connected = status === "connected";
  const label = t(`conn.${status}`);
  const mark = <StatusMark feedback status={connected ? "completed" : status === "disconnected" || status === "mismatch" ? "recovery" : "waiting"} label={label} />;
  const guidance = connected ? null : status === "mismatch" ? refusal && protocolRefusalText(refusal, t) : t(`conn.guidance.${status}`);
  const setup = (onClick?: () => void) => <a class="nav-link" href={formatRoute({ view: "setup" })} onClick={onClick}>{t("setup.openConnection")}</a>;
  const releaseNotes = (onClick?: () => void) => <a class="nav-link" href="https://github.com/tya5/shellboy-studio/releases" onClick={onClick}>{t("conn.releaseNotes")}</a>;
  if (phone) {
    const open = anchor?.isConnected === true;
    const follow = () => { anchor?.focus(); close(); };
    return <footer ref={extent} class="status status-phone">
      <Button variant="ghost" class="status-phone-trigger" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={event => setAnchor(event.currentTarget)}>{mark}</Button>
      <Popover open={open} anchor={anchor} onClose={close} className="status-phone-popover" focusOnOpen>
        <div id={id} class="status-phone-details">
          <span>{connected ? t("conn.live") : guidance}</span>
          {setup(follow)}
          {status === "mismatch" && releaseNotes(follow)}
        </div>
      </Popover>
    </footer>;
  }
  return <footer ref={extent} class={`status${connected ? "" : " status-attention"}`}>
    {connected && coreStatus ? coreStatus : mark}
    {connected ? null : <span>{guidance}</span>}
    {status === "mismatch" ? releaseNotes() : status === "disconnected" ? setup() : null}
    <div class="right">{connected ? <span>{t("conn.live")}</span> : null}</div>
  </footer>;
}

export function AppStartupChrome({ view, t, stage, record, trouble, onQuit }: {
  view: View; t: Translate; stage?: StartupStage | null; record: StartupProgressRecord | null;
  trouble?: ComponentChildren; onQuit: () => void;
}) {
  return <>
    <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
    {view.detached ? <main class="startup-troubleshooting"><div role="status">{t("launcher.quitDone")}</div>{view.checking ? <div role="status">{t("launcher.exitDeferred")}</div> : null}</main>
      : view.startup?.kind === "trouble" ? trouble
      : view.startup?.kind === "progress" ? <StartupProgress stage={stage} record={record} t={t} quitNotSent={view.quitNotSent} onQuit={onQuit} /> : null}
  </>;
}

export function dispatchStartupExit(link: { launcherAction(action: "exit"): boolean; stop(): void }, state: AppConnectionState, publish: (state: AppConnectionState) => void, checking = false) {
  const next = transitionAppConnection(state, { type: "exitResult", sent: link.launcherAction("exit"), checking });
  publish(next.state);
  if (next.stopLink) link.stop();
}
