import { ConversationHistory, type HistorySource } from "./Conversation";
import { useShellExtent } from "../system/shell-extent";
import type { WidthBounds } from "../system/layout";
import { useRef } from "preact/hooks";
import type { ComponentChildren, ComponentProps, Ref, RefObject } from "preact";
import { formatRoute, type AppModel } from "../../../ui-core/src";
import { visibleFocusTarget } from "../system/focus";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { Tooltip } from "../system/components/Tooltip";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";
import { EmptyState } from "../system/components/EmptyState";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { ShellToggle } from "../system/components/ShellToggle";
import { Message } from "../system/components/Message";
import { SheetParts, WorkSheet } from "../system/components/WorkSheet";
import type { ShellStopTarget } from "./conversation-surface-state";

import type { PanelPlacement } from "./app-frame-state";

/** Data for the sheet toggle; `PanelToggle` renders it in the phone header or in the bottom band's `ShellToggleSlot`. */
export type PanelOpener = { slot: "header" | "band"; expanded: boolean; ref: RefObject<HTMLButtonElement>; toggle(): void };
export type ConversationPanel =
  | { kind: "absent" }
  | { kind: "docked" }
  | { kind: "sheet-closed"; opener: PanelOpener; open(): void }
  | { kind: "sheet-open"; opener: PanelOpener; close(): void; returnFocus(): HTMLElement | null };

export function useConversationPanel({ placement, admittedThread, requestedThread, open, close }: {
  placement: PanelPlacement; admittedThread: string | undefined; requestedThread: string | undefined;
  open(): void; close(): void;
}): ConversationPanel {
  const ref = useRef<HTMLButtonElement>(null);
  if (!admittedThread) return { kind: "absent" };
  if (placement === "dock") return { kind: "docked" };
  const expanded = admittedThread === requestedThread;
  const opener: PanelOpener = { slot: placement, expanded, ref, toggle: expanded ? close : open };
  return expanded ? { kind: "sheet-open", opener, close, returnFocus: () => visibleFocusTarget(ref.current) }
    : { kind: "sheet-closed", opener, open };
}

export function PanelToggle({ t, opener }: { t: AppModel["t"]["value"]; opener: PanelOpener }) {
  return <ShellToggle panel dialog={opener.slot === "header"} buttonRef={opener.ref} expanded={opener.expanded}
    label={t(opener.expanded ? "panel.collapse" : "panel.expand")} onClick={opener.toggle}
    {...(opener.slot === "header" ? { placement: "phone-header" as const } : {})} />;
}

type Reader = NonNullable<AppModel["longReader"]["value"]>;

export function ConversationSurfaceView({ t, language, root, admitted: handleAdmitted, openError, pending, diagnostic, createThread, history, historyFallback, status, held, composer,
  panel, panelView, panelCollapsed, panelBounds, resizePanel, sheetLabel, focusSheetClose,
  shellStop, closeShellStop, returnShellFocus, confirmShellStop }: {
  t: AppModel["t"]["value"]; language: string; root?: Ref<HTMLDivElement>; admitted: boolean; openError?: string | undefined;
  /** No Thread is chosen and the sidebar cannot answer its first one yet: the History's loading blocks, not the empty state (Studio issue 587). */
  pending?: boolean | undefined;
  diagnostic?: Reader["diagnostic"]["value"];
  createThread?(): void; history?: HistorySource; historyFallback?: "loading" | "unsupported"; status?: ComponentChildren; held?: ComponentChildren; composer?: ComponentChildren;
  panel?: ComponentChildren; panelView: ConversationPanel; panelCollapsed?: boolean; panelBounds?: WidthBounds | undefined; resizePanel?: ((width: number) => void) | undefined;
  sheetLabel?: string | undefined; focusSheetClose?: boolean;
  shellStop?: ShellStopTarget | undefined; closeShellStop?(): void; returnShellFocus?(): HTMLElement | null; confirmShellStop?(executionId: string): void;
}) {
  const chromeExtent = useShellExtent<HTMLDivElement>("block");
  // A refused open takes the place of the Thread in the body until the next navigation clears it (#552).
  const admitted = handleAdmitted && !openError;
  return <>
    <div ref={root} class="convo" data-conversation-panel={panelView.kind}>
      {diagnostic ? <output hidden data-window-diagnostic="true"
        data-reason={diagnostic.reason} data-generation={diagnostic.generation} data-revision={diagnostic.revision ?? ""} data-owner-epoch={diagnostic.ownerEpoch} /> : null}
      {/* A History fallback (loading rows, unsupported owner) is a History state: it fills the History viewport, so the chrome keeps its idle place (#547). */}
      {admitted ? historyFallback ? <div class="conversation-history-fallback"><ConversationHistoryView t={t} history={{kind: historyFallback}} /></div> : history && <ConversationHistory source={history} />
        : !openError && pending ? <div class="conversation-history-fallback"><ConversationHistoryView t={t} history={{ kind: "loading" }} /></div> : null}
      <div class="conversation-column-chrome" ref={chromeExtent}>
        {admitted ? null : openError ? <EmptyState role="empty.noThread" title={t("convo.openFailed")} body={openError} />
          : pending ? null : <EmptyState role="empty.noThread" title={t("convo.noThread")} body={t("convo.noThreadBody")}>
            {createThread && <Button variant="primary" onClick={createThread}>{t("action.new")}</Button>}
          </EmptyState>}
        {admitted ? <>{status}{held}{composer && <div class="dock">{composer}</div>}</> : null}
      </div>
    </div>
    {panelView.kind === "docked" && resizePanel && panelBounds ? <LayoutSeparator side="right" label={t("panel.resize")} controls="conversation-right-panel"
      width={panelBounds.width} min={panelBounds.min} max={panelBounds.max}
      disabled={panelCollapsed} onWidth={resizePanel} /> : null}
    {panelView.kind === "docked" || panelView.kind === "sheet-closed" ? panel : null}
    {panelView.kind === "sheet-open" ? <WorkSheet t={t} open title={sheetLabel ? `${t("panel.title")}: ${sheetLabel}` : t("panel.title")}
      close={{ focus: focusSheetClose ? "initial" : undefined }} onClose={panelView.close}
      getReturnFocusTarget={panelView.returnFocus}>{panel}</WorkSheet> : null}
    {shellStop && closeShellStop && returnShellFocus && confirmShellStop ? <WorkSheet t={t} open role="alertdialog" dismissOnOutside={false} title={t("sheet.title.stopShell")}
      close={{ placement: "compact-footer", focus: "initial", cancel: { label: t("core.cancel") } }} describedBy="shell-stop-description" onClose={closeShellStop} getReturnFocusTarget={returnShellFocus}
      confirmation={{ label: t("sheet.title.stopShell"), visible: true, activate: () => confirmShellStop(shellStop.executionId) }}>
      <SheetParts t={t} language={language} title={t("sheet.title.stopShell")} effect={t("sheet.shell.effect")} effectId="shell-stop-description"
        facts={[{ family: "property", id: "command", label: t("sheet.command"), value: { kind: "command", command: shellStop.command } }]} />
    </WorkSheet> : null}
  </>;
}

export type ConversationHistoryInput = { kind: "unsupported" } | { kind: "loading" } | { kind: "window"; content: ComponentChildren };

export function ConversationHistoryView({ t, history }: { t: AppModel["t"]["value"]; history: ConversationHistoryInput }) {
  switch (history.kind) {
    case "unsupported": return <Notice tone="bad" title={t("convo.unsupportedOwner")} />;
    case "loading": return <LoadingRows label={t("convo.loading")} rows={5} />;
    case "window": return <>{history.content}</>;
  }
}

export function SavedMessageView({ t, phone, threadId, nodeId, mark, ...message }: Omit<ComponentProps<typeof Message>, "actions" | "actionMenu"> & {
  t: AppModel["t"]["value"]; phone: boolean; threadId: string | undefined; nodeId: string; mark?: ComponentChildren;
}) {
  const point = threadId === undefined ? undefined : formatRoute({ view: "branches", threadId, nodeId });
  return <Message {...message}
    actionMenu={phone && point ? { label: t("convo.messageMenu"), entries: [{ key: "branch-rewind", icon: "branch.rewindFromMessage", label: t("branches.fromHere"), href: point }] } : undefined}
    actions={mark || (!phone && point) ? <>{mark}{!phone && point ? <Tooltip className="message-rewind" label={t("branches.fromHere")}><Button variant="ghost" icon href={point} label={t("branches.fromHere")}><Icon role="branch.rewindFromMessage" size="small" /></Button></Tooltip> : null}</> : undefined} />;
}
