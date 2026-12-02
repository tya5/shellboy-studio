import { Fragment } from "preact";
import { useWorkSheetDialog } from "../system/components/WorkSheet";
import { clockAge, useClockPane } from "./clock-display";
import { SetupWarning, StartupTroubleshooting } from "./StartupTroubleshooting";
import { CoreBanner, CoreStatusLink } from "./CoreSettings";
import { SidebarTree, siblingPositions } from "./SidebarTree";
import threadListLimits from "../../../data/src/core-thread-list-limits.json";
import type { ThreadSummary } from "../../../data/src/protocol";
import type { ListFilter } from "../../../data/src/store";
import { DEFAULT_CLOSED_SIDEBAR_BANDS } from "../../../ui-core/src/prefs";
import { sidebarGroups, type SidebarRow } from "../../../ui-core/src/sidebar";
import { BrandLogo } from "../system/components/BrandLogo";
import { threadMenuEntries } from "../system/components/thread-menu";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CAPABILITY_TAGS, CAPABILITY_CWDS, CAPABILITY_REPARENT, formatRoute, readSidebarWidth, SIDEBAR_WIDTH_MAX, SIDEBAR_WIDTH_MIN, statusLabel, viewShortcut, navShortcut, panelShortcut, type DesignContext, type ViewName } from "../../../ui-core/src";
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
import { ThreadDeleteDialog, type ThreadDeleteTarget } from "../system/components/ThreadDeleteDialog";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { ThreadItem } from "../system/components/ThreadItem";
import { ThreadTreeMore } from "../system/components";
import { ThreadTagEditor } from "../system/components/ThreadTagEditor";
import { ThreadMovePicker } from "../system/components/ThreadMovePicker";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { useSidebarThreadSelection } from "../system/components/SidebarThreadSelection";
import { formatCount, formatNumber } from "../../../ui-core/src";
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

export function App({ context }: { context: DesignContext }) {
  const model = context.model;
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
  const threadSelection = useSidebarThreadSelection(model, () => document.getElementById("sidebar-thread-list-heading"));
  const [deleteThread, setDeleteThread] = useState<ThreadDeleteTarget & { rowKey: string }>();
  const [tagEditorId, setTagEditorId] = useState<string>();
  const sidebarListRef = useRef<HTMLDivElement>(null);
  const setSidebarPane = useCallback((node: HTMLDivElement | null) => {
    sidebarListRef.current = node;
    sidebarPane.ref(node);
  }, [sidebarPane.ref]);
  const lastSidebarFocus = useRef<string>();
  // Where the last focused link is, so focus can land on whatever takes its place. One entry.
  const sidebarPosition = useRef<{ id: string; index: number }>();

  const sidebarLinks = () => [...(sidebarListRef.current?.querySelectorAll<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? [])];
  const rememberSidebarPosition = (id: string, links = sidebarLinks()) => {
    const index = links.findIndex(link => link.id === id);
    if (index >= 0) sidebarPosition.current = { id, index };
  };
  const resolveSidebarLink = (linkId: string, threadId?: string) => {
    const links = sidebarLinks();
    const href = threadId === undefined ? undefined : formatRoute({ view: "conversation", threadId });
    const direct = links.find(link => link.id === linkId) ?? (href && links.find(link => link.getAttribute("href") === href));
    if (direct) return direct;
    const position = sidebarPosition.current?.id === linkId ? sidebarPosition.current.index : undefined;
    return (position !== undefined ? links[position] ?? links[Math.min(position - 1, links.length - 1)] : undefined)
      ?? document.getElementById("sidebar-thread-list-heading");
  };
  const t = model.t.value;
  const route = model.route.value;
  useEffect(() => { model.actionError.value = undefined; }, [model, route]);
  const [drawer, setDrawer] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const drawerOpener = useRef<HTMLButtonElement>(null);
  const drawerClose = useRef<HTMLButtonElement>(null);
  const closeDrawer = () => setDrawer(false);
  useLayoutEffect(() => {
    const app = appRef.current;
    const shell = shellRef.current;
    if (!app || !shell) return;
    const fit = () => {
      const narrow = getComputedStyle(shell).getPropertyValue("--thread-sidebar-mode").trim() === "drawer";
      setNarrow(narrow);
      if (!narrow) setDrawer(false);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(app);
    return () => observer.disconnect();
  }, []);
  const dialog = useWorkSheetDialog({ open: narrow && drawer, onClose: closeDrawer,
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
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229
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
  const archived = archive.items;
  const availability = model.data.childAvailability.value;
  const rowFor = (band: "pins" | "all" | "archive", row: ThreadSummary, parentId?: string) => ({
    ...(model.data.threadRows.value.get(row.thread_id) ?? row),
    has_children: availability.get(model.data.childAvailabilityKey(band, row.thread_id, parentId)) ?? row.has_children,
  });
  const scopedPages = useMemo(() => {
    const result = { pins: new Map<string, ThreadSummary[]>(), all: new Map<string, ThreadSummary[]>(), archive: new Map<string, ThreadSummary[]>() };
    for (const band of ["pins", "all", "archive"] as const) {
      for (const [pageKey, page] of model.data.childLists.value) {
        const parsed = JSON.parse(pageKey) as [string, "only" | "exclude", string];
        if (parsed[0] !== band) continue;
        const parentId = parsed[2];
        const scopedRows = page.items.flatMap(id => {
          const row = model.data.threadRows.value.get(id);
          return row ? [{ ...row, has_children: model.data.childAvailability.value.get(model.data.childAvailabilityKey(band, row.thread_id, parentId)) ?? row.has_children }] : [];
        });
        result[band].set(parentId, [...(result[band].get(parentId) ?? []), ...scopedRows]);
      }
    }
    return result;
  }, [model.data.childLists.value, model.data.threadRows.value, availability]);
  const sidebarRows = useMemo(() => {
    const rows = new Map<string, ThreadSummary>();
    for (const row of list.items) rows.set(row.thread_id, rowFor("all", row));
    for (const row of model.data.pinnedThreads.value) rows.set(row.thread_id, rowFor("pins", row));
    for (const row of archived) rows.set(row.thread_id, rowFor("archive", row));
    for (const row of pinned) rows.set(row.thread_id, rowFor("pins", row));
    return [...rows.values()];
  }, [list.items, archived, pinned, model.data.pinnedThreads.value, model.data.threadRows.value, availability]);
  const groups = useMemo(() => sidebarGroups(sidebarRows, pinnedIds, sidebarSelected, flat, list.items.map(row => rowFor("all", row)), archived.map(row => rowFor("archive", row)), archive.nextCursor !== undefined, scopedPages),
    [sidebarRows, pinnedIds, sidebarSelected, flat, list.items, archived, archive.nextCursor, scopedPages, model.data.threadRows.value, availability]);
  const lowerBound = { pins: false, all: list.nextCursor !== undefined, archive: archive.nextCursor !== undefined };
  const revealGroups = JSON.stringify(groups.filter(group => group.rows.some(row => row.summary.thread_id === sidebarSelected)).map(group => group.key));
  const revealParents = JSON.stringify(groups.flatMap(group => group.rows.filter(row => row.reveal).map(row => row.key)));
  const closedBands = context.prefs.value.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
  const openParents = context.prefs.value.sidebarOpenParents ?? [];
  const childDemand = useMemo(() => {
    const demand = new Map<string, { band: "pins" | "all" | "archive"; id: string; archiveMode: "only" | "exclude" }>();
    for (const group of groups) {
      if (closedBands.includes(group.key)) continue;
      let hiddenBelow: number | undefined;
      for (const row of group.rows) {
        if (hiddenBelow !== undefined && row.depth > hiddenBelow) continue;
        const expanded = openParents.includes(row.key);
        if (expanded && row.summary.has_children) {
          const archiveMode = row.summary.archived_at ? "only" : "exclude";
          demand.set(`${group.key}:${archiveMode}:${row.summary.thread_id}`, { band: group.key, id: row.summary.thread_id, archiveMode });
        }
        hiddenBelow = row.summary.has_children && !expanded ? row.depth : undefined;
      }
    }
    return demand;
  }, [groups, closedBands, openParents]);
  const childHandles = useRef(new Map<string, ReturnType<typeof model.data.trackParentChildren>>());
  const focusAfterMore = useRef<{ band: "pins" | "all" | "archive"; parentId: string; archiveMode: "only" | "exclude"; before: Set<string> }>();
  useLayoutEffect(() => {
    const current = childHandles.current;
    for (const [key, handle] of current) if (!childDemand.has(key)) { handle.close(); current.delete(key); }
    for (const [key, demand] of childDemand) if (!current.has(key)) current.set(key, model.data.trackParentChildren(demand.band, demand.id, demand.archiveMode));
  }, [model, childDemand]);
  useEffect(() => () => { for (const handle of childHandles.current.values()) handle.close(); childHandles.current.clear(); }, [model]);
  useLayoutEffect(() => {
    const pending = focusAfterMore.current;
    if (!pending) return;
    const page = model.data.childLists.value.get(model.data.childPageKey(pending.band, pending.parentId, pending.archiveMode));
    const added = page?.items.find(id => !pending.before.has(id));
    const row = added && groups.find(group => group.key === pending.band)?.rows.find(item => item.summary.thread_id === added);
    if (!row) return;
    document.getElementById(sidebarLinkId(row.key))?.focus();
    focusAfterMore.current = undefined;
  }, [model.data.childLists.value, groups]);
  // Selection writes the same preferences as explicit disclosure; subsequent user folds win.
  useLayoutEffect(() => {
    const selectedGroups = JSON.parse(revealGroups) as string[];
    if (!selectedGroups.length) return;
    const prefs = context.prefs.peek();
    const closed = prefs.sidebarClosedBands ?? DEFAULT_CLOSED_SIDEBAR_BANDS;
    const parents = prefs.sidebarOpenParents ?? [];
    const selectedParents = JSON.parse(revealParents) as string[];
    const nextOpen = [...new Set([...parents, ...selectedParents])].slice(-1000);
    const nextClosed = closed.filter(key => !selectedGroups.includes(key));
    if (nextClosed.length !== closed.length || nextOpen.length !== parents.length || nextOpen.some((id, i) => parents[i] !== id)) {
      context.setPrefs({ sidebarClosedBands: nextClosed, sidebarOpenParents: nextOpen });
    }
  }, [context, sidebarSelected, revealGroups, revealParents]);
  // The links change only with the rows and the folds; a render for anything else scans nothing.
  useLayoutEffect(() => {
    const links = sidebarLinks();
    if (sidebarPosition.current) rememberSidebarPosition(sidebarPosition.current.id, links);
    const claimed = lastSidebarFocus.current;
    if (!claimed || links.some(link => link.id === claimed)) return;
    lastSidebarFocus.current = undefined;
    resolveSidebarLink(claimed)?.focus();
  }, [groups, closedBands, context.prefs.value.sidebarOpenParents]);
  const setFold = (field: "sidebarClosedBands" | "sidebarOpenParents", id: string, add: boolean) => {
    const keys = (context.prefs.peek()[field] ?? (field === "sidebarClosedBands" ? DEFAULT_CLOSED_SIDEBAR_BANDS : [])).filter(key => key !== id);
    context.setPrefs({ [field]: add ? [...keys, id].slice(-1000) : keys });
  };
  const editThreadTags = (id: string) => {
    model.threadActions.openTagsFor(id);
    setTagEditorId(id);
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
  const connectionState = conn === "connected" ? "connected" : launcher?.phase === "failed" && launcher.failure?.kind === "protocol_mismatch" ? "mismatch"
    : conn === "ownerDown" || conn === "authNeeded" ? "disconnected" : wasConnected ? "reconnecting" : "connecting";
  const statusFooter = <footer class={`status${connectionState === "connected" ? "" : " status-attention"}`}>
    {connectionState === "connected" && desktop && model.data.coreManagement.value ? <CoreStatusLink model={model} /> : <StatusMark feedback
      status={connectionState === "connected" ? "completed" : connectionState === "disconnected" || connectionState === "mismatch" ? "recovery" : "waiting"}
      label={t(`conn.${connectionState}`)} />}
    {connectionState === "connected" ? null : <span>{t(`conn.guidance.${connectionState}`)}</span>}
    {connectionState === "mismatch" ? <a class="nav-link" href="https://github.com/tya5/shellboy-studio/releases">{t("conn.releaseNotes")}</a>
      : connectionState === "disconnected" ? <a class="nav-link" href={formatRoute({ view: "setup" })}>{t("setup.openConnection")}</a> : null}
    <div class="right">
      {connectionState === "connected" ? <span>{t("conn.live")}</span> : null}
    </div>
  </footer>;

  if (deferredExit === "detached") return <div class="app" ref={appRef}>
    <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
    <main class="startup-troubleshooting"><div role="status">{t("launcher.exitDeferred")}</div></main>
  </div>;

  if (desktop && model.data.coreManagement.value && conn !== "connected" && launcher
      && (launcher.phase === "starting" || launcher.phase === "failed" || launcher.failure?.kind === "exited_before_ready")) {
    return <div class="app" ref={appRef}>
      <header class="brand"><BrandLogo /><span class="brand-label">{t("brand")}</span></header>
      <StartupTroubleshooting key={launcher.phase} model={model} state={launcher} t={t} />
      {launcher.phase === "starting" ? <div class="startup-troubleshooting">
        <Button onClick={() => {
          if (!model.data.link.launcherAction("exit")) { setDeferredExit("not-sent"); return; }
          setDeferredExit("detached");
          model.data.link.stop();
        }}>{t("launcher.exit")}</Button>
        {deferredExit === "not-sent" ? <Notice tone="bad">{t("launcher.exitNotSent")}</Notice> : null}
      </div> : null}
    </div>;
  }

  return (
    <div class="app" ref={appRef}>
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
            const link = target.closest<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]') ?? target.closest<HTMLElement>("[data-thread-row]")?.querySelector<HTMLAnchorElement>('a[id^="thread-link-sidebar-"]');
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
                const open = !closedBands.includes(group.key);
                const fold = { open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), showLabel: t("sidebar.expandGroup", { name: label }), hideLabel: t("sidebar.collapseGroup", { name: label }),
                  onToggle: () => setFold("sidebarClosedBands", group.key, open) };
                const pages = group.key === "archive" ? archive : list;
                const count = pages.loaded ? t("org.bandCount", { n: `${formatNumber(group.count, model.lang.value)}${lowerBound[group.key] ? "+" : ""}` }) : "";
                const treeName = count ? `${label}, ${count}` : label;
                const positions = siblingPositions(group.rows, !!lowerBound[group.key]);
                const childPages = (parentId: string, row?: SidebarRow) => model.data.childLists.value.get(model.data.childPageKey(group.key, parentId, row?.summary.archived_at ? "only" : group.key === "archive" ? "only" : "exclude"));
                const visibleIndexes: number[] = [];
                let visibilityCut: number | undefined;
                group.rows.forEach((row, index) => {
                  if (visibilityCut !== undefined && row.depth > visibilityCut) return;
                  visibleIndexes.push(index);
                  const expanded = openParents.includes(row.key);
                  visibilityCut = row.summary.has_children && !expanded ? row.depth : undefined;
                });
                const moreAt = new Map<number, string[]>();
                for (const parentIndex of visibleIndexes) {
                  const parent = group.rows[parentIndex]!;
                  if (!openParents.includes(parent.key) || !parent.summary.has_children) continue;
                  const page = childPages(parent.summary.thread_id, parent);
                  if (page?.nextCursor === undefined) continue;
                  const descendants = visibleIndexes.filter(index => index > parentIndex && group.rows[index]!.depth > parent.depth);
                  const boundary = descendants.at(-1) ?? parentIndex;
                  const parents = moreAt.get(boundary) ?? [];
                  parents.push(parent.summary.thread_id);
                  moreAt.set(boundary, parents);
                }
                let hiddenBelow: number | undefined;
                return <ThreadGroup key={group.key} label={label} count={count || (!pages.loaded && pages.loading ? <LoadingCount /> : "")} countLoading={!pages.loaded && pages.loading} fold={fold}>
                  {open && group.rows.length ? <SidebarTree name={treeName}>
                  {group.rows.map((r, index) => {
                    if (hiddenBelow !== undefined && r.depth > hiddenBelow) return null;
                    const id = r.summary.thread_id;
                    const expanded = openParents.includes(r.key);
                    const unread = model.sidebarUnread(r.summary);
                    const number = (value: number) => formatNumber(value, model.lang.value);
                    const page = childPages(id, r);
                    const counts = r.descendants ? { n: `${number(r.descendants)}${page?.nextCursor !== undefined ? "+" : ""}`, awaiting: number(r.awaiting), running: number(r.running) } : undefined;
                    hiddenBelow = r.summary.has_children && !expanded ? r.depth : undefined;
                    return <Fragment key={r.key}><ThreadItem key={r.key} sidebar treePosition={positions[index]} unread={unread} beforeLink={threadSelection.checkbox(id, r.summary.title, r.summary.archived_at !== undefined)} linkId={sidebarLinkId(r.key)}
                      href={formatRoute({ view: "conversation", threadId: id })} title={r.summary.title}
                      status={r.status} statusLabel={r.status ? statusLabel(t, r.status) : ""}
                      depth={r.depth} current={id === sidebarSelected} pending={r.pending} pendingExact={r.pendingExact} age={clockAge(sidebarClock, r.summary.updated_at)}
                      childrenFold={r.summary.has_children ? { count: counts?.n, awaiting: counts && r.awaiting ? counts.awaiting : undefined, running: counts && r.running ? counts.running : undefined, open: expanded,
                        label: counts ? t("sidebar.children", counts) : t("sidebar.childrenAvailable"),
                        awaitingLabel: t("sidebar.needsYou"), runningLabel: statusLabel(t, "running"),
                        onToggle: value => setFold("sidebarOpenParents", r.key, value) } : undefined}
                      onSelect={() => setDrawer(false)}
                      menu={{ label: t("thread.rowMenu"), entries: [{ key: "read-state", icon: unread ? "thread.markRead" : "thread.markUnread", label: t(unread ? "sidebar.markRead" : "sidebar.markUnread"), disabled: !r.summary.last_end_message?.node_id, onSelect: () => model.markSidebarUnread(id, !unread) }, ...threadMenuEntries(model, r.summary,
                        target => setDeleteThread({ threadId: target.thread_id, rowKey: r.key }), { ...(canTag ? { onEditTags: () => editThreadTags(id) } : {}), ...(model.data.capabilities.value.includes(CAPABILITY_REPARENT) ? { onMove: () => { model.threadActions.pickParent(id, r.summary.title, r.summary.parent_thread_id); setDrawer(false); } } : {}) })] }} />{(moreAt.get(index) ?? []).map(parentId => {
                      const parent = group.rows.find(row => row.summary.thread_id === parentId)!;
                      const page = childPages(parentId)!;
                      return <ThreadTreeMore key={`more:${parent.key}`} label={t("threads.more")} depth={parent.depth + 1} position={page.items.length + 1}
                        disabled={page.loading || page.loadingMore} onMore={() => { const archiveMode = parent.summary.archived_at ? "only" : group.key === "archive" ? "only" : "exclude"; focusAfterMore.current = { band: group.key, parentId, archiveMode, before: new Set(page.items) }; void model.data.loadMoreParentChildren(group.key, parentId, archiveMode); }} />;
                    })}</Fragment>;
                  })}
                  </SidebarTree> : null}
                  {/* Each paged band ends with its own Show more, so All's does not sit under Archive; `.side-note` gives it the rows' space-8 inset. */}
                  {open && group.key !== "pins" && pages.nextCursor ? <div class="side-note">{(group.key === "archive" ? model.data.canLoadMoreArchived() : model.data.canLoadMoreThreads())
                    ? <Button disabled={pages.loadingMore} onClick={() => void (group.key === "archive" ? model.data.loadMoreArchived() : model.data.loadMoreThreads())}>{t("threads.more")}</Button>
                    : t("threads.capped")}</div> : null}
                </ThreadGroup>;
              })}
            </div>
            {!list.loaded && list.loading ? <LoadingRows label={t("common.loading")} rows={2} /> : null}
            {list.loaded && list.items.length === 0 && !list.nextCursor ? <div class="side-note">{query || activeFilters.length ? t("threads.noMatch") : t("threads.empty")}</div> : null}
          </div>
          </div>
          <ShellFooter side="left"><ShellToggle panel={false} expanded={!context.prefs.value.navCollapsed} label={context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} title={`${context.prefs.value.navCollapsed ? t("nav.expand") : t("nav.collapse")} (Cmd/Ctrl+B)`} onClick={() => context.setPrefs({ navCollapsed: !context.prefs.value.navCollapsed })} /></ShellFooter>
        </Sidebar>
        <div class="main">
          {route.view === "conversation" ? <ThreadHeader key={selected} model={model} settings={settings} onSettings={() => setSettings(!settings)} listButtonRef={drawerOpener} onList={() => setDrawer(true)} onDelete={(threadId) => setDeleteThread({ threadId, rowKey: threadId })} onEditTags={threadId => { editThreadTags(threadId); setDrawer(false); }} /> : <header class="top">
            <span class="menu"><Button variant="ghost" icon label={t("threads.open")} buttonRef={drawerOpener} onClick={() => setDrawer(true)}><Icon role="nav.openThreadList" /></Button></span>
            <div class="crumb"><b>{title ?? ""}</b></div>
            <div class="right"><Button variant="ghost" icon label={settings ? t("settings.close") : t("settings.open")} aria-expanded={settings} data-settings-toggle onClick={() => setSettings(!settings)}><Icon role="settings.applicationPanel" /></Button></div>
          </header>}
          {settings ? <Settings context={context} onClose={() => setSettings(false)} /> : null}
          <div class="alerts">
            {conn === "authNeeded" ? <AuthPrompt context={context} /> : null}
            <CoreBanner model={model} />
            {conn === "ownerDown" && !model.data.coreManagement.value ? <Notice tone="wait">{t("banner.ownerDown")}</Notice> : null}
            {conn === "connected" && launcher?.setup_warning ? <SetupWarning t={t} warning={launcher.setup_warning} dataDir={model.data.dataDir.value} log={launcher.studio_log} /> : null}
            {desktopDiagnostic ? <Notice tone="wait">{desktopDiagnostic}</Notice> : null}
            {model.threadOpenError.value ? <Notice tone="wait">{model.threadOpenError.value}</Notice> : null}
            {model.actionError.value ? <Notice tone={model.actionError.value.kind === "error" ? "bad" : undefined}>{model.actionError.value.text}</Notice> : null}
            {tagEditorId ? <ThreadTagEditor model={model} threadId={tagEditorId} /> : null}
            {model.threadActions.move.value.kind !== "idle" ? <ThreadMovePicker model={model} /> : null}
          </div>
          {threadSelection.dialog(id => sidebarRows.find(row => row.thread_id === id)?.title)}
          {deleteThread ? <ThreadDeleteDialog key={deleteThread.threadId} model={model} target={deleteThread} getReturnFocusTarget={id => resolveSidebarLink(sidebarLinkId(deleteThread.rowKey), id)} onClose={() => setDeleteThread(undefined)} /> : null}
          <section class="view" aria-label={title}>
            <AppsHost context={context} />
            {route.view === "apps" ? null : route.view === "conversation" ? <Conversation model={model} panelCollapsed={context.prefs.value.panelCollapsed} rightPanelWidth={context.prefs.value.rightPanelWidth} onPanelWidth={rightPanelWidth => context.setPrefs({ rightPanelWidth })} phonePanel={!!selected && phonePanel === selected} onTogglePhonePanel={togglePanelSheet} onClosePhonePanel={() => setPhonePanel(undefined)} onOpenPhonePanel={() => setPhonePanel(selected)} /> : route.view === "inbox" ? <Inbox model={model} /> : route.view === "analytics" ? <Analytics context={context} /> : route.view === "branches" ? <Branches model={model} /> : route.view === "setup" ? <Setup context={context} /> : <SettingsView context={context} />}
          </section>
          {statusFooter}
          <nav class="tabbar" aria-label={t("nav.views")}>
            {inboxNav}
            {conversationNav}
            <MoreMenu label={t("nav.more")} items={moreItems} />
          </nav>
        </div>
      </div>
    </div>
  );
}
