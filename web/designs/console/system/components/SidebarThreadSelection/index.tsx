import type { ThreadActions } from "../../../../../ui-core/src/branching";
import { returnFocusAfterCommit, visibleFocusTarget } from "../../focus";
import { useRef } from "preact/hooks";
import { DELETE_SET_LIMIT } from "../../../../../data/src";
import type { AppModel } from "../../../../../ui-core/src";
import { Tooltip } from "../Tooltip";
import { useRowMenu } from "../useRowMenu";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { RowCheckbox } from "../SelectRow";
import { SelectionBar } from "../SelectionBar";
import { Notice } from "../Notice";
import { ThreadDeleteDialog } from "../ThreadDeleteDialog";

/** Keeps selection keyed by Thread ID instead of by the sidebar's visible row copies. */
export function useSidebarThreadSelection(model: AppModel, actions: ThreadActions, getHeading: () => HTMLElement | null) {
  const t = model.t.value;
  const { session, choosing: selecting, reviewing, selected, descendants: includeDescendants, archive } = actions.selection.value;
  const archiveRunning = archive?.kind === "pending";
  const archiveResult = archive?.kind === "result" ? archive : undefined;
  const archiveError = archive?.kind === "error" ? archive.message : undefined;
  const archivedIds = [...selected].filter(([, item]) => item.archived).map(([id]) => id);
  const activeIds = [...selected].filter(([, item]) => !item.archived).map(([id]) => id);
  const startControl = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const update = (change: Partial<typeof actions.selection.value>) => actions.scope.admit(() => {
    const current = actions.selection.peek();
    if (current.session === session) actions.selection.value = { ...current, ...change };
  });
  const toggle = (id: string, title: string, archived: boolean) => {
    const next = new Map(actions.selection.peek().selected);
    if (!next.delete(id)) {
      if (next.size >= DELETE_SET_LIMIT) return;
      next.set(id, { title, archived });
    }
    update({ selected: next });
  };
  const label = t("sidebar.threadActions");
  const menu = useRowMenu(!selecting ? { label, entries: [{ key: "select", label: t("thread.deleteSetSelect"), icon: "action.selectThreads", onSelect: () => actions.scope.admit(() => { update({ choosing: true, session: {} }); returnFocusAfterCommit(getHeading, document.activeElement); }) }] } : undefined);
  const more = useRowMenu(selecting ? { label, entries: [{ key: "descendants", label: t("org.descendants"), checked: includeDescendants, keepOpen: true, onSelect: () => update({ descendants: !includeDescendants }) }] } : undefined);
  return {
    selecting,
    // App callbacks share a render scope with this object. Keep mounted VNodes out of it.
    start: () => !selecting ? <div data-row-menu-owner ref={startControl}><Tooltip label={label}>{menu.trigger}</Tooltip>{menu.menu}</div> : null,
    bar: () => selecting ? <>
      <SelectionBar text={t("org.selected", { n: selected.size })}>
      {activeIds.length ? <Button variant="ghost" icon label={t("action.archive")} disabled={archiveRunning} onClick={() => void actions.archive("archive", activeIds, session)}><Icon role="action.archive" size="small" /></Button> : null}
      {archivedIds.length ? <Button variant="ghost" icon label={t("org.unarchive")} disabled={archiveRunning} onClick={() => void actions.archive("unarchive", archivedIds, session)}><Icon role="action.unarchive" size="small" /></Button> : null}
      <Button variant="ghost" icon label={t("thread.deleteSetAction")} buttonRef={opener} disabled={!selected.size} onClick={() => update({ reviewing: true })}><Icon role="action.delete" size="small" /></Button>
      <div data-row-menu-owner>{more.trigger}{more.menu}</div>
      <Button variant="ghost" onClick={event => { update({ selected: new Map(), choosing: false, session: undefined, reviewing: false, archive: undefined, descendants: true }); returnFocusAfterCommit(() => visibleFocusTarget(startControl.current?.querySelector("button")) ?? getHeading(), event.currentTarget); }}>{t("common.close")}</Button>
      </SelectionBar>
      {archiveError ? <Notice tone="bad">{t("org.failed", { message: archiveError })}</Notice> : null}
      {archiveResult ? <Notice>{t(archiveResult.verb === "archive" ? "org.archivedResult" : "org.unarchivedResult", { n: (archiveResult.verb === "archive" ? archiveResult.result.archived : archiveResult.result.unarchived)?.length ?? 0, already: archiveResult.result.already?.length ?? 0 })}{archiveResult.result.not_found?.length ? ` ${t("org.notFound", { n: archiveResult.result.not_found.length })}` : ""}</Notice> : null}
    </> : null,
    checkbox: (id: string, title: string, archived: boolean) => selecting ? <RowCheckbox
      checked={selected.has(id)} label={t("org.selectOne", { title })}
      disabled={selected.size >= DELETE_SET_LIMIT && !selected.has(id)} onToggle={() => toggle(id, title, archived)}
    /> : null,
    dialog: (titleOf: (id: string) => string | undefined) => reviewing ? <ThreadDeleteDialog model={model} actions={actions} target={{
      threadIds: [...selected.keys()],
      readSelection: () => actions.selection.peek().session === session ? [...actions.selection.peek().selected.keys()] : [],
      titleOf: id => titleOf(id) ?? selected.get(id)?.title,
      onAccepted: ids => {
        const current = actions.selection.peek();
        if (current.session !== session) return;
        const next = new Map(current.selected);
        for (const id of ids) if (next.get(id) === selected.get(id)) next.delete(id);
        update(next.size ? { selected: next } : { selected: next, choosing: false, reviewing: false, session: undefined, archive: undefined, descendants: true });
        model.onThreadSetDeleted(ids);
      },
    }} getReturnFocusTarget={() => visibleFocusTarget(opener.current) ?? getHeading()}
      onClose={() => update({ reviewing: false })} /> : null,
  };
}
