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
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { Message } from "../system/components/Message";
import { WorkSheet } from "../system/components/WorkSheet";
import type { ShellStopTarget } from "./conversation-surface-state";

import type { PanelPlacement } from "./app-frame-state";

/** Data for the sheet toggle; `PanelToggle` renders it at the header or footer site. */
export type PanelOpener = { slot: "header" | "footer"; expanded: boolean; ref: RefObject<HTMLButtonElement>; toggle(): void };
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

export function ConversationSurfaceView({ t, root, admitted, diagnostic, createThread, history, historyFallback, status, held, unconfirmed, composer,
  panel, panelView, panelCollapsed, panelBounds, resizePanel, sheetLabel, focusSheetClose,
  shellStop, closeShellStop, returnShellFocus, confirmShellStop }: {
  t: AppModel["t"]["value"]; root?: Ref<HTMLDivElement>; admitted: boolean; diagnostic?: Reader["diagnostic"]["value"];
  createThread(): void; history?: ComponentChildren; historyFallback?: ComponentChildren; status: ComponentChildren; held?: ComponentChildren; unconfirmed?: ComponentChildren; composer?: ComponentChildren;
  panel?: ComponentChildren; panelView: ConversationPanel; panelCollapsed: boolean; panelBounds?: WidthBounds | undefined; resizePanel?: ((width: number) => void) | undefined;
  sheetLabel?: string | undefined; focusSheetClose: boolean;
  shellStop?: ShellStopTarget | undefined; closeShellStop(): void; returnShellFocus(): HTMLElement | null; confirmShellStop(executionId: string): void;
}) {
  const chromeExtent = useShellExtent<HTMLDivElement>("block");
  return <>
    <div ref={root} class="convo" data-conversation-panel={panelView.kind}>
      {diagnostic ? <output hidden data-window-diagnostic="true"
        data-reason={diagnostic.reason} data-generation={diagnostic.generation} data-revision={diagnostic.revision ?? ""} data-owner-epoch={diagnostic.ownerEpoch} /> : null}
      {admitted ? history : null}
      <div class="conversation-column-chrome" ref={chromeExtent}>
        {admitted ? historyFallback : <EmptyState role="empty.noThread" title={t("convo.noThread")} body={t("convo.noThreadBody")}>
          <Button variant="primary" onClick={createThread}>{t("action.new")}</Button>
        </EmptyState>}
        {status}
        {admitted ? <>{held}{unconfirmed}<div class="dock">{composer}</div></> : null}
        {"opener" in panelView && panelView.opener.slot === "footer" ? <div class="compact-panel-footer"><ShellFooter side="right"><PanelToggle t={t} opener={panelView.opener} /></ShellFooter></div> : null}
      </div>
    </div>
    {panelView.kind === "docked" && resizePanel && panelBounds ? <LayoutSeparator side="right" label={t("panel.resize")} controls="conversation-right-panel"
      width={panelBounds.width} min={panelBounds.min} max={panelBounds.max}
      disabled={panelCollapsed} onWidth={resizePanel} /> : null}
    {panelView.kind === "docked" || panelView.kind === "sheet-closed" ? panel : null}
    {panelView.kind === "sheet-open" ? <WorkSheet open title={sheetLabel ? `${t("panel.title")}: ${sheetLabel}` : t("panel.title")}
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

export function SavedMessageView({ t, phone, threadId, nodeId, mark, ...message }: Omit<ComponentProps<typeof Message>, "actions" | "actionMenu"> & {
  t: AppModel["t"]["value"]; phone: boolean; threadId: string | undefined; nodeId: string; mark?: ComponentChildren;
}) {
  const point = threadId === undefined ? undefined : formatRoute({ view: "branches", threadId, nodeId });
  return <Message {...message}
    actionMenu={phone && point ? { label: t("convo.messageMenu"), entries: [{ key: "branch-rewind", icon: "branch.rewindFromMessage", label: t("branches.fromHere"), href: point }] } : undefined}
    actions={mark || (!phone && point) ? <>{mark}{!phone && point ? <Tooltip className="message-rewind" label={t("branches.fromHere")}><Button variant="ghost" icon href={point} label={t("branches.fromHere")}><Icon role="branch.rewindFromMessage" size="small" /></Button></Tooltip> : null}</> : undefined} />;
}
