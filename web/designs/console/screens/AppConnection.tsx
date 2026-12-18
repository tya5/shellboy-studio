import { useShellExtent } from "../system/shell-extent";
import { createContext, type ComponentChildren } from "preact";
import { useId, useState } from "preact/hooks";
import type { StartupStage } from "../../../data/src/protocol";
import type { StartupProgressRecord } from "../../../data/src/startup-progress";
import { formatRoute } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { Popover } from "../system/components/Popover";
import { BrandLogo } from "../system/components/BrandLogo";
import { StatusMark } from "../system/components/StatusMark";
import { ShellToggleSlot } from "../system/components/ShellToggle";
import { StartupProgress } from "./StartupPlan";
import { protocolRefusalText } from "./StartupTroubleshooting";
import type { projectAppConnection, QuitView } from "./app-connection-state";

type View = ReturnType<typeof projectAppConnection>;

export function AppConnectionFooter({ view: { status, refusal }, t, coreStatus, panelToggle, phone = false }: { view: View; t: Translate; coreStatus?: ComponentChildren; panelToggle?: ComponentChildren; phone?: boolean }) {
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
    <div class="right">{connected ? <span>{t("conn.live")}</span> : null}<ShellToggleSlot>{panelToggle}</ShellToggleSlot></div>
  </footer>;
}

export function AppStartupChrome({ view, t, stage, record, trouble, onQuit }: {
  view: View; t: Translate; stage?: StartupStage | null; record: StartupProgressRecord | null;
  trouble?: ComponentChildren; onQuit: () => void;
}) {
  return <>
    <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
    {view.quit.ended ? <main class="startup-troubleshooting"><div role="status">{t("launcher.quitDone")}</div>
      {view.quit.ended.databaseRunning ? <div role="status">{t("launcher.exitDeferred")}</div> : null}</main>
      : view.startup?.kind === "trouble" ? trouble
      : view.startup?.kind === "progress" ? <StartupProgress stage={stage} record={record} t={t} quit={view.quit} onQuit={onQuit} /> : null}
  </>;
}

/** The App binding's shared Quit (#528): both Quit buttons call it and read the same state. */
export const AppQuit = createContext<{ quit(): void; view: QuitView } | undefined>(undefined);
