import type { JSX } from "preact";
import { DocumentTabPanel } from "../system/components/DocumentTabs";
import { ConversationHistory, type HistorySource } from "./Conversation";
import { useShellExtent } from "../system/shell-extent";
import type { WidthBounds } from "../system/layout";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { ComponentChildren, ComponentProps, Ref, RefObject } from "preact";
import { formatRoute, type AppModel } from "../../../ui-core/src";
import { visibleFocusTarget } from "../system/focus";
import { signal } from "@preact/signals-core";
import type { BandFeedback, FeedbackClaim } from "../../../ui-core/src/band-feedback";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { Tooltip } from "../system/components/Tooltip";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";
import { EmptyState } from "../system/components/EmptyState";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { ShellToggle } from "../system/components/ShellToggle";
import { Message } from "../system/components/Message";
import { SheetParts, WorkSheet, type SheetOutcome } from "../system/components/WorkSheet";
import type { ShellStopTarget } from "./conversation-surface-state";

import type { PanelPlacement } from "./app-frame-state";

/** Data for the sheet toggle; `PanelToggle` renders it in the phone header or in the bottom band's `ShellToggleSlot`. */
export type PanelOpener = { slot: "header" | "band"; expanded: boolean; ref: RefObject<HTMLButtonElement>; toggle(): void };
export type ClaimPanelFailure = (action: string, target: string) => FeedbackClaim;
export type ConversationPanel =
  | { kind: "absent" }
  | { kind: "docked" }
  | { kind: "sheet-closed"; opener: PanelOpener; open(): void }
  | { kind: "sheet-open"; opener: PanelOpener; close(): void; returnFocus(): HTMLElement | null; claimFailure?: ClaimPanelFailure; outcome?: SheetOutcome };

export function useConversationPanel({ placement, admittedThread, requestedThread, open, close, band, owner }: {
  placement: PanelPlacement; admittedThread: string | undefined; requestedThread: string | undefined;
  open(): void; close(): void; band?: BandFeedback; owner?: string;
}): ConversationPanel {
  const ref = useRef<HTMLButtonElement>(null);
  const expanded = !!admittedThread && admittedThread === requestedThread && placement !== "dock";
  const entry = useMemo(() => {
    if (!expanded || !band) return;
    let active = true;
    const failure = signal<{ action: string; target: string; text: string; band: FeedbackClaim }>();
    const claimFailure: ClaimPanelFailure = (action, target) => {
      const destination = band.claimPanel(action, target);
      return { settle: text => {
        if (!destination.isCurrent()) return;
        if (!active) { destination.settle(text); return; }
        if (text) failure.value = { action, target, text, band: destination };
        else if (text === undefined) {
          const current = failure.peek();
          if (current?.action === action && current.target === target) failure.value = undefined;
          destination.settle(undefined);
        }
      } };
    };
    return { failure, claimFailure, retire() {
      active = false;
      const current = failure.peek();
      current?.band.settle(current.text);
      failure.value = undefined;
    } };
  }, [expanded, admittedThread, owner, band]);
  useLayoutEffect(() => () => entry?.retire(), [entry]);
  if (!admittedThread) return { kind: "absent" };
  if (placement === "dock") return { kind: "docked" };
  const closeSheet = () => { entry?.retire(); close(); };
  const opener: PanelOpener = { slot: placement, expanded, ref, toggle: expanded ? closeSheet : open };
  if (!expanded) return { kind: "sheet-closed", opener, open };
  const shown = entry?.failure.value;
  return { kind: "sheet-open", opener, close: closeSheet, returnFocus: () => visibleFocusTarget(ref.current),
    ...(entry && { claimFailure: entry.claimFailure }),
    ...(shown && entry && { outcome: { kind: "refused", message: shown.text, dismiss: () => { entry.failure.value = undefined; } } }) };
}

export function PanelToggle({ t, opener }: { t: AppModel["t"]["value"]; opener: PanelOpener }) {
  return <ShellToggle panel dialog={opener.slot === "header"} buttonRef={opener.ref} expanded={opener.expanded}
    label={t(opener.expanded ? "panel.collapse" : "panel.expand")} onClick={opener.toggle}
    {...(opener.slot === "header" ? { placement: "phone-header" as const } : {})} />;
}

type Reader = NonNullable<NonNullable<AppModel["binding"]["value"]>["longReader"]["value"]>;

export function ConversationSurfaceView({ t, language, root, thread, paneId, geometry, activate, inspector, tabStrip, tabPanel, admitted: handleAdmitted, openError, retryOpen, deleted, pending, diagnostic, createThread, history, historyFallback, status, held, composer,
  panel, panelView, externalInspector, panelCollapsed, panelBounds, resizePanel, previewPanel, sheetLabel, focusSheetClose,
  shellStop, closeShellStop, returnShellFocus, confirmShellStop }: {
  t: AppModel["t"]["value"]; language: string; root?: Ref<HTMLDivElement>; thread?: string; paneId?: string; geometry?: JSX.CSSProperties; activate?(): void; inspector?: Ref<HTMLDivElement>; tabStrip?: ComponentChildren; tabPanel?: { id: string; label: string }; admitted: boolean; openError?: string | undefined; retryOpen?(): void; deleted?: boolean;
  /** No Thread is chosen and the sidebar cannot answer its first one yet: the History's loading blocks, not the empty state (Studio issue 587). */
  pending?: boolean | undefined;
  diagnostic?: Reader["diagnostic"]["value"];
  createThread?(): void; history?: HistorySource; historyFallback?: "loading" | "unsupported"; status?: ComponentChildren; held?: ComponentChildren; composer?: ComponentChildren;
  panel?: ComponentChildren; panelView: ConversationPanel; externalInspector?: boolean; panelCollapsed?: boolean; panelBounds?: WidthBounds | undefined; resizePanel?: ((width: number) => void) | undefined; previewPanel?: (width: number | undefined) => void;
  sheetLabel?: string | undefined; focusSheetClose?: boolean;
  shellStop?: ShellStopTarget | undefined; closeShellStop?(): void; returnShellFocus?(): HTMLElement | null; confirmShellStop?(executionId: string): void;
}) {
  const chromeExtent = useShellExtent<HTMLDivElement>("block");
  // A refused open takes the place of the Thread in the body until the next navigation clears it (#552).
  const admitted = handleAdmitted && !openError;
  const body = <>
      {diagnostic ? <output hidden data-window-diagnostic="true"
        data-reason={diagnostic.reason} data-generation={diagnostic.generation} data-revision={diagnostic.revision ?? ""} data-owner-epoch={diagnostic.ownerEpoch} /> : null}
      {/* A History fallback (loading rows, unsupported owner) is a History state: it fills the History viewport, so the chrome keeps its idle place (#547). */}
      {admitted ? historyFallback ? <div class="conversation-history-fallback"><ConversationHistoryView t={t} history={{kind: historyFallback}} /></div> : history && <ConversationHistory source={history} />
        : !openError && pending ? <div class="conversation-history-fallback"><ConversationHistoryView t={t} history={{ kind: "loading" }} /></div> : null}
      <div class="conversation-column-chrome" ref={chromeExtent}>
        {admitted ? null : deleted ? <Notice tone="bad" title={t("convo.deletedTab")} /> : openError ? retryOpen ? <Notice tone="bad" title={t("convo.openFailed")} actions={<Button variant="retry" onClick={retryOpen}>{t("action.retry")}</Button>}>{openError}</Notice>
          : <EmptyState role="empty.noThread" title={t("convo.openFailed")} body={openError} />
          : pending ? null : <EmptyState role="empty.noThread" title={t("convo.noThread")} body={t("convo.noThreadBody")}>
            {createThread && <Button variant="primary" onClick={createThread}>{t("action.new")}</Button>}
          </EmptyState>}
        {admitted ? <>{status}{held}{composer && <div class="dock">{composer}</div>}</> : null}
      </div>
  </>;
  const pressedTab = useRef<HTMLElement | null>(null);
  return <>
    <div ref={root} id={paneId} class="convo" data-conversation-thread={thread} data-conversation-panel={panelView.kind} style={geometry}
      onPointerDownCapture={activate && (event => {
        pressedTab.current = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-conversation-tab]") : null;
        if (!pressedTab.current) activate();
      })} onFocusCapture={activate && (event => { if (event.target !== pressedTab.current) activate(); })}
      onClickCapture={() => { pressedTab.current = null; }}
      onBlurCapture={event => { if (event.target === pressedTab.current) pressedTab.current = null; }}>
      {tabStrip}
      {thread || tabPanel ? <DocumentTabPanel {...tabPanel}>{body}</DocumentTabPanel> : body}
    </div>
    {!externalInspector && panelView.kind !== "absent" ? <ConversationInspectorFrame t={t} inspector={inspector} panel={panel} panelView={panelView}
      panelBounds={panelBounds} panelCollapsed={panelCollapsed} resizePanel={resizePanel} previewPanel={previewPanel} sheetLabel={sheetLabel} focusSheetClose={focusSheetClose} /> : null}
    <ConversationShellStop t={t} language={language} shellStop={shellStop} closeShellStop={closeShellStop} returnShellFocus={returnShellFocus} confirmShellStop={confirmShellStop} />
  </>;
}

type SurfaceProps = ComponentProps<typeof ConversationSurfaceView>;

export function ConversationInspectorFrame({ t, inspector, panel, panelView, panelBounds, panelCollapsed, resizePanel, previewPanel, sheetLabel, focusSheetClose, placement }: Pick<SurfaceProps,
  "t" | "inspector" | "panel" | "panelView" | "panelBounds" | "panelCollapsed" | "resizePanel" | "previewPanel" | "sheetLabel" | "focusSheetClose"> & { placement?: PanelPlacement }) {
  const sheet = placement ? placement !== "dock" : panelView.kind === "sheet-open" || panelView.kind === "sheet-closed";
  const open = panelView.kind === "sheet-open" ? panelView : undefined;
  const returnFocus = useRef<() => HTMLElement | null>(() => null);
  if (open) returnFocus.current = open.returnFocus;
  return <div hidden={panelView.kind === "absent"} ref={inspector} class="conversation-inspector" data-conversation-panel={panelView.kind}>
    {panelView.kind === "docked" && resizePanel && panelBounds ? <LayoutSeparator side="right" label={t("panel.resize")} controls="conversation-right-panel"
      width={panelBounds.width} min={panelBounds.min} max={panelBounds.max}
      disabled={panelCollapsed} onPreview={previewPanel ?? (() => {})} onWidth={resizePanel} /> : null}
    {sheet ? <WorkSheet t={t} open={!!open} title={sheetLabel ? `${t("panel.title")}: ${sheetLabel}` : t("panel.title")}
      close={{ focus: focusSheetClose ? "initial" : undefined }} onClose={() => open?.close()} outcome={open?.outcome}
      getReturnFocusTarget={() => returnFocus.current()}>{panel}</WorkSheet> : panel}
  </div>;
}

export function ConversationShellStop({ t, language, shellStop, closeShellStop, returnShellFocus, confirmShellStop }: Pick<SurfaceProps,
  "t" | "language" | "shellStop" | "closeShellStop" | "returnShellFocus" | "confirmShellStop">) {
  return shellStop && closeShellStop && returnShellFocus && confirmShellStop ? <WorkSheet t={t} open role="alertdialog" dismissOnOutside={false} title={t("sheet.title.stopShell")}
      close={{ placement: "compact-footer", focus: "initial", cancel: { label: t("core.cancel") } }} describedBy="shell-stop-description" onClose={closeShellStop} getReturnFocusTarget={returnShellFocus}
      confirmation={{ label: t("sheet.title.stopShell"), visible: true, activate: () => confirmShellStop(shellStop.executionId) }}>
      <SheetParts t={t} language={language} title={t("sheet.title.stopShell")} effect={t("sheet.shell.effect")} effectId="shell-stop-description"
        facts={[{ family: "property", id: "command", label: t("sheet.command"), value: { kind: "command", command: shellStop.command } }]} />
    </WorkSheet> : null;
}

export type ConversationHistoryInput = { kind: "unsupported" } | { kind: "loading" } | { kind: "window"; content: ComponentChildren };

export function ConversationHistoryView({ t, history }: { t: AppModel["t"]["value"]; history: ConversationHistoryInput }) {
  switch (history.kind) {
    case "unsupported": return <Notice tone="bad" title={t("convo.unsupportedOwner")} />;
    case "loading": return <LoadingRows label={t("convo.loading")} rows={5} />;
    case "window": return <>{history.content}</>;
  }
}

/** Branch or Rewind is one icon action beside Copy at every width (Studio issue 675). */
export function SavedMessageView({ t, threadId, nodeId, mark, ...message }: Omit<ComponentProps<typeof Message>, "actions"> & {
  t: AppModel["t"]["value"]; threadId: string | undefined; nodeId: string; mark?: ComponentChildren;
}) {
  const point = threadId === undefined ? undefined : formatRoute({ view: "branches", threadId, nodeId });
  return <Message {...message}
    actions={mark || point ? <>{mark}{point ? <Tooltip className="message-rewind" label={t("branches.fromHere")}><Button variant="ghost" icon href={point} label={t("branches.fromHere")}><Icon role="branch.rewindFromMessage" size="small" /></Button></Tooltip> : null}</> : undefined} />;
}
