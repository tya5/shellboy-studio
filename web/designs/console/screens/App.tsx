import { ConsoleRegion, sidebarAppSlots } from "../layout/console-regions";
import { useInstalledLayoutApps } from "../layout/installed-apps";

import { RemoteConversation } from "./OwnerSwitch";
import { defaultConsoleLayout } from "../layout";
import { MessageExternalImages } from "../system/components/Message";
import { ThreadInstructionsBinding } from "./thread-settings-destination";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { SchedulerContext } from "../system/scheduler-context";
import { AppFrame, AppSidebar, AppSidebarBand, AppSidebarTools, AppSidebarListStatus, AppSidebarOccurrence, sidebarLinkId } from "./AppFrame";
import { initialFrame, projectFrame, rememberSidebarLink, sidebarFocusLink, transitionFrame, type SidebarPosition } from "./app-frame-state";
import { OverlayHost } from "../system/components/OverlayHost";
import { AppRescue, AppRescueConversation, AppRescuePlacement } from "./app-rescue";
import { useComputed, useSignal } from "@preact/signals";
import { type ComponentChildren, type ComponentProps, type ComponentType, type RefObject } from "preact";
import { visibleFocusTarget } from "../system/focus";
import { AppConnectionFooter, AppQuit, AppStartupChrome, CONNECTION_STATUS_ID, type BandNoticeView } from "./AppConnection";
import { ConnectionStatus, type ControlState, HELD, running } from "../system/connection-status";
import { bandNotice, isDatabaseStage, projectAppConnection, runQuit, transitionAppConnection, type AppConnectionState } from "./app-connection-state";
import { useWorkSheetDialog } from "../system/components/WorkSheet";
import { sidebarAge, useClockPane } from "./clock-display";
import { SetupWarning, StartupTroubleshooting } from "./StartupTroubleshooting";
import { CoreStatusLink } from "./CoreSettings";
import threadListLimits from "../../../data/src/core-thread-list-limits.json";
import { flatList, PAGE_LIMIT, sameRow, type ListFilter, type ListSource, type Handle, type ShellboyData } from "../../../data/src/store";
import type { ThreadSummary } from "../../../data/src/protocol";
import { DEFAULT_CLOSED_SIDEBAR_BANDS } from "../../../ui-core/src/prefs";
import { sidebarTree, type SidebarOccurrence } from "../../../ui-core/src/sidebar";
import { useThreadRows } from "./thread-rows";
import { threadMenuEntries } from "../system/components/thread-menu";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type MutableRef } from "preact/hooks";
import { isImeKeydown, CAPABILITY_TAGS, CAPABILITY_CWDS, CAPABILITY_REPARENT, formatRoute, viewShortcut, navShortcut, panelShortcut, type AppModel, type DesignContext, type ThreadPresentation, type ViewName } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { FilterChips } from "../system/components/FilterChips";
import { FilterMenu } from "../system/components/FilterMenu";
import { Icon, type IconRole } from "../system/components/Icon";
import { MoreMenu } from "../system/components/MoreMenu";
import { NavItem } from "../system/components/NavItem";
import { Notice } from "../system/components/Notice";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { ThreadItemContinuation, ThreadItemGroupStatus, ThreadItemLoadingAnnouncement, ThreadItemLoadingRows } from "../system/components/ThreadItem";
import { ThreadTagEditor } from "../system/components/ThreadTagEditor";
import { ThreadMovePicker } from "../system/components/ThreadMovePicker";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { SidebarSelectionBar, SidebarSelectionCheckbox, SidebarSelectionDialog, SidebarSelectionStart, useSidebarThreadSelection, type SidebarThreadSelectionState } from "../system/components/SidebarThreadSelection";
import { countFact, type CountFact } from "../system/components/StableValue";
import { pendingRelease } from "./StudioUpdates";
import { ThreadHeader } from "./ThreadHeader";
import { Conversation } from "./Conversation";
import { PanelToggle, useConversationPanel } from "./ConversationSurfaceView";
import { Inbox } from "./Inbox";
import { Analytics } from "./Analytics";
import { AppsHost } from "./Apps";
import { Branches } from "./Branches";
import { Settings } from "./Settings";
import { Setup } from "./Setup";
import { SettingsView } from "./SettingsView";
import { AuthPrompt } from "./AuthPrompt";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { layoutWidthStyle, shellWidths, type ShellFacts } from "../system/layout";
import { ownerScope, scopeInfo } from "../../../ui-core/src/owner-connection";
import { panelPageState, readFailed } from "../../../ui-core/src/accepted-page";
import type { Translate } from "../../../ui-core/src/i18n";

const SEARCH_DEBOUNCE_MS = 200;
// Every sidebar scope reserves one tag filter for the Pinned band.
const MAX_SELECTED_TAGS = threadListLimits.maxTags - 1;
const sidebarItem = (link: Element | null | undefined) => link?.closest<HTMLElement>('[role="treeitem"]');
type SidebarNodeProps = { present: (row: ThreadSummary) => ThreadPresentation; scope: Pick<ShellboyData, "listedRow">; instance?: string | null; requestPage(query: SidebarOccurrence["query"], action: "more" | "retry" | "retry-read"): Promise<readonly string[] | undefined>; node: SidebarOccurrence; renderRow: (node: SidebarOccurrence, presentation: ThreadPresentation, group: ComponentChildren, firstLoading: boolean) => ComponentChildren; labels: { loaded?: string; loading: string; retry: string; more: string; failure: string; moreFailure: string; offline: string } };
export function SidebarOccurrenceNode({ present, scope, instance, requestPage, node, renderRow, labels }: SidebarNodeProps) {
  const { parent, archiveMode } = node.query;
  const opener = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState(false);
  type Handoff = { kind: "idle" } | { kind: "pending"; token: object } | { kind: "accepted"; target?: string };
  const claim = useSignal<Handoff>({ kind: "idle" });
  const handoff = claim.value;
  const revoke = () => { if (claim.peek().kind !== "idle") claim.value = { kind: "idle" }; };
  useLayoutEffect(() => revoke, [scope, instance, parent, archiveMode, node.expanded]);
  useLayoutEffect(() => {
    if (handoff.kind !== "accepted" || claim.peek() !== handoff) return;
    if (document.activeElement === opener.current || (focused && (document.activeElement === document.body || !document.activeElement?.isConnected))) {
      const child = node.children.find(child => child.member.thread_id === handoff.target);
      if (child) sidebarItem(document.getElementById(sidebarLinkId(child.occurrence)))?.focus();
      else if (!opener.current?.isConnected) sidebarItem(document.getElementById(sidebarLinkId(node.occurrence)))?.focus();
    }
    setFocused(false);
    revoke();
  }, [handoff, node.children, focused]);
  useLayoutEffect(() => {
    const button = opener.current;
    if (!node.footer && handoff.kind === "idle" && focused && button && document.activeElement === button) {
      sidebarItem(button.closest('[role="group"]'))?.focus();
    }
  }, [node.footer, handoff.kind, focused]);
  const row = useListedRow(scope, node.source, node.member.thread_id);
  const presentation = row && present(row);
  const action = node.page?.action;
  const continuationFailed = readFailed(node.page?.continuationError);
  const readFailedHere = node.readRetryPosition !== undefined;
  const disabled = action === "offline" || node.busy || !node.footer || handoff.kind !== "idle";
  const firstLoading = node.expanded && !!node.page?.firstLoading && !readFailedHere && action !== "offline";
  const placeholderRows = firstLoading && node.totals?.count !== undefined ? Math.min(node.totals.count, PAGE_LIMIT) : 0;
  const continuationState = action === "offline" ? { kind: "unavailable", by: CONNECTION_STATUS_ID } as const
    : node.busy || handoff.kind === "pending" ? running(labels.loading) : disabled ? HELD : undefined;
  const hadPending = useRef(false);
  const [announcement, announce] = useState("");
  useEffect(() => {
    if (!node.expanded || firstLoading) announce("");
    else if (hadPending.current && node.page?.loaded && !node.page.error) announce(labels.loaded ?? "");
    hadPending.current = node.expanded && firstLoading;
  }, [node.expanded, firstLoading, node.page?.loaded, node.page?.error, labels.loaded]);
  const continuePage = () => {
    if (disabled || claim.peek().kind !== "idle") return;
    const token = document.activeElement === opener.current ? {} : undefined;
    if (token) claim.value = { kind: "pending", token };
    void requestPage(node.query, continuationFailed ? "retry" : "more").then(accepted => {
      const current = claim.peek();
      if (current.kind === "pending" && current.token === token) claim.value = { kind: "accepted", target: accepted?.[0] };
    });
  };
  const failureId = `thread-tree-failure-${encodeURIComponent(node.occurrence)}`;
  const group = node.expanded ? <div role="group" aria-label={presentation?.summary.title} aria-busy={node.busy || undefined}>
    {node.readRetryPosition && <Notice lane="tree" tone="bad" treeAction actions={<Button variant="retry" role="treeitem"
      aria-describedby={`${failureId}-read`} aria-level={node.depth + 2} aria-setsize={node.readRetryPosition.setsize} aria-posinset={node.readRetryPosition.posinset} tabIndex={-1}
      state={node.page?.readRetryBlocked ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : node.page?.readRetryBusy ? running(labels.loading) : undefined}
      onClick={() => void requestPage(node.query, "retry-read")}>{labels.retry}</Button>}><span id={`${failureId}-read`}>{labels.failure}</span></Notice>}
    {node.children.map(child => <SidebarOccurrenceNode key={child.occurrence} present={present} scope={scope} instance={instance} requestPage={requestPage} node={child} renderRow={renderRow} labels={labels} />)}
    {placeholderRows ? <ThreadItemLoadingRows rows={placeholderRows} /> : null}
    {action === "offline" && !readFailedHere && !node.footer ? <ThreadItemGroupStatus>{labels.offline}</ThreadItemGroupStatus> : null}
    {node.footer || handoff.kind !== "idle" || focused ? <Notice key="continuation" lane="tree" treeAction tone={continuationFailed ? "bad" : undefined}
      actions={<ThreadItemContinuation key="control" retry={continuationFailed} id={`thread-tree-more-${encodeURIComponent(node.occurrence)}`}
        aria-describedby={continuationFailed ? failureId : undefined} buttonRef={opener} aria-level={node.depth + 2} aria-setsize={node.footerPosition?.setsize}
        aria-posinset={node.footerPosition?.posinset} tabIndex={-1} state={continuationState}
        onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); revoke(); }} onClick={continuePage}>{continuationFailed ? labels.retry : labels.more}</ThreadItemContinuation>}>
      <span id={failureId}>{labels.moreFailure}</span>
    </Notice> : null}
  </div> : null;
  // The member left its list in this same update; the surface drops the node on its next render.
  if (!presentation) return null;
  return renderRow(node, presentation, <>{group}<ThreadItemLoadingAnnouncement message={announcement} /></>, firstLoading);
}

/** A row node reads its own row by key: content-only commits re-render this node alone (Studio issue 593). */
function useListedRow(scope: Pick<ShellboyData, "listedRow">, source: ListSource, id: string): ThreadSummary | undefined {
  const last = useRef<ThreadSummary>();
  return useComputed(() => {
    const next = scope.listedRow(source, id);
    return last.current = next && last.current && sameRow(last.current, next) ? last.current : next;
  }).value;
}

export function App({ context }: { context: DesignContext }) {
  const scheduler = useContext(SchedulerContext);
  return <SchedulerContext.Provider value={context.scheduler ?? scheduler}><MessageExternalImages.Provider value={context.prefs.value.externalImages !== false}><OverlayHost><AppSurface context={context} /></OverlayHost></MessageExternalImages.Provider></SchedulerContext.Provider>;
}

function InboxBadgeDemand({ model }: { model: AppModel }) {
  useEffect(() => model.pending.observe?.(), [model]);
  return null;
}

function AppSurface({ context }: { context: DesignContext }) {
  const scheduler = useContext(SchedulerContext);
  const model = context.model;
  const remote = context.owners?.selected.value ? context.owners : undefined;
  const layout = useInstalledLayoutApps(context.layoutFiles?.arrangement.value ?? defaultConsoleLayout, model.data, model.apps, !remote);
  const renameThread = useRef<(admit: () => ReturnType<NonNullable<typeof model.handle.value>["captureSavedSettings"]>) => void>(null);
  const instructionsOwner = ownerScope(model.data);
  const instructionsScope = { thread: model.handle.value?.threadId,
    instance: scopeInfo(instructionsOwner)?.instance_id };
  const appRef = useRef<HTMLDivElement>(null);
  const sidebarPane = useClockPane();
  const [phonePanel, setPhonePanel] = useState<string>();
  const activityThread = model.coreActivityThread.value;
  const openThread = model.handle.value?.threadId;
  const actions = model.threadActions.value;
  const deleteThread = actions.deletion.value;
  const tagOpener = actions.tagOpener;
  const moveOpener = actions.moveOpener;
  const tagDraft = actions.tagDraft.value;
  const move = actions.move.value;
  const sidebarListRef = useRef<HTMLDivElement>(null);
  const setSidebarPane = useCallback((node: HTMLDivElement | null) => {
    sidebarListRef.current = node;
    sidebarPane.ref(node);
  }, [sidebarPane.ref]);
  const lastSidebarFocus = useRef<string>();
  // Where the last focused link is, so focus can land on whatever takes its place. One entry.
  const sidebarPosition = useRef<SidebarPosition>();

  const sidebarLinks = () => [...(sidebarListRef.current?.querySelectorAll<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? [])];
  const rememberSidebarPosition = (id: string, links = sidebarLinks()) => {
    sidebarPosition.current = rememberSidebarLink(sidebarPosition.current, id, links.map(link => link.id));
  };
  const resolveSidebarLink = (linkId: string, threadId?: string) => {
    const links = sidebarLinks();
    const href = threadId === undefined ? undefined : formatRoute({ view: "conversation", threadId });
    const target = sidebarFocusLink(links.map(link => ({ id: link.id, href: link.getAttribute("href") })), linkId, href, sidebarPosition.current);
    const link = target && links.find(link => link.id === target.id);
    return sidebarItem(link) ?? (target?.direct ? link : undefined) ?? document.getElementById("sidebar-thread-list-heading");
  };
  const t = model.t.value;
  const route = model.route.value;
  useEffect(() => { model.endReportFeedback(); }, [model, route]);
  const [frame, frameIntent] = useReducer(transitionFrame, initialFrame);
  const { settings, query, filters } = frame;
  const setDrawer = (open: boolean) => frameIntent({ type: "drawer", open });
  const shellRef = useRef<HTMLDivElement>(null);
  const [appWidth, setAppWidth] = useState(0);
  const drawerOpener = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const fallback = () => {
    const shell = shellRef.current;
    if (shell?.querySelector('dialog#thread-sidebar:not([open])')) return visibleFocusTarget(drawerOpener.current);
    if (shell?.classList.contains("nav-collapsed")) return visibleFocusTarget(shell.querySelector<HTMLButtonElement>('.shell-toggle-sidebar'));
    return visibleFocusTarget(shell?.querySelector<HTMLElement>('#sidebar-thread-list-heading'));
  };
  const visibleSidebarTarget = (target: HTMLElement | null | undefined) =>
    shellRef.current?.classList.contains("nav-collapsed") && target?.closest('#thread-sidebar') ? null : visibleFocusTarget(target);
  const threadSelection = useSidebarThreadSelection(model, actions, fallback);
  const closeDrawer = () => setDrawer(false);
  const { narrow, panelPlacement, drawerOpen, sidebarVisible, showDestinations } = projectFrame(frame, !!context.prefs.value.navCollapsed, threadSelection.selecting);
  useLayoutEffect(() => {
    const app = appRef.current;
    const shell = shellRef.current;
    if (!app || !shell) return;
    const fit = () => {
      const style = getComputedStyle(shell);
      setAppWidth(app.clientWidth);
      frameIntent({ type: "measure", narrow: style.getPropertyValue("--thread-sidebar-mode").trim() === "drawer",
        compactPanel: style.getPropertyValue("--conversation-panel-mode").trim() === "compact" });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(app);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => model.bindPanelPreference({
    visible: () => panelPlacement === "dock",
    collapsed: () => context.prefs.peek().panelCollapsed === true,
    write: panelCollapsed => context.updatePrefs(() => ({ panelCollapsed })),
  }), [model, context, panelPlacement]);
  useEffect(() => {
    if (!activityThread || activityThread !== openThread) return;
    model.coreActivityThread.value = undefined;
    model.setPanelTab("work");
    if (panelPlacement === "header") setPhonePanel(activityThread);
  }, [activityThread, model, openThread, panelPlacement]);
  const openPanelSheet = useCallback(() => {
    const thread = model.handle.peek()?.threadId;
    if (thread) setPhonePanel(thread);
  }, [model]);
  const closePanelSheet = useCallback(() => setPhonePanel(undefined), []);
  const panelView = useConversationPanel({ placement: panelPlacement, admittedThread: openThread, requestedThread: phonePanel,
    open: openPanelSheet, close: closePanelSheet });
  const panelKind = panelView.kind;
  const dialog = useWorkSheetDialog({ open: drawerOpen, onClose: closeDrawer,
    getReturnFocusTarget: () => drawerOpener.current,
    focusOnOpen: () => drawerClose.current?.focus() });
  const sidebarClock = sidebarPane.visible ? model.coarseNow : undefined;
  const picker = model.modelPicker.value;
  useEffect(() => { if (picker.open && picker.thread !== model.selectedId.value) model.closeModelPicker(); }, [picker.open, picker.thread, model.selectedId.value]);



  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeKeydown(e)
        || document.querySelector('dialog:modal, dialog[open][aria-modal="true"], [role="dialog"][aria-modal="true"]:not([hidden])')) return;
      const target = e.target instanceof Element ? e.target : document.activeElement;
      if (target?.closest('input,textarea,select,[role="textbox"]')
        || (target instanceof HTMLElement && target.isContentEditable)) return;
      if (navShortcut(e) && (document.querySelector(".app")?.clientWidth ?? 0) >= 900) {
        e.preventDefault();
        const navCollapsed = !context.prefs.value.navCollapsed;
        context.updatePrefs(() => ({ navCollapsed }));
        return;
      }
      if (panelShortcut(e) && model.route.peek().view === "conversation" && model.handle.peek()) {
        e.preventDefault();
        if (panelKind === "sheet-closed") openPanelSheet();
        else if (panelKind === "docked") model.togglePanel();
        return;
      }
      const view = viewShortcut(e);
      if (view) {
        e.preventDefault();
        model.showView(view);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [model, context, panelKind, openPanelSheet]);

  useEffect(() => {
    return scheduler.timeout(() => {
      const next: ListFilter = { ...filters, ...(query.trim() ? { query: query.trim() } : {}) };
      const current = model.data.listFilter.peek();
      if (current.query !== next.query || current.archived !== next.archived || current.awaiting !== next.awaiting || current.cwd !== next.cwd
        || JSON.stringify(current.tags) !== JSON.stringify(next.tags)) model.data.setListFilter(next);
    }, SEARCH_DEBOUNCE_MS);
  }, [scheduler, model, query, filters, route.view]);

  const nav = (view: ViewName, role: IconRole, count?: CountFact) => ({ key: view, href: formatRoute({ view }), role, label: t(`view.${view}`), current: route.view === view, ...(count !== undefined ? { count } : {}) });
  const conversationNav = nav("conversation", "nav.conversation");
  const inboxNav = nav("inbox", "nav.inbox", countFact(model.pendingCount.value));
  const moreItems = ([["apps", "nav.apps"], ["branches", "nav.branches"], ["analytics", "nav.analytics"], ["settings", "nav.settings"]] as const).map(([view, role]) => nav(view, role));

  // The surface reads membership only; each row node reads its own row (Studio issue 593).
  const list = model.data.listMembership.value;
  const sidebarSelected = route.view === "conversation" ? model.selectedId.value : undefined;
  const appliedFilter = list.filter;
  const flat = flatList(appliedFilter);
  const pinned = model.data.pinnedMembership.value;
  const pinnedIds = model.data.pinnedThreadIds.value;
  const archive = model.data.archiveMembership.value;
  const listed = list.members;
  const archived = archive.members;
  const closedBands = context.prefs.value.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
  const openParents = context.prefs.value.sidebarOpenParents;
  const childPages = model.data.childMembership.value;
  const childTotals = model.data.childTotals.value;
  // The folded parent's mark: the awaiting read owns who awaits a human (Studio issue 587).
  useLayoutEffect(() => {
    const demand = model.data.trackAwaitingHuman();
    return () => demand.close();
  }, [model.data]);
  const awaiting = model.data.awaitingMembership.value;
  const pinSet = model.data.pinSetAccepted.value;
  const ancestry = model.selectedAncestry.value;
  const { groups, demand: childDemand, totalDemand, revealBands, revealParents, revealRead } = useMemo(() => sidebarTree({ pages: childPages, totals: childTotals, awaiting, ancestry,
    pins: pinned, pinIds: pinnedIds, pinSet, listed: listed ?? [], archived: archived ?? [], flat, selected: sidebarSelected, visible: sidebarVisible, closed: closedBands, open: openParents ?? [],
    allMore: list.nextCursor !== undefined, archiveMore: archive.nextCursor !== undefined }),
    [awaiting, ancestry, pinned, pinnedIds, pinSet, listed, list.nextCursor, archived, archive.nextCursor, flat, sidebarSelected, sidebarVisible, closedBands, openParents, childPages, childTotals]);
  // The opened Thread's ancestors that no sidebar read holds, read by ID to reveal it (Studio issue 587).
  useThreadRows(model.data, revealRead);
  const childHandles = useRef<{ owner: typeof model.data; handles: Map<string, Handle> }>({ owner: model.data, handles: new Map() });
  useLayoutEffect(() => {
    const current = childHandles.current;
    if (current.owner !== model.data) {
      for (const handle of current.handles.values()) handle.close();
      current.handles.clear();
      current.owner = model.data;
    }
    for (const [key, query] of childDemand) {
      if (!current.handles.has(key)) current.handles.set(key, current.owner.trackParentChildren(current.owner.threadContext(query.parent), query.archiveMode));
    }
    for (const [key, query] of totalDemand) {
      if (!current.handles.has(`total:${key}`)) current.handles.set(`total:${key}`, current.owner.trackChildTotals(current.owner.threadContext(query.parent), query.archiveMode));
    }
    for (const [key, handle] of current.handles) {
      if (key.startsWith("total:") ? totalDemand.has(key.slice(6)) : childDemand.has(key)) continue;
      handle.close();
      current.handles.delete(key);
    }
  }, [model.data, childDemand, totalDemand]);
  useLayoutEffect(() => () => { for (const handle of childHandles.current.handles.values()) handle.close(); childHandles.current.handles.clear(); }, [model.data]);
  // Apply each proven path once per selection. Disclosure after that is the user's decision.
  const revealed = useRef<{ bands: Set<string>; parents: Set<string> }>();
  const instance = model.data.sidebarOwner.value;
  useLayoutEffect(() => {
    lastSidebarFocus.current = undefined;
    sidebarPosition.current = undefined;
  }, [model.data, instance]);
  useLayoutEffect(() => { revealed.current = undefined; }, [model.data, instance, sidebarSelected]);
  useLayoutEffect(() => {
    const applied = revealed.current ??= { bands: new Set(), parents: new Set() };
    const bands = revealBands.filter(key => !applied.bands.has(key));
    const ancestors = revealParents.filter(key => !applied.parents.has(key));
    if (!bands.length && !ancestors.length) return;
    bands.forEach(key => applied.bands.add(key));
    ancestors.forEach(key => applied.parents.add(key));
    context.updatePrefs(prefs => {
      const closed = prefs.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
      const parents = prefs.sidebarOpenParents ?? [];
      const nextClosed = closed.filter(key => !bands.some(band => band === key));
      const additions = ancestors.filter(key => !parents.includes(key));
      return nextClosed.length !== closed.length || additions.length
        ? { sidebarClosedBands: nextClosed, sidebarOpenParents: [...parents, ...additions].slice(-1000) } : {};
    });
  }, [context, model.data, instance, sidebarSelected, revealBands, revealParents]);
  useLayoutEffect(() => {
    const links = sidebarLinks();
    if (sidebarPosition.current) rememberSidebarPosition(sidebarPosition.current.id, links);
    const claimed = lastSidebarFocus.current;
    if (!claimed || links.some(link => link.id === claimed)) return;
    lastSidebarFocus.current = undefined;
    resolveSidebarLink(claimed)?.focus();
  }, [groups]);
  const setFold = (field: "sidebarClosedBands" | "sidebarOpenParents", id: string, add: boolean) => {
    // A manual choice also wins over ancestry evidence that arrives later for this selection.
    revealed.current?.[field === "sidebarClosedBands" ? "bands" : "parents"].add(id);
    context.updatePrefs(prefs => {
      const keys = (prefs[field] ?? (field === "sidebarClosedBands" ? DEFAULT_CLOSED_SIDEBAR_BANDS : [])).filter(key => key !== id);
      return { [field]: add ? [...keys, id].slice(-1000) : keys };
    });
  };
  const editThreadTags = (id: string, opener: HTMLElement | null) => {
    actions.openTagsFor(id, opener);
    setDrawer(false);
  };
  const moveThread = (id: string, title: string | undefined, parentId: string | undefined, opener: HTMLElement | null) => {
    actions.pickParent(id, title, parentId, opener);
    setDrawer(false);
  };
  const canTag = model.data.capabilities.value.includes(CAPABILITY_TAGS);
  const canCwd = model.data.capabilities.value.includes(CAPABILITY_CWDS);
  const changeFilters = (change: ListFilter) => frameIntent({ type: "filter", change });
  const activeFilters = [
    ...(filters.awaiting ? [{ key: "awaiting", icon: "panel.reply_needed" as const, label: t("sidebar.needsYou"), remove: () => changeFilters({ awaiting: undefined }) }] : []),
    ...(filters.cwd ? [{ key: "cwd", label: filters.cwd, remove: () => changeFilters({ cwd: undefined }) }] : []),
    ...(filters.tags ?? []).map(tag => ({ key: `tag:${tag}`, icon: "action.editTags" as const, label: tag, remove: () => changeFilters({ tags: filters.tags?.length === 1 ? undefined : filters.tags?.filter(value => value !== tag) }) })),
  ];
  const selectedTags = filters.tags ?? [];
  const filterEntries = ({ tags, directories, moreTags, moreDirectories }: Parameters<Parameters<typeof FilterMenu>[0]["entries"]>[0]) => [
    { key: "awaiting", icon: "panel.reply_needed" as const, label: t("sidebar.needsYou"), onSelect: () => changeFilters({ awaiting: filters.awaiting ? undefined : "human" }) },
    ...(canCwd ? directories.map(cwd => ({ key: `cwd:${cwd}`, icon: "thread.directory" as const, label: t("sidebar.directory", { name: cwd }), path: cwd, onSelect: () => changeFilters({ cwd }) })) : []),
    ...(canTag ? tags.map(tag => ({
      key: `tag:${tag}`, icon: "action.editTags" as const, label: t("sidebar.tag", { name: tag }),
      disabled: selectedTags.includes(tag) || selectedTags.length >= MAX_SELECTED_TAGS,
      onSelect: () => changeFilters({ tags: [...selectedTags, tag] }),
    })) : []),
    ...(moreTags ? [{ key: "more-tags", icon: "sidebar.moreFilters" as const, label: t("org.moreTags"), keepOpen: true, onSelect: moreTags }] : []),
    ...(moreDirectories ? [{ key: "more-cwds", icon: "sidebar.moreFilters" as const, label: t("org.moreDirs"), keepOpen: true, onSelect: moreDirectories }] : []),
  ];

  const selected = model.selectedId.value;
  const conn = model.connection.value;
  const desktop = model.data.desktop.value;
  const desktopDiagnostic = model.data.desktopDiagnostic.value;
  const title = route.view === "conversation" ? model.selectedTitle.value : t(`view.${route.view}`);

  // The App connection owner, including the one Quit state both Quit buttons share (#528).
  const connection = useSignal<AppConnectionState>({ wasConnected: false });
  const launcher = model.data.launcher.value;
  const managedDesktop = desktop && model.data.coreManagement.value;
  useLayoutEffect(() => {
    connection.value = transitionAppConnection(connection.peek(), { type: "connection", connection: conn, managedShellShown: managedDesktop && !remote }).state;
  }, [conn, managedDesktop, remote]);
  const chrome = projectAppConnection(connection.value, { connection: conn, launcher, owner: ownerScope(model.data), managedDesktop });
  const quit = useCallback(() => runQuit(model.data.bridge, () => connection.peek(), next => { connection.value = next; },
    () => isDatabaseStage(model.data.startupStage.peek())), [model]);
  const keepStorage = route.view === "analytics" && route.section === "storage" && (launcher?.maintenance?.phase === "starting" || launcher?.maintenance?.phase === "start_failed");

  const rescue = model.data.rescue.value;
  const rescueChat = rescue ? <AppRescue key="rescue" t={t} state={rescue} mainReady={conn === "connected"} scope={model}
    readRescue={() => model.data.rescue.peek()} send={command => model.data.bridge.rescueAction(command)}>
    {!rescue.closing && rescue.session && rescue.thread && <AppRescueConversation key={JSON.stringify([rescue.session, rescue.thread])}
      main={model} session={rescue.session} thread={rescue.thread} />}
  </AppRescue> : null;
  const ended = !!chrome.quit.ended;
  const startup = <AppStartupChrome view={chrome} t={t}
    stage={!ended && chrome.startup?.kind === "progress" ? model.data.startupStage.value : undefined}
    record={!ended && chrome.startup?.kind === "progress" ? model.data.startupProgress.value : null}
    trouble={!ended && chrome.startup?.kind === "trouble" ? <StartupTroubleshooting key={chrome.startup.launcher.phase} state={chrome.startup.launcher} t={t} dataDir={model.data.dataDir.value} onRetry={() => model.data.bridge.launcherAction("start")} /> : undefined}
    onQuit={quit} />;
  const rejection = context.layoutFiles?.rejection.value;
  const layoutNotice = rejection && <Notice banner tone="bad" actions={<Button variant="ghost" onClick={() => context.layoutFiles?.reset()}>{t("layout.reset")}</Button>}>
    {t("layout.rejected", { reason: t(`layout.reason.${rejection}`) })}
  </Notice>;
  if (!remote && ended) return <div class="app" ref={appRef}>{layoutNotice}{startup}</div>;

  const firstSidebarRow = groups.find(group => group.open && group.roots.length > 0)?.roots[0]?.occurrence;
  const sidebar: AppSidebarFacts = { model, t, route, query, frameIntent, filterEntries, activeFilters, canTag, canCwd, setDrawer, threadSelection,
    setSidebarPane, rememberSidebarPosition, lastSidebarFocus, sidebarListRef, groups, archive, list, firstSidebarRow, sidebarSelected, sidebarClock,
    setFold, actions, editThreadTags, moveThread, instance };
  const shell: AppShellFacts = { context, model, remote, t, narrow, showDestinations, dialog, drawerClose, closeDrawer, conversationNav, inboxNav, moreItems,
    threadSelection, layout, route, renameThread, selected, fallback, actions, settings, panelView, frameIntent, drawerOpener, setDrawer, editThreadTags,
    moveThread, title, conn, launcher, desktopDiagnostic, tagDraft, tagOpener, moveOpener, visibleSidebarTarget, move,
    deleteThread, resolveSidebarLink, shellRef, chrome, managedDesktop, sidebar, appWidth };

  return <div class="app" ref={appRef}>
    {layoutNotice}
    <AppQuit.Provider value={{ quit, view: chrome.quit }}>
      <ThreadInstructionsBinding scope={instructionsScope}>
        <AppRescuePlacement startupVisible={!remote && !!chrome.startup && !keepStorage} state={remote ? null : rescue} startup={startup} rescue={remote ? null : rescueChat} normal={<AppShell shell={shell} />} />
      </ThreadInstructionsBinding>
    </AppQuit.Provider>
  </div>;
}

type AppSidebarFacts = {
  model: AppModel; t: AppModel["t"]["value"]; route: AppModel["route"]["value"]; query: string; frameIntent: (intent: Parameters<typeof transitionFrame>[1]) => void;
  filterEntries: ComponentProps<typeof FilterMenu>["entries"]; activeFilters: { key: string; label: string; icon?: IconRole; remove(): void }[];
  canTag: boolean; canCwd: boolean; setDrawer(open: boolean): void; threadSelection: SidebarThreadSelectionState;
  setSidebarPane(node: HTMLDivElement | null): void; rememberSidebarPosition(id: string): void; lastSidebarFocus: MutableRef<string | undefined>;
  sidebarListRef: RefObject<HTMLDivElement>; groups: ReturnType<typeof sidebarTree>["groups"]; archive: AppModel["data"]["archiveMembership"]["value"];
  list: AppModel["data"]["listMembership"]["value"]; firstSidebarRow?: string; sidebarSelected?: string; sidebarClock?: AppModel["coarseNow"];
  setFold(field: "sidebarClosedBands" | "sidebarOpenParents", id: string, add: boolean): void; actions: AppModel["threadActions"]["value"];
  editThreadTags(id: string, opener: HTMLElement | null): void; moveThread(id: string, title: string | undefined, parentId: string | undefined, opener: HTMLElement | null): void;
  instance: AppModel["data"]["sidebarOwner"]["value"];
};

// Sidebar slots and the shell render from data and handlers (system/patterns/render-lifetime.md).
function AppThreadTools({ sidebar }: { sidebar: AppSidebarFacts }) {
  const { model, t, route, query, frameIntent, filterEntries, activeFilters, canTag, canCwd, setDrawer, threadSelection } = sidebar;
  return <>
  <AppSidebarTools>
    <div class="side-controls">
      <Field ariaLabel={t("threads.search")} placeholder={t("threads.search")} leading={<Icon role="thread.search" size="small" />} value={query} onInput={e => frameIntent({ type: "query", value: e.currentTarget.value })} />
      <FilterMenu key={formatRoute(route)} label={t("sidebar.filters")} count={countFact(activeFilters.length)} entries={filterEntries} data={model.data} canTag={canTag} canCwd={canCwd} />
      <Button variant="ghost" icon label={t("threads.new")} title={t("threads.new")} onClick={() => { setDrawer(false); void model.createThread(); }}><Icon role="thread.create" size="small" /></Button>
    </div>
    <FilterChips items={activeFilters.map(item => ({ ...item, removeLabel: t("sidebar.remove", { name: item.label }) }))} clearLabel={t("sidebar.clear")} onClear={() => frameIntent({ type: "clear" })} />
  </AppSidebarTools>
  <SidebarSelectionBar selection={threadSelection} />
</>;
}

function AppThreadList({ sidebar }: { sidebar: AppSidebarFacts }) {
  const { model, t, query, activeFilters, threadSelection, setSidebarPane, rememberSidebarPosition, lastSidebarFocus, sidebarListRef, groups, archive, list,
    firstSidebarRow, sidebarSelected, sidebarClock, setFold, setDrawer, actions, canTag, editThreadTags, moveThread, instance } = sidebar;
  return (
    <div class="side-list" ref={setSidebarPane} onFocusIn={(event) => {
      const target = event.target as HTMLElement;
      const link = target.closest<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? (target.tagName === "BUTTON" && target.getAttribute("role") === "treeitem" ? null : sidebarItem(target))?.querySelector<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]');
      if (!link) return;
      rememberSidebarPosition(link.id);
      lastSidebarFocus.current = link.id;
    }} onFocusOut={(event) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !sidebarListRef.current?.contains(next)) lastSidebarFocus.current = undefined;
    }}>
      {readFailed(model.data.pinnedError.value) ? <div class="side-search"><Notice tone="bad" actions={<Button variant="retry" state={model.connection.value !== "connected" ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : model.data.pinnedRetryPending.value ? running(t("common.loading")) : undefined} onClick={() => void model.data.readThreadListAction("pinned", "retry")}>{t("action.retry")}</Button>}>
        {t("section.namedFailure", { subject: t("sidebar.readPinned") })}</Notice></div> : null}
      <div class="tree">
        {groups.map(group => {
          const label = t(group.key === "pins" ? "sidebar.pinned" : group.key === "archive" ? "sidebar.archive" : "sidebar.all");
          const open = group.open;
          const pages = group.key === "archive" ? archive : list;
          const roots = group.roots;
          const renderRow = (node: SidebarOccurrence, presentation: ThreadPresentation, descendants: ComponentChildren, firstLoading: boolean) => {
            const { occurrence } = node;
            const { summary: live } = presentation;
            const id = live.thread_id;
            const unread = model.sidebarUnread(live);
            return <AppSidebarOccurrence key={occurrence} shellLeading={occurrence === firstSidebarRow} node={node} presentation={presentation} firstLoading={firstLoading} selected={sidebarSelected} t={t} lang={model.lang.value}
              unread={unread} group={descendants} age={sidebarAge(sidebarClock, live.updated_at)} beforeLink={threadSelection.selecting ? <SidebarSelectionCheckbox selection={threadSelection} id={id} title={live.title} archived={live.archived_at !== undefined} /> : undefined}
              onFold={value => setFold("sidebarOpenParents", occurrence, value)}
              onSelect={() => setDrawer(false)}
              menu={{ label: t("thread.rowMenu"), entries: [{ key: "read-state", icon: unread ? "thread.markRead" : "thread.markUnread", label: t(unread ? "sidebar.markRead" : "sidebar.markUnread"), disabled: !live.last_end_message?.node_id, onSelect: () => actions.scope.admit(() => model.markSidebarUnread(live, !unread)) }, ...threadMenuEntries(model, live,
                (target, opener) => { actions.deletion.value = { threadId: target.thread_id, rowKey: occurrence, opener }; }, actions, { ...(canTag ? { onEditTags: opener => editThreadTags(id, opener) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: opener => moveThread(id, live.title, live.parent_thread_id, opener) } : {}) })] }} />;
          };
          return <AppSidebarBand key={group.key} label={label} count={pages.loaded ? countFact(group.count, !group.partial) : undefined} lang={model.lang.value} partial={group.key === "all" && model.data.activePartial.value} loading={!pages.loaded && pages.loading} open={open} t={t}
            onFold={add => setFold("sidebarClosedBands", group.key, add)}
            rows={roots.length ? roots.map(node => <SidebarOccurrenceNode key={node.occurrence} present={model.sidebarRow} scope={model.data} instance={instance} requestPage={({ parent, archiveMode }, action) => model.data.loadMoreParentChildren(model.data.threadContext(parent), archiveMode, action)} node={node} renderRow={renderRow} labels={{ loaded: t("sidebar.childrenLoaded"), loading: t("common.loadingRows"), retry: t("action.retry"), more: t("threads.more"), failure: t("sidebar.childReadFailed"), moreFailure: t("section.moreFailed"), offline: t("sidebar.childRetryOffline") }} />) : undefined}
            continuation={open && group.key !== "pins" && (pages.action === "more" || pages.action === "refresh" || pages.action === "retry") ? <div class="side-note">
              {continuation(pages.action, pages.actionBusy ? running(t("common.loadingRows")) : undefined, () => {
                const action = pages.action;
                if (action === "more" || action === "refresh" || action === "retry") void model.data.readThreadListAction(group.key === "archive" ? "archive" : "main", action);
              }, t)}</div> : null} />;
        })}
      </div>
      <AppSidebarListStatus loading={!list.loaded && list.loading} empty={panelPageState(list, false) === "empty"} filtered={!!(query || activeFilters.length)} t={t} />
    </div>);
}

type NavFact = { key: string; href: string; role: IconRole; label: string; current: boolean; count?: CountFact };
type AppShellFacts = {
  context: DesignContext; model: AppModel; remote?: NonNullable<DesignContext["owners"]>; t: AppModel["t"]["value"]; narrow: boolean; showDestinations: boolean;
  dialog: ReturnType<typeof useWorkSheetDialog>; drawerClose: RefObject<HTMLButtonElement>; closeDrawer(): void;
  conversationNav: NavFact; inboxNav: NavFact; moreItems: NavFact[];
  threadSelection: SidebarThreadSelectionState; layout: ReturnType<typeof useInstalledLayoutApps>; route: AppModel["route"]["value"];
  renameThread: RefObject<(admit: () => ReturnType<NonNullable<AppModel["handle"]["value"]>["captureSavedSettings"]>) => void>; selected?: string; fallback(): HTMLElement | null; actions: AppModel["threadActions"]["value"];
  settings: boolean; panelView: ReturnType<typeof useConversationPanel>; frameIntent: (intent: Parameters<typeof transitionFrame>[1]) => void;
  drawerOpener: RefObject<HTMLButtonElement>; setDrawer(open: boolean): void; editThreadTags: AppSidebarFacts["editThreadTags"]; moveThread: AppSidebarFacts["moveThread"];
  title?: string; conn: AppModel["connection"]["value"]; launcher: AppModel["data"]["launcher"]["value"]; desktopDiagnostic: AppModel["data"]["desktopDiagnostic"]["value"];
  tagDraft: AppModel["threadActions"]["value"]["tagDraft"]["value"]; tagOpener: AppModel["threadActions"]["value"]["tagOpener"];
  moveOpener: AppModel["threadActions"]["value"]["moveOpener"]; visibleSidebarTarget(target: HTMLElement | null | undefined): HTMLElement | null;
  move: AppModel["threadActions"]["value"]["move"]["value"];
  deleteThread: AppModel["threadActions"]["value"]["deletion"]["value"]; resolveSidebarLink(linkId: string, threadId?: string): HTMLElement | null | undefined;
  appWidth: number; shellRef: RefObject<HTMLDivElement>; chrome: ReturnType<typeof projectAppConnection>; managedDesktop: boolean; sidebar: AppSidebarFacts;
};

function AppShell({ shell }: { shell: AppShellFacts }) {
  const { context, model, remote, t, narrow, showDestinations, dialog, drawerClose, closeDrawer, conversationNav, inboxNav, moreItems, threadSelection, layout,
    route, renameThread, selected, fallback, actions, settings, panelView, frameIntent, drawerOpener, setDrawer, editThreadTags, moveThread, title, conn,
    launcher, desktopDiagnostic, tagDraft, tagOpener, moveOpener, visibleSidebarTarget, move, deleteThread, resolveSidebarLink,
    shellRef, chrome, managedDesktop, sidebar, appWidth } = shell;
  const facts: ShellFacts = { appWidth, sidebarCollapsed: !!context.prefs.value.navCollapsed,
    rightPanel: route.view !== "conversation" || remote || panelView.kind !== "docked" ? "absent" : context.prefs.value.panelCollapsed ? "collapsed" : "expanded" };
  const widths = shellWidths(context.prefs.value, facts);
  // The status bar's connection status names every action blocked only by a lost connection (#603); a remote view has no status bar.
  return <ConnectionStatus.Provider value={remote ? undefined : CONNECTION_STATUS_ID}>
    <AppFrame collapsed={context.prefs.value.navCollapsed} style={layoutWidthStyle(context.prefs.value, facts)} shellRef={shellRef}>
      {!remote && <InboxBadgeDemand model={model} />}
      <AppSidebar narrow={narrow} showDestinations={showDestinations} dialog={dialog} t={t} closeRef={drawerClose} onClose={closeDrawer}
        destinations={remote ? [] : [conversationNav, inboxNav, ...moreItems]}
        appsHidden={!narrow && !!context.prefs.value.navCollapsed}
        separator={<LayoutSeparator side="left" label={t("threads.resizeSidebar")} controls="thread-sidebar"
        width={widths.sidebar.width} min={widths.sidebar.min} max={widths.sidebar.max}
        disabled={context.prefs.value.navCollapsed} onWidth={sidebarWidth => context.updatePrefs(() => ({ sidebarWidth }))} />}
        apps={sidebarAppSlots(layout, context)}
        footer={<ShellFooter side="left"><ShellToggle panel={false} expanded={!context.prefs.value.navCollapsed} label={context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} title={`${context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} (Cmd/Ctrl+B)`} onClick={() => { const navCollapsed = !context.prefs.value.navCollapsed; context.updatePrefs(() => ({ navCollapsed })); }} /></ShellFooter>}>
        <ConsoleRegion name="leftSidebar" layout={layout} selection={remote ? undefined : <SidebarSelectionStart selection={threadSelection} />} slots={{ "thread-tools": () => <AppThreadTools sidebar={sidebar} />, "thread-list": () => <AppThreadList sidebar={sidebar} /> }} context={context} close={closeDrawer} />
      </AppSidebar>
      <main class="main">
        <ConsoleRegion name="header" layout={layout} context={context}>{!remote && route.view === "conversation" ? <ThreadHeader renameRef={renameThread} key={selected} fallback={fallback} model={model} trimModel={model} actions={actions} settings={settings} phonePanelToggle={"opener" in panelView && panelView.opener.slot === "header" ? <PanelToggle t={t} opener={panelView.opener} /> : undefined} onSettings={() => frameIntent({ type: "settings", action: "toggle" })} listButtonRef={drawerOpener} onList={() => setDrawer(true)} onDelete={(threadId, opener) => { actions.deletion.value = { threadId, opener }; }} onEditTags={editThreadTags} onMove={moveThread} /> : <header class="top">
          <span class="menu"><Button variant="ghost" icon label={t("threads.open")} buttonRef={drawerOpener} onClick={() => setDrawer(true)}><Icon role="nav.openThreadList" /></Button></span>
          <h1 class="crumb"><b>{remote ? remote.title.value : title ?? ""}</b></h1>
          {!remote && <div class="right"><Button variant="ghost" icon label={settings ? t("settings.close") : t("settings.open")} aria-expanded={settings} data-settings-toggle onClick={() => frameIntent({ type: "settings", action: "toggle" })}><Icon role="settings.applicationPanel" /></Button></div>}
        </header>}</ConsoleRegion>
        {!remote && <>
        {settings ? <Settings context={context} onClose={() => frameIntent({ type: "settings", action: "close" })} /> : null}
        {tagDraft.open && tagDraft.target ? <ThreadTagEditor key={`${actions.scope.key}:${tagDraft.id}`} model={model} actions={actions} threadId={tagDraft.target} opener={() => visibleSidebarTarget(tagOpener)} fallback={fallback} /> : null}
        {move.kind !== "idle" ? <ThreadMovePicker key={`${actions.scope.key}:${move.threadId}`} model={model} actions={actions} opener={() => visibleSidebarTarget(moveOpener)} fallback={fallback} /> : null}
        <SidebarSelectionDialog selection={threadSelection} />
        {deleteThread ? <ThreadDeleteDialog key={deleteThread.threadId} model={model} actions={actions} target={deleteThread} getReturnFocusTarget={id => (deleteThread.rowKey ? visibleSidebarTarget(resolveSidebarLink(sidebarLinkId(deleteThread.rowKey), id)) : visibleSidebarTarget(deleteThread.opener)) ?? fallback()} onClose={() => { if (actions.deletion.peek() === deleteThread) actions.deletion.value = undefined; }} /> : null}
        </>}
        <ConsoleRegion name="main" layout={layout} context={context} footer={remote ? null : <AppConnectionFooter key={narrow ? "phone" : "desktop"} phone={narrow} view={chrome} t={t} coreStatus={managedDesktop ? <CoreStatusLink model={model} /> : undefined}
          band={appBandNotice(context, model, conn, launcher, desktopDiagnostic)}
          panelToggle={facts.rightPanel !== "absent" ? <ShellToggle panel expanded={facts.rightPanel === "expanded"} label={t(facts.rightPanel === "collapsed" ? "panel.expand" : "panel.collapse")} onClick={() => model.togglePanel()} />
            : route.view === "conversation" && "opener" in panelView && panelView.opener.slot === "band" ? <PanelToggle t={t} opener={panelView.opener} /> : null} />}>
        {remote ? <section class="view" aria-label={remote.title.value ?? t("view.conversation")}><RemoteConversation context={context} owners={remote} /></section> : <section class="view" aria-label={title}>
          {/* Until a token is accepted the prompt is the view's content (Studio 552). */}
          {conn === "authNeeded" ? <div class="auth-view"><AuthPrompt context={context} /></div> : <SectionLayoutContext.Provider value={{ narrow, prefs: context.prefs, updatePrefs: change => context.updatePrefs(change), t }}>
          <AppsHost context={context} />
          {route.view === "apps" ? null : route.view === "conversation" ? <Conversation ownerLabel={context.owners?.remote.value ? t("owners.local") : undefined} inspectorLayout={layout.rightSidebar} layoutContext={context} onExpandDockedPanel={() => context.updatePrefs(() => ({ panelCollapsed: false }))} phoneLayout={narrow} onRenameThread={() => {
            const handle = model.handle.peek();
            renameThread.current?.(() => handle === model.handle.peek() ? handle?.captureSavedSettings() : undefined);
          }} model={model} panelCollapsed={context.prefs.value.panelCollapsed} rightPanel={widths.right} onPanelWidth={rightPanelWidth => context.updatePrefs(() => ({ rightPanelWidth }))} panelView={panelView} /> : route.view === "inbox" ? <Inbox model={model} owners={context.owners} /> : route.view === "analytics" ? <Analytics context={context} /> : route.view === "branches" ? <Branches model={model} /> : route.view === "setup" ? <Setup context={context} /> : <SettingsView context={context} />}
          </SectionLayoutContext.Provider>}
        </section>}
        </ConsoleRegion>
        {!remote && <nav class="tabbar" aria-label={t("nav.views")}>
          <NavItem {...inboxNav} />
          <NavItem {...conversationNav} />
          <MoreMenu label={t("nav.more")} items={moreItems} />
        </nav>}
      </main>
    </AppFrame>
  </ConnectionStatus.Provider>;
}

/** The App binding's facts for the band slot; `bandNotice` decides which one shows (Studio 552). */
function appBandNotice(context: DesignContext, model: AppModel, conn: AppModel["connection"]["value"],
  launcher: AppModel["data"]["launcher"]["value"], diagnostic: AppModel["data"]["desktopDiagnostic"]["value"]): BandNoticeView {
  const t = model.t.value;
  const setupWarning = conn === "connected" ? launcher?.setup_warning : undefined;
  const band = model.bandFeedback.value;
  const fact = bandNotice({ actionError: band.feedback.value, setupWarning, diagnostic, release: pendingRelease(context) });
  if (!fact) return {};
  switch (fact.kind) {
    case "error": return { fact, dismiss: () => band.dismiss() };
    case "release": return { fact, dismiss: () => context.updatePrefs(() => ({ dismissedRelease: fact.version })) };
    case "setup": return { fact, details: <SetupWarning t={t} warning={fact.text} dataDir={model.data.dataDir.value} log={launcher?.studio_log} /> };
    case "diagnostic": return { fact, details: <SetupWarning t={t} title={t("desktop.failure.diagnostic")} warning={fact.text} dataDir={model.data.dataDir.value} log={launcher?.studio_log} /> };
  }
}

/** The sidebar list's next read: each action is one decision of its form and its label (Studio issue 624). */
function continuation(action: "more" | "refresh" | "retry", state: ControlState | undefined, run: () => void, t: Translate) {
  switch (action) {
    case "more": return <Button variant="list-action" state={state} onClick={run}>{t("threads.more")}</Button>;
    case "retry": return <Button variant="retry" state={state} onClick={run}>{t("action.retry")}</Button>;
    case "refresh": return <Button variant="ghost" state={state} onClick={run}>{t("common.refresh")}</Button>;
  }
}
