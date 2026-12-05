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

export type ConversationPanelSheet = {
  footer?: ComponentChildren;
  close(): void;
  returnFocus(): HTMLElement | null;
};

export function useConversationPanelSheet({ t, narrow, admitted, open, headerExpanded, toggle, close }: {
  t: AppModel["t"]["value"]; narrow: boolean; admitted: boolean; open: boolean; headerExpanded: boolean;
  toggle(): void; close(): void;
}) {
  const header = useRef<HTMLButtonElement>(null);
  const footer = useRef<HTMLButtonElement>(null);
  const surface: ConversationPanelSheet = {
    footer: admitted ? <div class="compact-panel-footer"><ShellFooter side="right"><ShellToggle panel buttonRef={footer} expanded={open}
      label={t(open ? "panel.collapse" : "panel.expand")} onClick={toggle} /></ShellFooter></div> : undefined,
    close,
    returnFocus: () => visibleFocusTarget((narrow ? header : footer).current),
  };
  return {
    surface,
    headerToggle: admitted ? <ShellToggle panel dialog placement="phone-header" buttonRef={header} expanded={headerExpanded}
      label={t(headerExpanded ? "panel.collapse" : "panel.expand")} onClick={toggle} /> : undefined,
  };
}

const noPanelFocus = () => null;

type Reader = NonNullable<AppModel["longReader"]["value"]>;

export function ConversationSurfaceView({ t, root, admitted, diagnostic, createThread, history, status, unconfirmed, composer,
  panel, panelCollapsed, panelWidth, resizePanel, phonePanel, sheetLabel, focusSheetClose, panelSheet,
  shellStop, closeShellStop, returnShellFocus, confirmShellStop }: {
  t: AppModel["t"]["value"]; root?: Ref<HTMLDivElement>; admitted: boolean; diagnostic?: Reader["diagnostic"]["value"];
  createThread(): void; history?: ComponentChildren; status: ComponentChildren; unconfirmed?: ComponentChildren; composer?: ComponentChildren;
  panel?: ComponentChildren; panelCollapsed: boolean; panelWidth?: number | undefined; resizePanel?: ((width: number) => void) | undefined;
  phonePanel: boolean; sheetLabel?: string | undefined; focusSheetClose: boolean;
  panelSheet?: ConversationPanelSheet | undefined;
  shellStop?: ShellStopTarget | undefined; closeShellStop(): void; returnShellFocus(): HTMLElement | null; confirmShellStop(executionId: string): void;
}) {
  return <>
    <div ref={root} class="convo">
      {diagnostic ? <output hidden data-window-diagnostic="true"
        data-reason={diagnostic.reason} data-generation={diagnostic.generation}
        data-revision={diagnostic.revision ?? ""} data-owner-epoch={diagnostic.ownerEpoch} /> : null}
      {admitted ? history : <EmptyState role="empty.noThread" title={t("convo.noThread")} body={t("convo.noThreadBody")}>
        <Button variant="primary" onClick={createThread}>{t("action.new")}</Button>
      </EmptyState>}
      {status}
      {admitted ? <>{unconfirmed}<div class="dock">{composer}</div></> : null}
      {admitted ? panelSheet?.footer : null}
    </div>
    {admitted && !phonePanel && resizePanel ? <LayoutSeparator side="right" label={t("panel.resize")} controls="conversation-right-panel"
      width={readRightPanelWidth(panelWidth)} min={RIGHT_PANEL_WIDTH_MIN} max={RIGHT_PANEL_WIDTH_MAX}
      disabled={panelCollapsed} onWidth={resizePanel} /> : null}
    {admitted && !phonePanel ? panel : null}
    {admitted && phonePanel ? <WorkSheet open title={sheetLabel ? `${t("panel.title")} · ${sheetLabel}` : t("panel.title")}
      close={{ label: t("common.close"), focus: focusSheetClose ? "initial" : undefined }} onClose={() => panelSheet?.close()}
      getReturnFocusTarget={panelSheet?.returnFocus ?? noPanelFocus}>{panel}</WorkSheet> : null}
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
