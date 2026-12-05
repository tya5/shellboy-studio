import { ModalOverlaySlot, OverlayHost } from "../system/components/OverlayHost";
import { AppRescue, AppRescueConversation, AppRescuePlacement } from "./app-rescue";
import { useSignal } from "@preact/signals";
import { type ComponentChildren, type ComponentType } from "preact";
import { visibleFocusTarget } from "../system/focus";
import { StartupProgress } from "./StartupPlan";
import { useWorkSheetDialog } from "../system/components/WorkSheet";
import { clockAge, useClockPane } from "./clock-display";
import { protocolRefusalText, SetupWarning, StartupTroubleshooting } from "./StartupTroubleshooting";
import { CoreBanner, CoreStatusLink } from "./CoreSettings";
import { SidebarTree } from "./SidebarTree";
import threadListLimits from "../../../data/src/core-thread-list-limits.json";
import type { ListFilter, Handle } from "../../../data/src/store";
import { DEFAULT_CLOSED_SIDEBAR_BANDS } from "../../../ui-core/src/prefs";
import { sidebarTree, type SidebarOccurrence } from "../../../ui-core/src/sidebar";
import { BrandLogo } from "../system/components/BrandLogo";
import { threadMenuEntries } from "../system/components/thread-menu";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { isImeKeydown, CAPABILITY_TAGS, CAPABILITY_CWDS, CAPABILITY_REPARENT, formatRoute, readSidebarWidth, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN, statusLabel, statusOfActivity, viewShortcut, navShortcut, panelShortcut, type DesignContext, type ViewName } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Tooltip } from "../system/components/Tooltip";
import { Field } from "../system/components/Field";
import { FilterChips } from "../system/components/FilterChips";
import { FilterMenu } from "../system/components/FilterMenu";
import { Icon, type IconRole } from "../system/components/Icon";
import { LoadingCount, LoadingRows } from "../system/components/LoadingRows";
import { MoreMenu } from "../system/components/MoreMenu";
import { NavItem } from "../system/components/NavItem";
import { Notice } from "../system/components/Notice";
import { StatusMark } from "../system/components/StatusMark";
import { ThreadDeleteDialog } from "../system/components/ThreadDeleteDialog";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { ThreadItem, ThreadItemContinuation } from "../system/components/ThreadItem";
import { ThreadTagEditor } from "../system/components/ThreadTagEditor";
import { ThreadMovePicker } from "../system/components/ThreadMovePicker";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { useSidebarThreadSelection } from "../system/components/SidebarThreadSelection";
import { formatCount, formatNumber } from "../../../ui-core/src";
import { ReleaseNotice } from "./StudioUpdates";
import { ThreadHeader } from "./ThreadHeader";
import { Conversation } from "./Conversation";
import { Inbox } from "./Inbox";
import { Analytics } from "./Analytics";
import { AppsHost } from "./Apps";
import { Branches } from "./Branches";
import { Settings } from "./Settings";
import { Setup } from "./Setup";
import { SettingsView } from "./SettingsView";
import { AuthPrompt } from "./AuthPrompt";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { layoutWidthStyle } from "../system/layout";

const SEARCH_DEBOUNCE_MS = 200;
// Every sidebar scope reserves one tag filter for the Pinned band.
const MAX_SELECTED_TAGS = threadListLimits.maxTags - 1;
const sidebarLinkId = (key: string) => `thread-link-sidebar-${encodeURIComponent(key)}`;
const sidebarItem = (link: Element | null | undefined) => link?.closest<HTMLElement>('[role="treeitem"]');
type SidebarNodeProps = { node: SidebarOccurrence; renderRow: (node: SidebarOccurrence, live: SidebarOccurrence["row"], group: ComponentChildren) => ComponentChildren; labels: { loading: string; retry: string; more: string } };
function SidebarOccurrenceNode({ node, renderRow, labels }: SidebarNodeProps) {
  const { owner, parent, archiveMode } = node.query;
  const opener = useRef<HTMLButtonElement>(null);
  type Handoff = { kind: "idle" } | { kind: "pending"; token: object } | { kind: "accepted"; target?: string };
  const claim = useSignal<Handoff>({ kind: "idle" });
  const handoff = claim.value;
  const revoke = () => { if (claim.peek().kind !== "idle") claim.value = { kind: "idle" }; };
  const ownerView = owner.owner.value;
  const instance = ownerView.state === "connected" ? ownerView.info.instance_id : undefined;
  useLayoutEffect(() => revoke, [owner, instance, parent, archiveMode, node.expanded]);
  useLayoutEffect(() => {
    if (handoff.kind !== "accepted" || claim.peek() !== handoff) return;
    if (document.activeElement === opener.current) {
      const child = node.children.find(child => child.row.thread_id === handoff.target);
      if (child) sidebarItem(document.getElementById(sidebarLinkId(child.occurrence)))?.focus();
    }
    revoke();
  }, [handoff, node.children]);
  const live = owner.threadRows.value.get(parent) ?? node.row;
  const disabled = !node.page || node.busy || handoff.kind !== "idle";
  const group = node.expanded ? <div role="group" aria-label={live.title} aria-busy={node.busy || undefined}>
    {node.children.map(child => <SidebarOccurrenceNode key={child.occurrence} node={child} renderRow={renderRow} labels={labels} />)}
    {node.footer || handoff.kind !== "idle" ? <ThreadItemContinuation key="continuation" id={`thread-tree-more-${encodeURIComponent(node.occurrence)}`} depth={node.depth + 1}
      buttonRef={opener} aria-level={node.depth + 2} aria-setsize={-1} aria-posinset={node.children.length + 1} tabIndex={-1}
      aria-disabled={disabled || undefined} onBlur={revoke} onClick={() => {
        if (disabled || claim.peek().kind !== "idle") return;
        const token = document.activeElement === opener.current ? {} : undefined;
        if (token) claim.value = { kind: "pending", token };
        void owner.loadMoreParentChildren(parent, archiveMode).then(rows => {
          const current = claim.peek();
          if (current.kind === "pending" && current.token === token) claim.value = { kind: "accepted", target: rows?.[0] };
        });
      }}>{node.busy || handoff.kind === "pending" ? labels.loading : node.page?.error ? labels.retry : labels.more}</ThreadItemContinuation> : null}
  </div> : null;
  return renderRow(node, live, group);
}

export function App({ context }: { context: DesignContext }) {
  return <OverlayHost><AppSurface context={context} /></OverlayHost>;
}

function AppSurface({ context }: { context: DesignContext }) {
  const model = context.model;
  const renameThread = useRef<() => void>(null);
  const appRef = useRef<HTMLDivElement>(null);
  const panelVisible = () => (appRef.current?.clientWidth ?? 0) >= 1180;
  const sidebarPane = useClockPane();
  const [phonePanel, setPhonePanel] = useState<string>();
  const activityThread = model.coreActivityThread.value;
  const openThread = model.handle.value?.threadId;
  useEffect(() => {
    if (!activityThread || activityThread !== openThread) return;
    model.coreActivityThread.value = undefined;
    model.setPanelTab("work");
    if (matchMedia("(max-width: 899px)").matches) setPhonePanel(activityThread);
  }, [activityThread, model, openThread]);
  const togglePanelSheet = () => {
    const thread = model.handle.peek()?.threadId;
    if (thread) setPhonePanel(current => current === thread ? undefined : thread);
  };
  useLayoutEffect(() => model.bindPanelPreference({
    visible: panelVisible,
    collapsed: () => context.prefs.peek().panelCollapsed === true,
    write: panelCollapsed => context.setPrefs({ panelCollapsed }),
  }), [model, context]);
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
  const sidebarPosition = useRef<{ id: string; index: number; next?: string; previous?: string }>();

  const sidebarLinks = () => [...(sidebarListRef.current?.querySelectorAll<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? [])];
  const rememberSidebarPosition = (id: string, links = sidebarLinks()) => {
    const index = links.findIndex(link => link.id === id);
    if (index >= 0) sidebarPosition.current = { id, index, next: links[index + 1]?.id, previous: links[index - 1]?.id };
  };
  const resolveSidebarLink = (linkId: string, threadId?: string) => {
    const links = sidebarLinks();
    const href = threadId === undefined ? undefined : formatRoute({ view: "conversation", threadId });
    const direct = links.find(link => link.id === linkId) ?? (href && links.find(link => link.getAttribute("href") === href));
    if (direct) return sidebarItem(direct) ?? direct;
    const position = sidebarPosition.current?.id === linkId ? sidebarPosition.current : undefined;
    return sidebarItem(position ? links.find(link => link.id === position.next)
      ?? links.find(link => link.id === position.previous) ?? links[Math.min(position.index, links.length - 1)] : undefined)
      ?? document.getElementById("sidebar-thread-list-heading");
  };
  const t = model.t.value;
  const route = model.route.value;
  useEffect(() => { model.actionError.value = undefined; }, [model, route]);
  const [drawer, setDrawer] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [responsiveReady, setResponsiveReady] = useState(false);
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
  useLayoutEffect(() => {
    const app = appRef.current;
    const shell = shellRef.current;
    if (!app || !shell) return;
    const fit = () => {
      const narrow = getComputedStyle(shell).getPropertyValue("--thread-sidebar-mode").trim() === "drawer";
      setNarrow(narrow);
      setResponsiveReady(true);
      if (!narrow) setDrawer(false);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(app);
    return () => observer.disconnect();
  }, []);
  const dialog = useWorkSheetDialog({ open: narrow === true && drawer, onClose: closeDrawer,
    getReturnFocusTarget: () => drawerOpener.current,
    focusOnOpen: () => drawerClose.current?.focus() });
  const Sidebar = narrow ? "dialog" : "aside";
  const sidebarClock = sidebarPane.visible ? model.coarseNow : undefined;
  const [settings, setSettings] = useState(false);
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<ListFilter>({});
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
        context.setPrefs({ navCollapsed: !context.prefs.value.navCollapsed });
        return;
      }
      if (panelShortcut(e) && model.route.peek().view === "conversation" && model.handle.peek()) {
        e.preventDefault();
        if (!panelVisible() || phonePanel === model.handle.peek()?.threadId) togglePanelSheet();
        else model.togglePanel();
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
  }, [model, context, phonePanel]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const next: ListFilter = { ...filters, ...(query.trim() ? { query: query.trim() } : {}) };
      const current = model.data.listFilter.peek();
      if (current.query !== next.query || current.archived !== next.archived || current.awaiting !== next.awaiting || current.cwd !== next.cwd
        || JSON.stringify(current.tags) !== JSON.stringify(next.tags)) model.data.setListFilter(next);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [model, query, filters, route.view]);

  const nav = (view: ViewName, role: IconRole, label: string, count?: number | `${number}+`) => <NavItem key={view} href={formatRoute({ view })} role={role} label={label} current={route.view === view} {...(count !== undefined ? { count } : {})} />;
  const conversationNav = nav("conversation", "nav.conversation", t("view.conversation"));
  const inboxNav = nav("inbox", "nav.inbox", t("view.inbox"), formatCount(model.pendingCount.value));
  const moreItems = ([["apps", "nav.apps"], ["branches", "nav.branches"], ["analytics", "nav.analytics"], ["settings", "nav.settings"]] as const).map(([view, role]) => ({ key: view, href: formatRoute({ view }), role, label: t(`view.${view}`), current: route.view === view }));

  const list = model.data.threadList.value;
  const sidebarSelected = route.view === "conversation" ? model.selectedId.value : undefined;
  const appliedFilter = list.filter;
  const flat = !!(appliedFilter?.query || appliedFilter?.cwd || appliedFilter?.tags?.length
    || appliedFilter?.awaiting || (appliedFilter?.archived && appliedFilter.archived !== "exclude"));
  const pinned = model.data.pinnedThreads.value;
  const pinnedIds = model.data.pinnedThreadIds.value;
  const archive = model.data.archivedList.value;
  const listed = list.acceptedRows;
  const archived = archive.acceptedRows;
  const sidebarVisible = !responsiveReady ? false : narrow ? drawer : !context.prefs.value.navCollapsed;
  const closedBands = context.prefs.value.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
  const openParents = context.prefs.value.sidebarOpenParents;
  const childPages = model.data.childLists.value;
  const { groups, demand: childDemand, revealBands, revealParents } = useMemo(() => sidebarTree({ owner: model.data, pins: pinned, pinIds: pinnedIds,
    listed: listed ?? [], archived: archived ?? [], flat, selected: sidebarSelected, visible: sidebarVisible, closed: closedBands, open: openParents ?? [],
    allMore: list.nextCursor !== undefined, archiveMore: archive.nextCursor !== undefined }),
    [model.data, pinned, pinnedIds, listed, list.nextCursor, archived, archive.nextCursor, flat, sidebarSelected, sidebarVisible, closedBands, openParents, childPages]);
  const childHandles = useRef<{ owner: typeof model.data; handles: Map<string, Handle> }>({ owner: model.data, handles: new Map() });
  useLayoutEffect(() => {
    const current = childHandles.current;
    if (current.owner !== model.data) {
      for (const handle of current.handles.values()) handle.close();
      current.handles.clear();
      current.owner = model.data;
    }
    for (const [key, query] of childDemand) {
      if (!current.handles.has(key)) current.handles.set(key, query.owner.trackParentChildren(query.parent, query.archiveMode));
    }
    for (const [key, handle] of current.handles) if (!childDemand.has(key)) { handle.close(); current.handles.delete(key); }
  }, [model, childDemand]);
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
    const prefs = context.prefs.peek();
    const closed = prefs.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
    const parents = prefs.sidebarOpenParents ?? [];
    const nextClosed = closed.filter(key => !bands.some(band => band === key));
    const additions = ancestors.filter(key => !parents.includes(key));
    if (nextClosed.length !== closed.length || additions.length) {
      context.setPrefs({ sidebarClosedBands: nextClosed, sidebarOpenParents: [...parents, ...additions].slice(-1000) });
    }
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
    const keys = (context.prefs.peek()[field] ?? (field === "sidebarClosedBands" ? DEFAULT_CLOSED_SIDEBAR_BANDS : [])).filter(key => key !== id);
    context.setPrefs({ [field]: add ? [...keys, id].slice(-1000) : keys });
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
  const changeFilters = (change: ListFilter) => setFilters(current => ({ ...current, ...change }));
  const activeFilters = [
    ...(filters.awaiting ? [{ key: "awaiting", icon: "panel.reply_needed" as const, label: t("sidebar.needsYou"), remove: () => changeFilters({ awaiting: undefined }) }] : []),
    ...(filters.cwd ? [{ key: "cwd", label: filters.cwd, remove: () => changeFilters({ cwd: undefined }) }] : []),
    ...(filters.tags ?? []).map(tag => ({ key: `tag:${tag}`, icon: "action.editTags" as const, label: tag, remove: () => changeFilters({ tags: filters.tags?.length === 1 ? undefined : filters.tags?.filter(value => value !== tag) }) })),
  ];
  const selectedTags = filters.tags ?? [];
  const filterEntries = ({ tags, directories, moreTags, moreDirectories }: Parameters<Parameters<typeof FilterMenu>[0]["entries"]>[0]) => [
    { key: "awaiting", icon: "panel.reply_needed" as const, label: t("sidebar.needsYou"), onSelect: () => changeFilters({ awaiting: filters.awaiting ? undefined : "human" }) },
    ...(canCwd ? directories.map(cwd => ({ key: `cwd:${cwd}`, icon: "thread.directory" as const, label: t("sidebar.directory", { name: cwd }), onSelect: () => changeFilters({ cwd }) })) : []),
    ...(canTag ? tags.map(tag => ({
      key: `tag:${tag}`, icon: "action.editTags" as const, label: t("sidebar.tag", { name: tag }),
      disabled: selectedTags.includes(tag) || selectedTags.length >= MAX_SELECTED_TAGS,
      onSelect: () => changeFilters({ tags: [...selectedTags, tag] }),
    })) : []),
    ...(moreTags ? [{ key: "more-tags", icon: "sidebar.moreFilters" as const, label: t("org.moreTags"), keepOpen: true, onSelect: moreTags }] : []),
    ...(moreDirectories ? [{ key: "more-cwds", icon: "sidebar.moreFilters" as const, label: t("org.moreDirs"), keepOpen: true, onSelect: moreDirectories }] : []),
  ];

  const selected = model.selectedId.value;
  const row = model.selectedRow.value;
  const details = model.details.value;
  const conn = model.connection.value;
  const desktop = model.data.desktop.value;
  const desktopDiagnostic = model.data.desktopDiagnostic.value;
  const title = route.view === "conversation" ? (details?.title ?? row?.summary.title) : t(`view.${route.view}`);

  const [deferredExit, setDeferredExit] = useState<"detached" | "not-sent">();
  const [wasConnected, setWasConnected] = useState(false);
  useEffect(() => { if (conn === "connected") setWasConnected(true); }, [conn]);
  const launcher = model.data.launcher.value;
  const owner = model.data.owner.value;
  const failure = launcher?.phase === "failed" ? launcher.failure : undefined;
  const refusal = failure ? (failure.kind === "protocol_mismatch" ? failure.message : undefined)
    : owner.state === "protocol_refused" ? owner.refusal : undefined;
  const connectionState = conn === "connected" ? "connected" : refusal ? "mismatch"
    : conn === "ownerDown" || conn === "authNeeded" ? "disconnected" : wasConnected ? "reconnecting" : "connecting";
  const statusFooter = <footer class={`status${connectionState === "connected" ? "" : " status-attention"}`}>
    {connectionState === "connected" && desktop && model.data.coreManagement.value ? <CoreStatusLink model={model} /> : <StatusMark feedback
      status={connectionState === "connected" ? "completed" : connectionState === "disconnected" || connectionState === "mismatch" ? "recovery" : "waiting"}
      label={t(`conn.${connectionState}`)} />}
    {connectionState === "connected" ? null : <span>{connectionState === "mismatch" ? refusal && protocolRefusalText(refusal, t) : t(`conn.guidance.${connectionState}`)}</span>}
    {connectionState === "mismatch" ? <a class="nav-link" href="https://github.com/tya5/shellboy-studio/releases">{t("conn.releaseNotes")}</a>
      : connectionState === "disconnected" ? <a class="nav-link" href={formatRoute({ view: "setup" })}>{t("setup.openConnection")}</a> : null}
    <div class="right">
      {connectionState === "connected" ? <span>{t("conn.live")}</span> : null}
    </div>
  </footer>;

  const rescue = model.data.rescue.value;
  const rescueChat = rescue ? <AppRescue key="rescue" t={t} state={rescue} mainReady={conn === "connected"} scope={model}
    readRescue={() => model.data.rescue.peek()} send={command => model.data.link.rescueAction(command)}>
    {!rescue.closing && rescue.session && rescue.thread && <AppRescueConversation key={JSON.stringify([rescue.session, rescue.thread])}
      main={model} session={rescue.session} thread={rescue.thread} />}
  </AppRescue> : null;
  if (deferredExit === "detached") return <div class="app" ref={appRef}>
    <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
    <main class="startup-troubleshooting"><div role="status">{t("launcher.exitDeferred")}</div></main>
  </div>;

  const startupTrouble = launcher?.phase === "failed" || launcher?.failure?.kind === "exited_before_ready";
  const startupVisible = desktop && model.data.coreManagement.value && conn !== "connected" && launcher
    && (launcher.phase === "starting" || startupTrouble);
  const startup = <>
      <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
      {startupVisible && (startupTrouble
        ? <StartupTroubleshooting key={launcher.phase} model={model} state={launcher} t={t} />
        : (() => {
          const onQuit = () => {
            if (!model.data.link.launcherAction("exit")) { setDeferredExit("not-sent"); return; }
            setDeferredExit("detached");
            model.data.link.stop();
          };
          const quitNotSent = deferredExit === "not-sent";
          return <StartupProgress stage={model.data.startupStage.value} record={model.data.startupProgress.value} t={t} quitNotSent={quitNotSent} onQuit={onQuit} />;
        })())}
  </>;
  const normal = () => (
      <div class={context.prefs.value.navCollapsed ? "shell nav-collapsed" : "shell"} style={layoutWidthStyle(context.prefs.value)} ref={shellRef}>
        <LayoutSeparator side="left" label={t("threads.resizeSidebar")} controls="thread-sidebar"
          width={readSidebarWidth(context.prefs.value.sidebarWidth)} min={SIDEBAR_WIDTH_MIN} max={SIDEBAR_WIDTH_MAX}
          disabled={context.prefs.value.navCollapsed} onWidth={sidebarWidth => context.setPrefs({ sidebarWidth })} />
        <Sidebar {...(narrow ? dialog : {})} id="thread-sidebar" class="side" aria-label={t("threads.title")}>
          <div class="side-header">
            <div class="brand">
              <BrandLogo />
              <span class="brand-label">{t("brand")}</span>
              {narrow ? <Tooltip label={t("threads.close")}><Button variant="ghost" icon buttonRef={drawerClose} label={t("threads.close")} onClick={closeDrawer}><Icon role="settings.close" /></Button></Tooltip> : null}
            </div>
          </div>
          <div class="side-middle">
            {!(narrow && threadSelection.selecting) ? <nav class="nav" aria-label={t("nav.views")}>
              {conversationNav}
              {inboxNav}
              {moreItems.map((i) => <NavItem key={i.key} href={i.href} role={i.role} label={i.label} current={i.current} />)}
            </nav> : null}
            <div class="sidehead">
            <h2 id="sidebar-thread-list-heading" class="group-label" tabIndex={-1}>{t("threads.title")}</h2>
            {threadSelection.start()}
          </div>
          <div class="side-search">
            <div class="side-controls">
              <Field ariaLabel={t("threads.search")} placeholder={t("threads.search")} leading={<Icon role="thread.search" size="small" />} value={query} onInput={e => setQuery(e.currentTarget.value)} />
              <FilterMenu key={formatRoute(route)} label={t("sidebar.filters")} count={activeFilters.length} entries={filterEntries} data={model.data} canTag={canTag} canCwd={canCwd} />
              <Button variant="ghost" icon label={t("threads.new")} title={t("threads.new")} onClick={() => { setDrawer(false); void model.createThread(); }}><Icon role="thread.create" size="small" /></Button>
            </div>
            <FilterChips items={activeFilters.map(item => ({ ...item, removeLabel: t("sidebar.remove", { name: item.label }) }))} clearLabel={t("sidebar.clear")} onClear={() => { setFilters({}); setQuery(""); }} />
          </div>
          {threadSelection.bar()}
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
            {model.data.activePartial.value ? <div class="side-search"><Notice tone="wait">{t("threads.activePartial")}</Notice><Button variant="ghost" onClick={() => void model.data.refreshActiveStatus()}>{t("action.retry")}</Button></div> : null}
            {model.data.pinnedError.value ? <div class="side-search"><Notice tone="bad">{t("common.readError", { message: model.data.pinnedError.value.message })}</Notice></div> : null}
            <div class="tree">
              {groups.map(group => {
                const label = t(group.key === "pins" ? "sidebar.pinned" : group.key === "archive" ? "sidebar.archive" : "sidebar.all");
                const open = group.open;
                const fold = { open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), showLabel: t("sidebar.expandGroup", { name: label }), hideLabel: t("sidebar.collapseGroup", { name: label }),
                  onToggle: () => setFold("sidebarClosedBands", group.key, open) };
                const pages = group.key === "archive" ? archive : list;
                const count = pages.loaded ? t("org.bandCount", { n: `${formatNumber(group.count, model.lang.value)}${group.partial ? "+" : ""}` }) : "";
                const treeName = count ? `${label}, ${count}` : label;
                const roots = group.roots;
                const renderRow = (node: SidebarOccurrence, live: SidebarOccurrence["row"], descendants: ComponentChildren) => {
                  const { position, occurrence } = node;
                  const { row } = node;
                  const id = row.thread_id;
                  const status = (live.awaiting_named_count ?? 0) > 0 ? "awaiting" : statusOfActivity(live.activity);
                  const unread = model.sidebarUnread(live);
                  const number = (value: number) => formatNumber(value, model.lang.value);
                  const counts = node.descendants.count || node.awaiting || node.running ? { ...(node.descendants.count ? { n: `${number(node.descendants.count)}${node.descendants.partial ? "+" : ""}` } : {}), awaiting: number(node.awaiting), running: number(node.running) } : undefined;
                  return <ThreadItem key={occurrence} sidebar treePosition={position} group={descendants} unread={unread} beforeLink={threadSelection.checkbox(id, live.title, row.archived_at !== undefined)} linkId={sidebarLinkId(occurrence)}
                    href={formatRoute({ view: "conversation", threadId: id })} title={live.title}
                    status={status} statusLabel={status ? statusLabel(t, status) : ""}
                    depth={node.depth} current={id === sidebarSelected} pending={live.awaiting_named_count ?? 0} pendingExact={live.awaiting_named_count_exact === true} age={clockAge(sidebarClock, live.updated_at)}
                    childrenFold={!flat && node.row.has_children ? { count: counts?.n, awaiting: counts && node.awaiting ? counts.awaiting : undefined, running: counts && node.running ? counts.running : undefined, open: node.expanded,
                      label: node.descendants.count ? t("sidebar.children", counts!) : t("sidebar.childrenAvailable"),
                      awaitingLabel: t("sidebar.needsYou"), runningLabel: statusLabel(t, "running"),
                      onToggle: value => setFold("sidebarOpenParents", occurrence, value) } : undefined}
                    onSelect={() => setDrawer(false)}
                    menu={{ label: t("thread.rowMenu"), entries: [{ key: "read-state", icon: unread ? "thread.markRead" : "thread.markUnread", label: t(unread ? "sidebar.markRead" : "sidebar.markUnread"), disabled: !live.last_end_message?.node_id, onSelect: () => actions.scope.admit(() => model.markSidebarUnread(live, !unread)) }, ...threadMenuEntries(model, row,
                      (target, opener) => { actions.deletion.value = { threadId: target.thread_id, rowKey: occurrence, opener }; }, actions, { ...(canTag ? { onEditTags: opener => editThreadTags(id, opener) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: opener => moveThread(id, live.title, row.parent_thread_id, opener) } : {}) })] }} />;
                };
                return <ThreadGroup key={group.key} label={label} count={count || (!pages.loaded && pages.loading ? <LoadingCount /> : "")} countLoading={!pages.loaded && pages.loading} fold={fold}>
                  {open && roots.length ? <SidebarTree name={treeName}>
                    {roots.map(node => <SidebarOccurrenceNode key={node.occurrence} node={node} renderRow={renderRow} labels={{ loading: t("common.loadingRows"), retry: t("action.retry"), more: t("threads.more") }} />)}
                  </SidebarTree> : null}
                  {/* Each paged band ends with its own Show more, so All's does not sit under Archive; `.side-note` gives it the rows' space-8 inset. */}
                  {open && group.key !== "pins" && pages.nextCursor ? <div class="side-note">{(group.key === "archive" ? model.data.canLoadMoreArchived() : model.data.canLoadMoreThreads())
                    ? <Button variant="list-action" disabled={pages.loadingMore} disabledReason={t("common.loadingRows")} onClick={() => void (group.key === "archive" ? model.data.loadMoreArchived() : model.data.loadMoreThreads())}>{t("threads.more")}</Button>
                    : t("threads.capped")}</div> : null}
                </ThreadGroup>;
              })}
            </div>
            {!list.loaded && list.loading ? <LoadingRows label={t("common.loading")} rows={2} /> : null}
            {list.loaded && !listed?.length && !list.nextCursor ? <div class="side-note">{query || activeFilters.length ? t("threads.noMatch") : t("threads.empty")}</div> : null}
          </div>
          </div>
          <ShellFooter side="left"><ShellToggle panel={false} expanded={!context.prefs.value.navCollapsed} label={context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} title={`${context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} (Cmd/Ctrl+B)`} onClick={() => context.setPrefs({ navCollapsed: !context.prefs.value.navCollapsed })} /></ShellFooter>
          {narrow ? <ModalOverlaySlot /> : null}
        </Sidebar>
        <div class="main">
          {route.view === "conversation" ? <ThreadHeader renameRef={renameThread} key={selected} fallback={fallback} model={model} actions={actions} settings={settings} onSettings={() => setSettings(!settings)} listButtonRef={drawerOpener} onList={() => setDrawer(true)} onDelete={(threadId, opener) => { actions.deletion.value = { threadId, opener }; }} onEditTags={editThreadTags} onMove={moveThread} /> : <header class="top">
            <span class="menu"><Button variant="ghost" icon label={t("threads.open")} buttonRef={drawerOpener} onClick={() => setDrawer(true)}><Icon role="nav.openThreadList" /></Button></span>
            <div class="crumb"><b>{title ?? ""}</b></div>
            <div class="right"><Button variant="ghost" icon label={settings ? t("settings.close") : t("settings.open")} aria-expanded={settings} data-settings-toggle onClick={() => setSettings(!settings)}><Icon role="settings.applicationPanel" /></Button></div>
          </header>}
          {settings ? <Settings context={context} onClose={() => setSettings(false)} /> : null}
          <div class="alerts">
            <ReleaseNotice context={context} t={t} />
            {conn === "authNeeded" ? <AuthPrompt context={context} /> : null}
            <CoreBanner model={model} />
            {conn === "ownerDown" && !model.data.coreManagement.value ? <Notice tone="wait">{t("banner.ownerDown")}</Notice> : null}
            {conn === "connected" && launcher?.setup_warning ? <SetupWarning t={t} warning={launcher.setup_warning} dataDir={model.data.dataDir.value} log={launcher.studio_log} /> : null}
            {desktopDiagnostic ? <Notice tone="wait">{desktopDiagnostic}</Notice> : null}
            {model.threadOpenError.value ? <Notice tone="wait">{model.threadOpenError.value}</Notice> : null}
            {actions.feedback.value ? <Notice tone={actions.feedback.value.kind === "error" ? "bad" : undefined}>{actions.feedback.value.text}</Notice> : null}
            {model.actionError.value ? <Notice tone={model.actionError.value.kind === "error" ? "bad" : undefined}>{model.actionError.value.text}</Notice> : null}
          </div>
          {tagDraft.open && tagDraft.target ? <ThreadTagEditor key={`${actions.scope.key}:${tagDraft.id}`} model={model} actions={actions} threadId={tagDraft.target} opener={() => visibleSidebarTarget(tagOpener)} fallback={fallback} /> : null}
          {move.kind !== "idle" ? <ThreadMovePicker key={`${actions.scope.key}:${move.threadId}`} model={model} actions={actions} opener={() => visibleSidebarTarget(moveOpener)} fallback={fallback} /> : null}
          {threadSelection.dialog(id => model.data.threadRows.value.get(id)?.title ?? [...(listed ?? []), ...(archived ?? []), ...pinned].find(row => row.thread_id === id)?.title)}
          {deleteThread ? <ThreadDeleteDialog key={deleteThread.threadId} model={model} actions={actions} target={deleteThread} getReturnFocusTarget={id => (deleteThread.rowKey ? visibleSidebarTarget(resolveSidebarLink(sidebarLinkId(deleteThread.rowKey), id)) : visibleSidebarTarget(deleteThread.opener)) ?? fallback()} onClose={() => { if (actions.deletion.peek() === deleteThread) actions.deletion.value = undefined; }} /> : null}
          <section class="view" aria-label={title}>
            <AppsHost context={context} narrow={narrow} />
            {route.view === "apps" ? null : route.view === "conversation" ? <Conversation onRenameThread={() => renameThread.current?.()} model={model} panelCollapsed={context.prefs.value.panelCollapsed} rightPanelWidth={context.prefs.value.rightPanelWidth} onPanelWidth={rightPanelWidth => context.setPrefs({ rightPanelWidth })} phonePanel={!!selected && phonePanel === selected} onTogglePhonePanel={togglePanelSheet} onClosePhonePanel={() => setPhonePanel(undefined)} onOpenPhonePanel={() => setPhonePanel(selected)} /> : route.view === "inbox" ? <Inbox model={model} /> : route.view === "analytics" ? <Analytics context={context} /> : route.view === "branches" ? <Branches model={model} /> : route.view === "setup" ? <Setup context={context} /> : <SettingsView context={context} narrow={narrow} />}
          </section>
          {statusFooter}
          <nav class="tabbar" aria-label={t("nav.views")}>
            {inboxNav}
            {conversationNav}
            <MoreMenu label={t("nav.more")} items={moreItems} />
          </nav>
        </div>
      </div>
  );
  return <div class="app" ref={appRef}>
    <AppRescuePlacement startupVisible={!!startupVisible} state={rescue} startup={startup} rescue={rescueChat} normal={normal} />
  </div>;
}
