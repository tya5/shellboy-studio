import { nextHumanQuestion } from "./inbox-state";
import { listenForShortcuts } from "./shortcut-keys";
import { HomeRecovery, KeptHome } from "./HomeSelection";
import { displayThreadTitle } from "../../../ui-core/src/threads";
import { appDocument, hasMultiplePanes } from "../../../ui-core/src/arrangement";
import { layoutRefusalWords } from "../../../ui-core/src/layout-words";
import { conversationArrangementMenu } from "./conversation-arrangement-menu";
import type { EnrolledRoute, Route } from "../../../ui-core/src/route";
import { ConsoleRegion, sidebarAppSlots } from "../layout/console-regions";
import { useInstalledLayoutApps } from "../layout/installed-apps";

import { defaultConsoleLayout } from "../layout";
import { MessageExternalImages } from "../system/components/Message";
import { ThreadInstructionsBinding } from "./thread-settings-destination";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { SchedulerContext } from "../system/scheduler-context";
import { AppFrame, AppSidebar, AppSidebarTools, sidebarLinkId } from "./AppFrame";
import { initialFrame, projectFrame, rememberSidebarLink, sidebarFocusLink, transitionFrame, type SidebarPosition } from "./app-frame-state";
import { OverlayHost } from "../system/components/OverlayHost";
import { AppRescue, AppRescueConversation, AppRescuePlacement } from "./app-rescue";
import { useSignal } from "@preact/signals";
import { type ComponentProps, type ComponentType, type RefObject } from "preact";
import { visibleFocusTarget } from "../system/focus";
import { AppConnectionFooter, AppQuit, AppStartupChrome, CONNECTION_STATUS_ID, type BandNoticeView } from "./AppConnection";
import { ConnectionStatus, running } from "../system/connection-status";
import { bandNotice, isDatabaseStage, projectAppConnection, runQuit, transitionAppConnection, type AppConnectionState } from "./app-connection-state";
import { useWorkSheetDialog } from "../system/components/WorkSheet";
import { SetupWarning, StartupTroubleshooting } from "./StartupTroubleshooting";
import { CoreStatusLink } from "./CoreSettings";
import { connectionRefusal } from "../../../data/src";
import threadListLimits from "../../../data/src/core-thread-list-limits.json";
import { flatList, type ListFilter } from "../../../data/src/store";
import { DEFAULT_CLOSED_SIDEBAR_BANDS } from "../../../ui-core/src/prefs";
import { bandContinues, sidebarTree } from "../../../ui-core/src/sidebar";
import { useThreadRows } from "./thread-rows";
import { OwnerThreadList, useChildReads, type OwnerListValue } from "./OwnerThreadList";
import { threadMenuEntries } from "../system/components/thread-menu";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type MutableRef } from "preact/hooks";
import { CAPABILITY_TAGS, CAPABILITY_CWDS, CAPABILITY_REPARENT, formatRoute, commands, commandHint, invokeCommand, type AppModel, type DesignContext, type ViewName } from "../../../ui-core/src";
import { Button, IconButton } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { FilterChips } from "../system/components/FilterChips";
import { FilterMenu } from "../system/components/FilterMenu";
import { Icon, type IconRole } from "../system/components/Icon";
import { MoreMenu } from "../system/components/MoreMenu";
import { NavItem } from "../system/components/NavItem";
import { Notice } from "../system/components/Notice";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { ThreadTagEditor } from "../system/components/ThreadTagEditor";
import { ThreadMovePicker } from "../system/components/ThreadMovePicker";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { SidebarSelectionBar, SidebarSelectionDialog, SidebarSelectionStart, useSidebarThreadSelection, type SidebarThreadSelectionState } from "../system/components/SidebarThreadSelection";
import { countFact, type CountFact } from "../system/components/StableValue";
import { pendingRelease } from "./StudioUpdates";
import { EnrolledConversationHeader, ThreadHeader, ThreadListOpener } from "./ThreadHeader";
import { Conversation } from "./Conversation";
import { PanelToggle, useConversationPanel } from "./ConversationSurfaceView";
import { Inbox } from "./Inbox";
import { Analytics } from "./Analytics";
import { AppHeader, useAppPage } from "./AppHeader";
import { appTab } from "./AppPane";
import { AppsHost } from "./Apps";
import { AppFrames, AppPlaceContext, AppPlaces } from "./AppFrames";
import { Branches } from "./Branches";
import { Settings } from "./Settings";
import { Setup } from "./Setup";
import { SettingsView } from "./SettingsView";
import { ConnectionPrompt } from "./AuthPrompt";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { layoutWidthStyle, shellWidths, type ShellFacts } from "../system/layout";
import { ownerScope, scopeInfo } from "../../../ui-core/src/owner-connection";
import { panelPageState, readFailed } from "../../../ui-core/src/accepted-page";

const SEARCH_DEBOUNCE_MS = 200;
// Every sidebar scope reserves one tag filter for the Pinned band.
const MAX_SELECTED_TAGS = threadListLimits.maxTags - 1;
const sidebarItem = (link: Element | null | undefined) => link?.closest<HTMLElement>('[role="treeitem"]');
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
  const routeNow = model.route.value;
  const remote = routeNow.view === "enrolled" ? routeNow : undefined;
  useLayoutEffect(() => context.owners?.bindConversation(() => model.route.value), [context.owners, model]);
  const layout = useInstalledLayoutApps(context.layoutFiles?.arrangement.value ?? defaultConsoleLayout, model.data, model.apps);
  const renameThread = useRef<(admit: () => ReturnType<NonNullable<typeof model.binding.value>["handle"]["captureSavedSettings"]>) => void>(null);
  const instructionsOwner = ownerScope(model.data);
  const instructionsScope = { thread: model.binding.value?.handle?.threadId,
    instance: scopeInfo(instructionsOwner)?.instance_id };
  const appRef = useRef<HTMLDivElement>(null);
  const [phonePanel, setPhonePanel] = useState<string>();
  const activityThread = model.coreActivityThread.value;
  const surface = model.surface.value;
  const openThread = surface.kind === "admitted" ? surface.binding.threadId : undefined;
  const actions = model.threadActions.value;
  const deleteThread = actions.deletion.value;
  const tagOpener = actions.tagOpener;
  const moveOpener = actions.moveOpener;
  const tagDraft = actions.tagDraft.value;
  const move = actions.move.value;
  const sidebarListRef = useRef<HTMLDivElement>(null);
  const setSidebarPane = useCallback((node: HTMLDivElement | null) => { sidebarListRef.current = node; }, []);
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
    const thread = model.binding.peek()?.handle?.threadId;
    if (thread) setPhonePanel(thread);
  }, [model]);
  const closePanelSheet = useCallback(() => setPhonePanel(undefined), []);
  // A schedule pressed on Home: the navigation it made owns this one request for its sheet, through a refused open and its
  // Retry, until the Thread is held or the person leaves.
  const [sheetRequest, setSheetRequest] = useState<Route>();
  const requestSheet = useCallback(() => setSheetRequest(model.route.peek()), [model]);
  const requested = !!sheetRequest && sheetRequest === route;
  const opened = requested && surface.kind === "admitted" && !!surface.binding.handle.detail.value.value;
  const waiting = requested && !opened;
  useLayoutEffect(() => {
    if (!sheetRequest || waiting) return;
    setSheetRequest(undefined);
    if (opened && panelPlacement !== "dock") openPanelSheet();
  }, [sheetRequest, waiting, opened, panelPlacement, openPanelSheet]);
  const panelView = useConversationPanel({ placement: panelPlacement, admittedThread: openThread, requestedThread: route.view === "conversation" ? phonePanel : undefined,
    band: model.bandFeedback.peek(), owner: model.data.ownerKey.value, open: openPanelSheet, close: closePanelSheet });
  const holdDock = !remote && route.view === "conversation" && panelPlacement === "dock" &&
    hasMultiplePanes(model.arrangement.value);
  const activePanel = holdDock ? { kind: "docked" as const } : panelView;
  const panelKind = activePanel.kind;
  const dialog = useWorkSheetDialog({ open: drawerOpen, onClose: closeDrawer,
    getReturnFocusTarget: () => drawerOpener.current,
    focusOnOpen: () => drawerClose.current?.focus() });
  const picker = model.modelPicker.value;
  useEffect(() => { if (picker.open && picker.thread !== model.selectedId.value) model.closeModelPicker(); }, [picker.open, picker.thread, model.selectedId.value]);



  const toggleNav = () => context.updatePrefs(prefs => ({ navCollapsed: !prefs.navCollapsed }));
  const togglePanel = () => { if (panelKind === "sheet-closed") openPanelSheet(); else if (panelKind === "docked") model.togglePanel(); };
  const currentPane = () => Array.from(appRef.current?.querySelectorAll<HTMLElement>("[data-conversation-thread]") ?? [])
    .find(pane => pane.dataset.conversationThread === model.binding.peek()?.threadId);
  const nextQuestion = useRef<() => boolean>();
  useEffect(() => listenForShortcuts(model, () => ({
    openNext: () => {
      if (model.route.peek().view === "inbox") return nextQuestion.current?.() ?? false;
      const id = nextHumanQuestion(model.pending.confirmed?.peek(), model.pending.items.peek());
      if (!id) return false;
      model.navigate({ view: "inbox", messageId: id });
      return true;
    },
    showView: view => model.showView(view),
    showHome: () => model.homeSelection?.choice.peek()?.kind === "kept" ? model.showView("home") : false,
    toggleNav: appWidth >= 900 ? toggleNav : undefined,
    togglePanel: panelKind === "absent" ? undefined : togglePanel,
    selectPanel: panelKind === "absent" ? undefined : tab => { model.setPanelTab(tab); if (panelKind === "sheet-closed") openPanelSheet(); else if (panelKind === "docked" && context.prefs.peek().panelCollapsed) model.togglePanel(); },
    createThread: () => { if (model.connection.peek() !== "connected") return false; void model.createThread(); },
    searchThreads: () => { const field = appRef.current?.querySelector<HTMLInputElement>('input[name="thread-search"]'); if (!field) return false; field.focus(); return field === document.activeElement; },
    focusComposer: () => { const field = currentPane()?.querySelector<HTMLElement>("[data-conversation-composer]"); if (!field) return false; field.focus(); return field === document.activeElement; },
    newest: () => { const button = currentPane()?.querySelector<HTMLButtonElement>(".jump-newest button"); if (!button) return false; button.click(); },
  })), [model, context, panelKind, openPanelSheet, appWidth]);

  useEffect(() => {
    return scheduler.timeout(() => {
      const next: ListFilter = { ...filters, ...(query.trim() ? { query: query.trim() } : {}) };
      const current = model.data.listFilter.peek();
      if (current.query !== next.query || current.archived !== next.archived || current.awaiting !== next.awaiting || current.cwd !== next.cwd
        || JSON.stringify(current.tags) !== JSON.stringify(next.tags)) model.data.setListFilter(next);
    }, SEARCH_DEBOUNCE_MS);
  }, [scheduler, model, query, filters, route.view]);

  const nav = (view: Exclude<ViewName, "setup">, role: IconRole, count?: CountFact) => ({ key: view, href: formatRoute({ view }), role, label: t(commands[`view.${view}`].name), current: route.view === view || view === "conversation" && route.view === "enrolled", ...(count !== undefined ? { count } : {}) });
  const conversationNav = nav("conversation", "nav.conversation");
  const homeNav = model.homeSelection?.choice.value?.kind === "kept" ? nav("home", "nav.home") : undefined;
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
  const allMore = bandContinues(list), archiveMore = bandContinues(archive);
  const { groups, demand: childDemand, totalDemand, revealBands, revealParents, revealRead } = useMemo(() => sidebarTree({ pages: childPages, totals: childTotals, awaiting, ancestry,
    pins: pinned, pinIds: pinnedIds, pinSet, listed: listed ?? [], archived: archived ?? [], flat, selected: sidebarSelected, visible: sidebarVisible, closed: closedBands, open: openParents ?? [],
    allMore, archiveMore }),
    [awaiting, ancestry, pinned, pinnedIds, pinSet, listed, allMore, archived, archiveMore, flat, sidebarSelected, sidebarVisible, closedBands, openParents, childPages, childTotals]);
  // The opened Thread's ancestors that no sidebar read holds, read by ID to reveal it (Studio issue 587).
  useThreadRows(model.data, revealRead);
  useChildReads(model.data, childDemand, totalDemand);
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
  const editThreadTags = (id: string, opener: HTMLElement | null, place: "band" | "list" = "band") => {
    actions.openTagsFor(id, opener, place);
    setDrawer(false);
  };
  const moveThread = (id: string, title: string | undefined, parentId: string | undefined, opener: HTMLElement | null, place: "band" | "list" = "band") => {
    actions.pickParent(id, title, parentId, opener, place);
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
  // An App drawn without a Thread beside it brings its own heading: the header names the view only.
  const appAlone = route.view === "conversation" && route.appName !== undefined && !model.conversationView(narrow).thread;
  const title = appAlone ? t("view.conversation") : route.view === "conversation" ? model.selectedTitle.value : route.view === "enrolled" ? context.owners?.conversationHeading(route, t).title ?? t("view.conversation") : t(`view.${route.view}`);

  // The App connection owner, including the one Quit state both Quit buttons share (#528).
  const connection = useSignal<AppConnectionState>({ wasConnected: false });
  const launcher = model.data.launcher.value;
  const managedDesktop = desktop && model.data.coreManagement.value;
  useLayoutEffect(() => {
    connection.value = transitionAppConnection(connection.peek(), { type: "connection", connection: conn, managedShellShown: managedDesktop }).state;
  }, [conn, managedDesktop]);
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
    {t("layout.rejected", { reason: layoutRefusalWords(t, rejection) })}
  </Notice>;
  if (ended) return <div class="app" ref={appRef}>{layoutNotice}<HomeRecovery model={model} />{startup}</div>;

  const firstSidebarRow = groups.find(group => group.open && group.roots.length > 0)?.roots[0]?.occurrence;
  const sidebar: AppSidebarFacts = { model, t, route, narrow, query, frameIntent, filterEntries, activeFilters, canTag, canCwd, setDrawer, threadSelection,
    setSidebarPane, rememberSidebarPosition, lastSidebarFocus, sidebarListRef, groups, archive, list, firstSidebarRow, sidebarSelected,
    setFold, actions, editThreadTags, moveThread, instance };
  const shell: AppShellFacts = { context, model, surface, remote, t, narrow, showDestinations, dialog, drawerClose, closeDrawer, conversationNav, inboxNav, homeNav, moreItems,
    threadSelection, layout, route, renameThread, selected, fallback, actions, settings, panelView: activePanel, panelPlacement, requestSheet, frameIntent, drawerOpener, setDrawer, editThreadTags,
    moveThread, title, appAlone, conn, launcher, desktopDiagnostic, tagDraft, tagOpener, moveOpener, visibleSidebarTarget, move,
    deleteThread, resolveSidebarLink, shellRef, chrome, managedDesktop, sidebar, appWidth, toggleNav, togglePanel, nextQuestion };

  return <div class="app" ref={appRef}>
    {layoutNotice}
    <HomeRecovery model={model} />
    <AppQuit.Provider value={{ quit, view: chrome.quit }}>
      <ThreadInstructionsBinding scope={instructionsScope}>
        <AppRescuePlacement startupVisible={!!chrome.startup && !keepStorage} state={rescue} startup={startup} rescue={rescueChat} normal={<AppShell shell={shell} />} />
      </ThreadInstructionsBinding>
    </AppQuit.Provider>
  </div>;
}

type AppSidebarFacts = {
  model: AppModel; t: AppModel["t"]["value"]; route: AppModel["route"]["value"]; query: string; frameIntent: (intent: Parameters<typeof transitionFrame>[1]) => void;
  filterEntries: ComponentProps<typeof FilterMenu>["entries"]; activeFilters: { key: string; label: string; icon?: IconRole; remove(): void }[];
  narrow: boolean; canTag: boolean; canCwd: boolean; setDrawer(open: boolean): void; threadSelection: SidebarThreadSelectionState;
  setSidebarPane(node: HTMLDivElement | null): void; rememberSidebarPosition(id: string): void; lastSidebarFocus: MutableRef<string | undefined>;
  sidebarListRef: RefObject<HTMLDivElement>; groups: ReturnType<typeof sidebarTree>["groups"]; archive: AppModel["data"]["archiveMembership"]["value"];
  list: AppModel["data"]["listMembership"]["value"]; firstSidebarRow?: string; sidebarSelected?: string;
  setFold(field: "sidebarClosedBands" | "sidebarOpenParents", id: string, add: boolean): void; actions: AppModel["threadActions"]["value"];
  editThreadTags(id: string, opener: HTMLElement | null, place?: "band" | "list"): void; moveThread(id: string, title: string | undefined, parentId: string | undefined, opener: HTMLElement | null, place?: "band" | "list"): void;
  instance: AppModel["data"]["sidebarOwner"]["value"];
};

// Sidebar slots and the shell render from data and handlers (system/patterns/render-lifetime.md).
function AppThreadTools({ sidebar }: { sidebar: AppSidebarFacts }) {
  const { model, t, route, query, frameIntent, filterEntries, activeFilters, canTag, canCwd, setDrawer, threadSelection } = sidebar;
  return <>
  <AppSidebarTools>
    <div class="side-controls">
      <Field name="thread-search" ariaLabel={t(commands["threads.search"].name)} placeholder={t(commands["threads.search"].name)} leading={<Icon role="thread.search" size="small" />} value={query} onInput={e => frameIntent({ type: "query", value: e.currentTarget.value })} />
      <FilterMenu key={formatRoute(route)} label={t("sidebar.filters")} count={countFact(activeFilters.length)} entries={filterEntries} data={model.data} canTag={canTag} canCwd={canCwd} />
      <Button variant="ghost" icon label={t(commands["thread.create"].name)} title={t(commands["thread.create"].name)} onClick={() => invokeCommand("thread.create", { createThread: () => { setDrawer(false); void model.createThread(); } })}><Icon role="thread.create" size="small" /></Button>
    </div>
    <FilterChips items={activeFilters.map(item => ({ ...item, removeLabel: t("sidebar.remove", { name: item.label }) }))} clearLabel={t("sidebar.clear")} onClear={() => frameIntent({ type: "clear" })} />
  </AppSidebarTools>
  <SidebarSelectionBar selection={threadSelection} />
</>;
}

/** This Studio's adapter: its accepted facts and capabilities as one owner list value (Studio issue 654). */
function AppThreadList({ sidebar }: { sidebar: AppSidebarFacts }) {
  const { model, t, query, activeFilters, threadSelection, setSidebarPane, rememberSidebarPosition, lastSidebarFocus, sidebarListRef, groups, archive, list,
    firstSidebarRow, sidebarSelected, setFold, setDrawer, actions, canTag, editThreadTags, moveThread, instance } = sidebar;
  const data = model.data;
  const availability = data.availability.value;
  const signIn = !!connectionRefusal(availability);
  const unavailable = availability === "ownerDown" || signIn || !!list.error;
  const shown = !!list.members?.length || !!archive.members?.length || data.pinnedMembership.value.length > 0;
  // Without a row to keep, an unreachable owner's list is its note (the connection says why).
  const note = unavailable && !shown ? signIn ? "sign-in" as const : "unavailable" as const : undefined;
  const pinError = data.pinnedError.value;
  const value: OwnerListValue = { t, lang: model.lang.value, present: model.sidebarRow, selected: sidebarSelected, leading: firstSidebarRow, clock: model.coarseNow,
    status: { note, loading: !note && !list.loaded && list.loading, empty: !note && panelPageState(list, false) === "empty", filtered: !!(query || activeFilters.length),
      pinError: readFailed(pinError) ? { retry: () => void data.readThreadListAction("pinned", "retry"),
        state: model.connection.value !== "connected" ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : data.pinnedRetryPending.value ? running(t("common.loading")) : undefined } : undefined },
    navigation: { kind: "route", after: () => setDrawer(false) },
    selection: threadSelection, unread: row => model.sidebarUnread(row),
    menu: (live, occurrence, unread) => [...(!sidebar.narrow && model.route.value.view === "conversation"
      ? conversationArrangementMenu(model, live.thread_id, run => actions.scope.admit(run)) : []), { key: "read-state", icon: unread ? "thread.markRead" : "thread.markUnread", label: t(unread ? "sidebar.markRead" : "sidebar.markUnread"), disabled: !live.last_end_message?.node_id, onSelect: () => actions.scope.admit(() => model.markSidebarUnread(live, !unread)) }, ...threadMenuEntries(model, live,
      (target, opener) => { actions.deletion.value = { threadId: target.thread_id, title: displayThreadTitle(t, target) ?? target.thread_id, rowKey: occurrence, opener }; }, actions, { listFeedback: actions.deleteOutcome, ...(canTag ? { onEditTags: opener => editThreadTags(live.thread_id, opener, "list") } : {}), ...(data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: opener => moveThread(live.thread_id, displayThreadTitle(t, live) ?? live.thread_id, live.parent_thread_id, opener, "list") } : {}) })],
    tree: { scope: data, instance, requestPage: ({ parent, archiveMode }, action) => data.loadMoreParentChildren(data.threadContext(parent), archiveMode, action),
      fold: (occurrence, open) => setFold("sidebarOpenParents", occurrence, open) },
    focus: { pane: setSidebarPane, remember: rememberSidebarPosition, last: lastSidebarFocus, list: sidebarListRef },
    bands: note ? [] : groups.map(group => {
      const pages = group.key === "archive" ? archive : list;
      const action = pages.action;
      return { key: group.key, count: pages.loaded ? countFact({ count: group.count, exact: !group.partial }) : undefined, partial: group.key === "all" && data.activePartial.value,
        loading: !pages.loaded && pages.loading, open: group.open, fold: add => setFold("sidebarClosedBands", group.key, add), roots: group.roots,
        actions: group.open && group.key !== "pins" && (action === "more" || action === "refresh" || action === "retry")
          ? [{ intent: action, busy: pages.actionBusy, run: () => void data.readThreadListAction(group.key === "archive" ? "archive" : "main", action) }] : [] };
    }) };
  return <OwnerThreadList value={value} />;
}

type NavFact = { key: string; href: string; role: IconRole; label: string; current: boolean; count?: CountFact };
type AppShellFacts = {
  context: DesignContext; model: AppModel; surface: AppModel["surface"]["value"]; remote?: EnrolledRoute; t: AppModel["t"]["value"]; narrow: boolean; showDestinations: boolean;
  dialog: ReturnType<typeof useWorkSheetDialog>; drawerClose: RefObject<HTMLButtonElement>; closeDrawer(): void;
  conversationNav: NavFact; inboxNav: NavFact; homeNav?: NavFact; moreItems: NavFact[];
  threadSelection: SidebarThreadSelectionState; layout: ReturnType<typeof useInstalledLayoutApps>; route: AppModel["route"]["value"];
  renameThread: RefObject<(admit: () => ReturnType<NonNullable<AppModel["binding"]["value"]>["handle"]["captureSavedSettings"]>) => void>; selected?: string; fallback(): HTMLElement | null; actions: AppModel["threadActions"]["value"];
  settings: boolean; panelView: ReturnType<typeof useConversationPanel>; panelPlacement: ReturnType<typeof projectFrame>["panelPlacement"]; requestSheet(): void; frameIntent: (intent: Parameters<typeof transitionFrame>[1]) => void;
  drawerOpener: RefObject<HTMLButtonElement>; setDrawer(open: boolean): void; editThreadTags: AppSidebarFacts["editThreadTags"]; moveThread: AppSidebarFacts["moveThread"];
  title?: string; appAlone: boolean; conn: AppModel["connection"]["value"]; launcher: AppModel["data"]["launcher"]["value"]; desktopDiagnostic: AppModel["data"]["desktopDiagnostic"]["value"];
  tagDraft: AppModel["threadActions"]["value"]["tagDraft"]["value"]; tagOpener: AppModel["threadActions"]["value"]["tagOpener"];
  moveOpener: AppModel["threadActions"]["value"]["moveOpener"]; visibleSidebarTarget(target: HTMLElement | null | undefined): HTMLElement | null;
  move: AppModel["threadActions"]["value"]["move"]["value"];
  deleteThread: AppModel["threadActions"]["value"]["deletion"]["value"]; resolveSidebarLink(linkId: string, threadId?: string): HTMLElement | null | undefined;
  toggleNav(): void; togglePanel(): void; nextQuestion: MutableRef<(() => boolean) | undefined>;
  appWidth: number; shellRef: RefObject<HTMLDivElement>; chrome: ReturnType<typeof projectAppConnection>; managedDesktop: boolean; sidebar: AppSidebarFacts;
};

function AppShell({ shell }: { shell: AppShellFacts }) {
  const { context, model, surface, remote, t, narrow, showDestinations, dialog, drawerClose, closeDrawer, conversationNav, inboxNav, homeNav, moreItems, threadSelection, layout,
    route, renameThread, selected, fallback, actions, settings, panelView, panelPlacement, requestSheet, frameIntent, drawerOpener, setDrawer, editThreadTags, moveThread, title, appAlone, conn,
    launcher, desktopDiagnostic, tagDraft, tagOpener, moveOpener, visibleSidebarTarget, move, deleteThread, resolveSidebarLink,
    shellRef, chrome, managedDesktop, sidebar, appWidth, toggleNav, togglePanel, nextQuestion } = shell;
  const refusal = connectionRefusal(conn);
  const facts: ShellFacts = { appWidth, sidebarCollapsed: !!context.prefs.value.navCollapsed,
    rightPanel: route.view !== "conversation" || remote || panelView.kind !== "docked" ? "absent" : context.prefs.value.panelCollapsed ? "collapsed" : "expanded" };
  const [sidebarPreview, setSidebarPreview] = useState<number>();
  const [rightPreview, setRightPreview] = useState<number>();
  const widths = shellWidths(context.prefs.value, facts);
  const preview = { sidebarWidth: sidebarPreview ?? context.prefs.value.sidebarWidth,
    rightPanelWidth: rightPreview ?? context.prefs.value.rightPanelWidth };
  const listFailure = model.threadDelete.failure.value;
  useAppPage(model, narrow);
  const appPage = narrow && appAlone ? appDocument(route.appName!, route.appQuery) : undefined;
  const appPlace = useMemo(() => new AppPlaces(), []);
  // The connection status is this Studio's, regardless of the Conversation owner.
  return <ConnectionStatus.Provider value={CONNECTION_STATUS_ID}>
    <SectionLayoutContext.Provider value={{ narrow, prefs: context.prefs, updatePrefs: change => context.updatePrefs(change), t }}>
    <AppPlaceContext.Provider value={appPlace}>
    <AppFrame collapsed={context.prefs.value.navCollapsed} style={layoutWidthStyle(preview, facts)} shellRef={shellRef}>
      <InboxBadgeDemand model={model} />
      <AppSidebar narrow={narrow} showDestinations={showDestinations} dialog={dialog} t={t} closeRef={drawerClose} onClose={closeDrawer}
        destinations={[conversationNav, inboxNav, ...(homeNav ? [homeNav] : []), ...moreItems]}
        appsHidden={!narrow && !!context.prefs.value.navCollapsed}
        separator={<LayoutSeparator side="left" label={t("threads.resizeSidebar")} controls="thread-sidebar"
        width={widths.sidebar.width} min={widths.sidebar.min} max={widths.sidebar.max}
        disabled={context.prefs.value.navCollapsed} onPreview={setSidebarPreview} onWidth={sidebarWidth => context.updatePrefs(() => ({ sidebarWidth }))} />}
        apps={sidebarAppSlots(layout, context)}
        feedback={listFailure ? <Notice tone="bad" actions={<IconButton glyph="settings.close" label={t("conn.noticeDismiss")} onClick={() => model.threadDelete.dismiss()} />}>{listFailure}</Notice> : undefined}
        footer={<ShellFooter side="left"><ShellToggle panel={false} expanded={!context.prefs.value.navCollapsed} errorLabel={context.prefs.value.navCollapsed ? listFailure : undefined} label={context.prefs.value.navCollapsed ? listFailure ? `${t("nav.expand")}: ${listFailure}` : t("nav.expand") : t("nav.collapse")} title={`${context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} (${commandHint("nav.toggle")})`} onClick={() => invokeCommand("nav.toggle", { toggleNav })} /></ShellFooter>}>
        <ConsoleRegion name="leftSidebar" layout={layout} selection={<SidebarSelectionStart selection={threadSelection} />} slots={{ "thread-tools": () => <AppThreadTools sidebar={sidebar} />, "thread-list": () => <AppThreadList sidebar={sidebar} /> }} context={context} close={closeDrawer} />
      </AppSidebar>
      <main class="main">
        <ConsoleRegion name="header" layout={layout} context={context}>{appPage !== undefined ? <AppHeader model={model} id={appPage} /> : remote ? <EnrolledConversationHeader route={remote} owners={context.owners} t={t} phone={narrow} settings={settings} onSettings={() => frameIntent({ type: "settings", action: "toggle" })} onList={() => setDrawer(true)} listButtonRef={drawerOpener} listFailure={listFailure} /> : route.view === "conversation" && !appAlone ? <ThreadHeader renameRef={renameThread} key={selected} fallback={fallback} model={model} trimModel={model} actions={actions} settings={settings} phonePanelToggle={"opener" in panelView && panelView.opener.slot === "header" ? <PanelToggle t={t} opener={panelView.opener} /> : undefined} onSettings={() => frameIntent({ type: "settings", action: "toggle" })} listButtonRef={drawerOpener} listFailure={listFailure} onList={() => setDrawer(true)} onDelete={(threadId, title, opener) => { actions.deletion.value = { threadId, title, opener }; }} onEditTags={editThreadTags} onMove={moveThread} /> : <header class="top">
          <ThreadListOpener t={t} failure={listFailure} buttonRef={drawerOpener} onClick={() => setDrawer(true)} />
          <h1 class="crumb" tabIndex={-1}><b>{title ?? ""}</b></h1>
          <div class="right"><Button variant="ghost" icon label={t("view.settings")} aria-expanded={settings} data-settings-toggle onClick={() => frameIntent({ type: "settings", action: "toggle" })}><Icon role="settings.applicationPanel" /></Button></div>
        </header>}</ConsoleRegion>
        {settings ? <Settings context={context} onClose={() => frameIntent({ type: "settings", action: "close" })} /> : null}
        {tagDraft.open && tagDraft.target ? <ThreadTagEditor key={`${actions.scope.key}:${tagDraft.id}`} model={model} actions={actions} threadId={tagDraft.target} opener={() => visibleSidebarTarget(tagOpener)} fallback={fallback} /> : null}
        {move.kind !== "idle" ? <ThreadMovePicker key={`${actions.scope.key}:${move.threadId}`} model={model} actions={actions} opener={() => visibleSidebarTarget(moveOpener)} fallback={fallback} /> : null}
        <SidebarSelectionDialog selection={threadSelection} />
        {deleteThread ? <ThreadDeleteDialog key={deleteThread.threadId} model={model} actions={actions} target={deleteThread} getReturnFocusTarget={id => (deleteThread.rowKey ? visibleSidebarTarget(resolveSidebarLink(sidebarLinkId(deleteThread.rowKey), id)) : visibleSidebarTarget(deleteThread.opener)) ?? fallback()} onClose={() => { if (actions.deletion.peek() === deleteThread) actions.deletion.value = undefined; }} /> : null}
        <ConsoleRegion name="main" layout={layout} context={context} footer={<AppConnectionFooter key={narrow ? "phone" : "desktop"} phone={narrow} view={chrome} t={t} coreStatus={managedDesktop ? <CoreStatusLink model={model} /> : undefined}
          band={appBandNotice(context, model, conn, launcher, desktopDiagnostic)}
          panelToggle={facts.rightPanel !== "absent" ? <ShellToggle panel expanded={facts.rightPanel === "expanded"} label={t(facts.rightPanel === "collapsed" ? "panel.expand" : "panel.collapse")} onClick={() => invokeCommand("panel.toggle", { togglePanel })} />
            : !remote && route.view === "conversation" && "opener" in panelView && panelView.opener.slot === "band" ? <PanelToggle t={t} opener={panelView.opener} /> : null} />}>
        <section class="view" aria-label={appPage === undefined ? title : appTab(model, appPage).name}>
          {/* Until a token is accepted the prompt is the view's content (Studio 552). */}
          <AppsHost context={context} covered={!!refusal} />
          {refusal ? <div class="auth-view"><ConnectionPrompt context={context} refusal={refusal} /></div> : model.homeSelection?.starting.value ? <p role="status">{t("common.loading")}</p> : route.view === "home" ? <KeptHome model={model} openSheet={requestSheet} /> : route.view === "apps" ? null : (route.view === "conversation" || route.view === "enrolled") ? <Conversation sidebarAvailable={appWidth >= 900} surface={surface} enrolled={remote} owners={context.owners} ownerLabel={context.owners?.remote.value ? t("owners.local") : undefined} inspectorLayout={layout.rightSidebar} layoutContext={context} onExpandDockedPanel={() => context.updatePrefs(() => ({ panelCollapsed: false }))} onRenameThread={() => {
            const handle = model.binding.peek()?.handle;
            renameThread.current?.(() => handle === model.binding.peek()?.handle ? handle?.captureSavedSettings() : undefined);
          }} model={model} panelCollapsed={context.prefs.value.panelCollapsed} rightPanel={widths.right} previewPanelWidth={setRightPreview} onPanelWidth={rightPanelWidth => context.updatePrefs(() => ({ rightPanelWidth }))} panelView={panelView} panelPlacement={panelPlacement} /> : route.view === "inbox" ? <Inbox model={model} narrow={narrow} owners={context.owners} context={context} nextQuestion={nextQuestion} /> : route.view === "analytics" ? <Analytics context={context} /> : route.view === "branches" ? <Branches model={model} /> : route.view === "setup" ? <Setup context={context} /> : <SettingsView context={context} sidebarAvailable={appWidth >= 900} />}
        </section>
        </ConsoleRegion>
        <nav class="tabbar" aria-label={t("nav.views")}>
          <NavItem {...inboxNav} />
          <NavItem {...conversationNav} />
          {homeNav && <NavItem {...homeNav} />}
          <MoreMenu label={t("nav.more")} items={moreItems} />
        </nav>
      </main>
      <AppFrames context={context} />
    </AppFrame>
    </AppPlaceContext.Provider>
    </SectionLayoutContext.Provider>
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
