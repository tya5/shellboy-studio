import { useShellExtent } from "../system/shell-extent";
import { useRef } from "preact/hooks";
import type { ComponentChildren, ComponentProps, Ref } from "preact";
import { formatRoute, readRightPanelWidth, RIGHT_PANEL_WIDTH_MIN, RIGHT_PANEL_WIDTH_MAX, type AppModel } from "../../../ui-core/src";
import { visibleFocusTarget } from "../system/focus";
import { Button } from "../system/components/Button";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";
import { EmptyState } from "../system/components/EmptyState";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { Message } from "../system/components/Message";
import { WorkSheet } from "../system/components/WorkSheet";
import type { ShellStopTarget } from "./conversation-surface-state";

import type { PanelPlacement } from "./app-frame-state";

type PanelOpener = { slot: "header" | "footer"; control: ComponentChildren };
export type ConversationPanel =
  | { kind: "absent" }
  | { kind: "docked" }
  | { kind: "sheet-closed"; opener: PanelOpener; open(): void }
  | { kind: "sheet-open"; opener: PanelOpener; close(): void; returnFocus(): HTMLElement | null };

export function useConversationPanel({ t, placement, admittedThread, requestedThread, open, close }: {
  t: AppModel["t"]["value"]; placement: PanelPlacement; admittedThread: string | undefined; requestedThread: string | undefined;
  open(): void; close(): void;
}): ConversationPanel {
  const ref = useRef<HTMLButtonElement>(null);
  if (!admittedThread) return { kind: "absent" };
  if (placement === "dock") return { kind: "docked" };
  const expanded = admittedThread === requestedThread;
  const control = <ShellToggle panel dialog={placement === "header"} buttonRef={ref} expanded={expanded}
    label={t(expanded ? "panel.collapse" : "panel.expand")} onClick={expanded ? close : open}
    {...(placement === "header" ? { placement: "phone-header" as const } : {})} />;
  const opener = { slot: placement, control };
  return expanded ? { kind: "sheet-open", opener, close, returnFocus: () => visibleFocusTarget(ref.current) }
    : { kind: "sheet-closed", opener, open };
}

type Reader = NonNullable<AppModel["longReader"]["value"]>;

export function ConversationSurfaceView({ t, root, admitted, diagnostic, createThread, history, status, unconfirmed, composer,
  panel, panelView, panelCollapsed, panelWidth, resizePanel, sheetLabel, focusSheetClose,
  shellStop, closeShellStop, returnShellFocus, confirmShellStop }: {
  t: AppModel["t"]["value"]; root?: Ref<HTMLDivElement>; admitted: boolean; diagnostic?: Reader["diagnostic"]["value"];
  createThread(): void; history?: ComponentChildren; status: ComponentChildren; unconfirmed?: ComponentChildren; composer?: ComponentChildren;
  panel?: ComponentChildren; panelView: ConversationPanel; panelCollapsed: boolean; panelWidth?: number | undefined; resizePanel?: ((width: number) => void) | undefined;
  sheetLabel?: string | undefined; focusSheetClose: boolean;
  shellStop?: ShellStopTarget | undefined; closeShellStop(): void; returnShellFocus(): HTMLElement | null; confirmShellStop(executionId: string): void;
}) {
  const emptyExtent = useShellExtent<HTMLButtonElement>("leading");
  const dockExtent = useShellExtent<HTMLDivElement>("block");
  const footerExtent = useShellExtent<HTMLDivElement>("block");
  return <>
    <div ref={root} class="convo" data-conversation-panel={panelView.kind}>
      {diagnostic ? <output hidden data-window-diagnostic="true"
        data-reason={diagnostic.reason} data-generation={diagnostic.generation}
        data-revision={diagnostic.revision ?? ""} data-owner-epoch={diagnostic.ownerEpoch} /> : null}
      {admitted ? history : <EmptyState role="empty.noThread" title={t("convo.noThread")} body={t("convo.noThreadBody")}>
        <Button variant="primary" buttonRef={emptyExtent} onClick={createThread}>{t("action.new")}</Button>
      </EmptyState>}
      {status}
      {admitted ? <>{unconfirmed}<div class="dock" ref={dockExtent}>{composer}</div></> : null}
      {"opener" in panelView && panelView.opener.slot === "footer" ? <div class="compact-panel-footer" ref={footerExtent}><ShellFooter side="right">{panelView.opener.control}</ShellFooter></div> : null}
    </div>
    {panelView.kind === "docked" && resizePanel ? <LayoutSeparator side="right" label={t("panel.resize")} controls="conversation-right-panel"
      width={readRightPanelWidth(panelWidth)} min={RIGHT_PANEL_WIDTH_MIN} max={RIGHT_PANEL_WIDTH_MAX}
      disabled={panelCollapsed} onWidth={resizePanel} /> : null}
    {panelView.kind === "docked" || panelView.kind === "sheet-closed" ? panel : null}
    {panelView.kind === "sheet-open" ? <WorkSheet open title={sheetLabel ? `${t("panel.title")} · ${sheetLabel}` : t("panel.title")}
      close={{ label: t("common.close"), focus: focusSheetClose ? "initial" : undefined }} onClose={panelView.close}
      getReturnFocusTarget={panelView.returnFocus}>{panel}</WorkSheet> : null}
    {shellStop ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("action.shellStop")}
      close={{ label: t("thread.deleteCancel"), focus: "initial" }} describedBy="shell-stop-description" onClose={closeShellStop} getReturnFocusTarget={returnShellFocus}>
      <div class="shell-stop-confirmation"><p id="shell-stop-description">{t("action.shellStopConfirmCommand", { command: shellStop.command })}</p>
        <Button variant="stop" onClick={() => confirmShellStop(shellStop.executionId)}>{t("action.shellStop")}</Button></div>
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

export function AcceptedHistoryNotes({ t, unavailable, overflow }: {
  t: AppModel["t"]["value"]; unavailable: boolean; overflow: boolean;
}) {
  return <>{unavailable ? <div role="status" data-work-scope-rejected="" data-state-source="client" data-state-value="scope-qualification-rejected">CLIENT: {t("work.textUnavailable")} (scope-qualification-rejected)</div> : null}
    {overflow ? <div class="caption muted" data-live-overflow="">{t("convo.handoffLimit")}</div> : null}</>;
}

export function SavedMessageView({ t, phone, threadId, nodeId, mark, ...message }: Omit<ComponentProps<typeof Message>, "actions" | "actionMenu"> & {
  t: AppModel["t"]["value"]; phone: boolean; threadId: string | undefined; nodeId: string; mark?: ComponentChildren;
}) {
  const point = threadId === undefined ? undefined : formatRoute({ view: "branches", threadId, nodeId });
  return <Message {...message}
    actionMenu={phone && point ? { label: t("convo.messageMenu"), entries: [{ key: "branch-rewind", icon: "branch.rewindFromMessage", label: t("branches.fromHere"), href: point }] } : undefined}
    actions={mark || (!phone && point) ? <>{mark}{!phone && point ? <a class="quiet" href={point}>{t("branches.fromHere")}</a> : null}</> : undefined} />;
}
