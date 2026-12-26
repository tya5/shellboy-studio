import { refusalWords } from "../../../../../ui-core/src/refusal-words";
import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { returnFocusAfterCommit, visibleFocusTarget } from "../../focus";
import { useId, useMemo, useRef } from "preact/hooks";
import { rowsOf } from "../../../../../ui-core/src/threads";
import { DELETE_SET_LIMIT } from "../../../../../data/src";
import type { AppModel } from "../../../../../ui-core/src";
import { Tooltip } from "../Tooltip";
import { RowMenu, RowMenuTrigger, useRowMenu } from "../useRowMenu";
import { Button, IconButton } from "../Button";
import { Icon } from "../Icon";
import { RowCheckbox } from "../ListRow";
import { SelectionBar } from "../SelectionBar";
import { Notice } from "../Notice";
import { ThreadDeleteDialog } from "../ThreadDeleteDialog";
import { running } from "../../connection-status";

/**
 * Keeps selection keyed by Thread ID instead of by the sidebar's visible row copies.
 * Returns data and handlers only; the Sidebar* components below render from it.
 */
export function useSidebarThreadSelection(model: AppModel, actions: ThreadActions, getHeading: () => HTMLElement | null) {
  const selecting = !!actions.selection.value.session;
  const limitDescription = useId();
  const startControl = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  return { model, actions, getHeading, selecting, limitDescription, startControl, opener };
}

export type SidebarThreadSelectionState = ReturnType<typeof useSidebarThreadSelection>;
type Props = { selection: SidebarThreadSelectionState };

function facts({ model, actions }: SidebarThreadSelectionState) {
  const { session, reviewing, selected, descendants, archive } = actions.selection.value;
  return { t: model.t.value, session, reviewing, selected, descendants, archive, atLimit: selected.size >= DELETE_SET_LIMIT };
}

/** The sidebar heading's Select entry; nothing while selecting. */
export function SidebarSelectionStart({ selection }: Props) {
  const { actions, getHeading, startControl } = selection;
  const { t, session } = facts(selection);
  const label = t("sidebar.threadActions");
  const menu = useRowMenu(!session ? { label, entries: [{ key: "select", label: t("thread.deleteSetSelect"), icon: "action.selectThreads", onSelect: () => { if (actions.startSelection()) returnFocusAfterCommit(getHeading, document.activeElement); } }] } : undefined);
  return !session ? <div data-row-menu-owner ref={startControl}><Tooltip label={label}><RowMenuTrigger menu={menu} /></Tooltip><RowMenu menu={menu} /></div> : null;
}

/** The SelectionBar, its limit caption and archive receipts; nothing unless selecting. */
export function SidebarSelectionBar({ selection }: Props) {
  const { actions, getHeading, startControl, opener, limitDescription } = selection;
  const { t, session, selected, descendants: includeDescendants, archive, atLimit } = facts(selection);
  const more = useRowMenu(session ? { label: t("sidebar.threadActions"), entries: [{ key: "descendants", label: t("org.descendants"), checked: includeDescendants, keepOpen: true, onSelect: () => actions.toggleSelectionDescendants(session) }] } : undefined);
  if (!session) return null;
  const archiveRunning = archive?.kind === "pending";
  const archiveResult = archive?.kind === "result" ? archive : undefined;
  const archiveError = archive?.kind === "error" ? refusalWords(t, archive.verb === "archive" ? "thread.archive" : "thread.unarchive", archive.error) : undefined;
  const archivedIds = [...selected].filter(([, item]) => item.archived).map(([id]) => id);
  const activeIds = [...selected].filter(([, item]) => !item.archived).map(([id]) => id);
  return <>
    <SelectionBar text={t("org.selected", { n: selected.size })}>
    {activeIds.length ? <Button tooltipSlot variant="ghost" icon label={t("action.archive")} actionTooltip={t("action.archive")} state={archiveRunning ? running(t("activity.actionPending")) : undefined} onClick={() => void actions.archive("archive", activeIds, session)}><Icon role="action.archive" size="small" /></Button> : null}
    {archivedIds.length ? <Button tooltipSlot variant="ghost" icon label={t("org.unarchive")} actionTooltip={t("org.unarchive")} state={archiveRunning ? running(t("activity.actionPending")) : undefined} onClick={() => void actions.archive("unarchive", archivedIds, session)}><Icon role="action.unarchive" size="small" /></Button> : null}
    <Button tooltipSlot variant="ghost" icon label={t("thread.deleteSetAction")} actionTooltip={t("thread.deleteSetAction")} buttonRef={opener} reason={!selected.size ? t("org.selectThreadFirst") : undefined} onClick={() => actions.reviewSelectedDelete(session, true)}><Icon role="action.delete" size="small" /></Button>
    <div data-row-menu-owner><RowMenuTrigger menu={more} /><RowMenu menu={more} /></div>
    <IconButton glyph="settings.close" label={t("common.close")} onClick={event => { if (actions.closeSelection(session)) returnFocusAfterCommit(() => visibleFocusTarget(startControl.current?.querySelector("button")) ?? getHeading(), event.currentTarget); }} />
    </SelectionBar>
    {atLimit ? <p class="muted caption" id={limitDescription}>{t("org.selectionLimit", { n: DELETE_SET_LIMIT })}</p> : null}
    {archiveError ? <Notice tone="bad">{archiveError}</Notice> : null}
    {archiveResult ? <Notice>{t(archiveResult.verb === "archive" ? "org.archivedResult" : "org.unarchivedResult", { n: (archiveResult.verb === "archive" ? archiveResult.result.archived : archiveResult.result.unarchived)?.length ?? 0, already: archiveResult.result.already?.length ?? 0 })}{archiveResult.result.not_found?.length ? ` ${t("org.notFound", { n: archiveResult.result.not_found.length })}` : ""}</Notice> : null}
  </>;
}

/** One sidebar row's checkbox; nothing unless selecting. */
export function SidebarSelectionCheckbox({ selection, id, title, archived }: Props & { id: string; title: string; archived: boolean }) {
  const { actions, limitDescription } = selection;
  const { t, session, selected, atLimit } = facts(selection);
  return session ? <RowCheckbox
    checked={selected.has(id)} label={t("org.selectOne", { title })}
    disabled={atLimit && !selected.has(id)} disabledDescriptionId={limitDescription} onToggle={() => actions.toggleSelectedThread(session, id, title, archived)}
  /> : null;
}

/** The exact-set delete preview while reviewing. */
export function SidebarSelectionDialog({ selection }: Props) {
  const { model, actions, getHeading, opener } = selection;
  const { session, reviewing, selected } = facts(selection);
  // The selected Threads' rows by ID (Studio issue 612); the selection's own row stands in for one the store lacks.
  const ids = [...selected.keys()], key = JSON.stringify(ids);
  const rows = useMemo(() => rowsOf(model.data, () => ids), [model.data, key]);
  const shown = reviewing ? rows.value : undefined;
  return reviewing ? <ThreadDeleteDialog model={model} actions={actions} target={{
    threadIds: [...selected.keys()],
    session,
    titleOf: id => shown?.get(id)?.summary.title ?? selected.get(id)?.title,
    claimClosedFailure: () => actions.deleteOutcome.claim(),
  }} getReturnFocusTarget={() => visibleFocusTarget(opener.current) ?? getHeading()}
    onClose={() => actions.reviewSelectedDelete(session, false)} /> : null;
}
