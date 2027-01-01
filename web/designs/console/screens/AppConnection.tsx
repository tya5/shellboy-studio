import { useShellExtent } from "../system/shell-extent";
import { createContext, type ComponentChildren } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import type { StartupStage } from "../../../data/src/protocol";
import type { StartupProgressRecord } from "../../../data/src/startup-progress";
import { formatRoute } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button, IconButton } from "../system/components/Button";
import { Tooltip } from "../system/components/Tooltip";
import { WorkSheet } from "../system/components/WorkSheet";
import { Popover } from "../system/components/Popover";
import { BrandLogo } from "../system/components/BrandLogo";
import { StatusMark } from "../system/components/StatusMark";
import { ShellToggleSlot } from "../system/components/ShellToggle";
import { StartupProgress } from "./StartupPlan";
import { protocolRefusalText } from "../../../ui-core/src/refusal-words";
import type { BandNotice, projectAppConnection, QuitView } from "./app-connection-state";

type View = ReturnType<typeof projectAppConnection>;

/** What the band slot shows, chosen by `bandNotice`; `details` is the Startup details body for a setup warning or diagnostic. */
export type BandNoticeView = { fact?: BandNotice | undefined; dismiss?: (() => void) | undefined; details?: ComponentChildren };

/**
 * The status bar's connection status text (Studio issues 590, 603): the one visible place of a lost connection. An action
 * blocked only by it names it through Button `blockedBy`. One footer is mounted at a time (desktop or phone), so it is unique.
 */
export const CONNECTION_STATUS_ID = "app-connection-status";

export function AppConnectionFooter({ view: { status, askedInView, refusal }, t, coreStatus, panelToggle, phone = false, band: { fact, dismiss, details } = {} }: { view: View; t: Translate; coreStatus?: ComponentChildren; panelToggle?: ComponentChildren; phone?: boolean; band?: BandNoticeView }) {
  const extent = useShellExtent<HTMLElement>("block");
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  // Person-owned: the details captured when the person opened the sheet. Only their close clears it; a band fact
  // changing underneath neither closes nor reopens the sheet.
  const [openDetailsSheet, setOpenDetailsSheet] = useState<{ content: ComponentChildren }>();
  const detailsOpener = useRef<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  const connected = status === "connected";
  const label = t(`conn.${status}`);
  const mark = <StatusMark feedback status={connected ? "completed" : status === "disconnected" || status === "mismatch" ? "recovery" : "waiting"} label={label} wordId={CONNECTION_STATUS_ID} />;
  const guidance = connected || askedInView ? null : status === "mismatch" ? refusal && protocolRefusalText(refusal, t) : t(`conn.guidance.${status}`);
  const setup = (onClick?: () => void) => <a class="nav-link" href={formatRoute({ view: "setup" })} onClick={onClick}>{t("setup.openConnection")}</a>;
  const releaseNotes = (onClick?: () => void) => <a class="nav-link" href="https://github.com/tya5/shellboy-studio/releases" onClick={onClick}>{t("conn.releaseNotes")}</a>;
  const text = !fact ? "" : fact.kind === "release" ? t("studio.updates.available", { version: fact.version }) : fact.text;
  const hasDetails = (fact?.kind === "setup" || fact?.kind === "diagnostic") && details !== undefined;
  const openDetails = (opener: HTMLElement) => { detailsOpener.current = opener; setOpenDetailsSheet({ content: details }); };
  // The slot's actions: inline on desktop, in the status popover on phone (Studio 552).
  const slotActions = (after?: () => void) => fact ? <>
    {fact.kind === "release" ? <a class="nav-link" href={`https://github.com/tya5/shellboy-studio/releases/tag/${fact.version}`} target="_blank" rel="noopener noreferrer" onClick={after}>{t("studio.updates.open")}</a> : null}
    {hasDetails ? <Button variant="ghost" onClick={event => { const opener = phone ? anchor : event.currentTarget; after?.(); if (opener) openDetails(opener); }}>{t("desktop.failure.details")}</Button> : null}
    {(fact.kind === "release" || fact.kind === "error") && dismiss ? <IconButton glyph="settings.close" label={t(fact.kind === "release" ? "studio.updates.dismiss" : "conn.noticeDismiss")}
      onClick={() => { after?.(); dismiss(); }} /> : null}
  </> : null;
  const sheet = openDetailsSheet ? <WorkSheet t={t} open title={t("desktop.failure.details")} close={{}}
    onClose={() => setOpenDetailsSheet(undefined)} getReturnFocusTarget={() => detailsOpener.current?.isConnected ? detailsOpener.current : null}>{openDetailsSheet.content}</WorkSheet> : null;
  // An error is announced as an alert, as the bad Notice above the view was; other facts are a status. The text is keyed
  // by role, so an alert always mounts as a new node (announced) while a status-to-status change updates in place.
  const role = fact?.kind === "error" ? "alert" : "status";
  // Always mounted: the slot changes in place and never moves the band layout.
  const slot = (actions: ComponentChildren) => <div class="status-notice" data-band-notice={fact?.kind ?? ""} data-tone={fact?.kind === "error" ? "bad" : undefined}>
    {!text ? null : phone ? <span key={role} class="status-notice-text"><span data-truncatable role={role}>{text}</span></span>
      : <Tooltip key={role} label={text} className="status-notice-text"><span data-truncatable role={role} tabIndex={0}>{text}</span></Tooltip>}
    {actions}
  </div>;
  if (phone) {
    const open = anchor?.isConnected === true;
    const follow = () => { anchor?.focus(); close(); };
    return <footer ref={extent} class="status status-phone">
      {/* Without advice or a band fact nothing is left to open: the word stays in its place as plain text. */}
      {askedInView && !fact ? <span class="status-phone-word">{mark}</span> : <Button variant="plain" class="status-phone-trigger" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={event => setAnchor(event.currentTarget)}>{mark}</Button>}
      {slot(null)}
      <Popover open={open && !(askedInView && !fact)} anchor={anchor} onClose={close} className="status-phone-popover" focusOnOpen>
        <div id={id} class="status-phone-details">
          {askedInView ? null : <><span>{connected ? t("conn.live") : guidance}</span>{setup(follow)}</>}
          {status === "mismatch" && releaseNotes(follow)}
          {fact ? <><span data-tone={fact.kind === "error" ? "bad" : undefined}>{text}</span>{slotActions(close)}</> : null}
        </div>
      </Popover>
      {sheet}
    </footer>;
  }
  return <footer ref={extent} class={`status${connected ? "" : " status-attention"}`}>
    {connected && coreStatus ? coreStatus : mark}
    {guidance ? <span>{guidance}</span> : null}
    {status === "mismatch" ? releaseNotes() : status === "disconnected" && !askedInView ? setup() : null}
    {slot(slotActions())}
    <div class="right">{connected ? <span>{t("conn.live")}</span> : null}<ShellToggleSlot>{panelToggle}</ShellToggleSlot></div>
    {sheet}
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
