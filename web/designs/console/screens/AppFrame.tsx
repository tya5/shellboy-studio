import { LoadingRows } from "../system/components/LoadingRows";
import { OwnerThreadSelection } from "../layout/owner-thread-selection";
import { useContext } from "preact/hooks";
import { useShellExtent } from "../system/shell-extent";
import { ShellPriority } from "./ShellPriority";
import type { ComponentChildren, ComponentProps, Ref } from "preact";
import type { Lang, Translate } from "../../../ui-core/src/i18n";
import { BrandLogo } from "../system/components/BrandLogo";
import { Button } from "../system/components/Button";
import { Icon } from "../system/components/Icon";
import { ThreadGroup } from "../system/components/ThreadGroup";
import { Tooltip } from "../system/components/Tooltip";
import { ModalOverlaySlot } from "../system/components/OverlayHost";
import type { SidebarOccurrence } from "../../../ui-core/src/sidebar";
import { formatNumber, formatRoute, statusLabel, type ThreadPresentation } from "../../../ui-core/src";
import { ThreadItem } from "../system/components/ThreadItem";
import { NavItem } from "../system/components/NavItem";
import { SidebarTree } from "./SidebarTree";

export function AppFrame({ collapsed, shellRef, style, children }: { collapsed?: boolean; shellRef: Ref<HTMLDivElement>; style: ComponentProps<"div">["style"]; children: ComponentChildren }) {
  return <div class={collapsed ? "shell nav-collapsed" : "shell"} style={style} ref={shellRef}>{children}</div>;
}

export function AppSidebar({ narrow, showDestinations, dialog, t, closeRef, onClose, destinations, selection, children, apps, appsHidden, footer }: {
  narrow: boolean; showDestinations: boolean; dialog: ComponentProps<"dialog">; t: Translate; closeRef: Ref<HTMLButtonElement>; onClose(): void;
  destinations: readonly (Omit<ComponentProps<typeof NavItem>, "onSelect"> & { key: string })[]; selection: ComponentChildren; children: ComponentChildren; apps?: ComponentChildren; appsHidden?: boolean; footer: ComponentChildren;
}) {
  const content = <>
    <div class="side-header">
      <div class="brand">
        <BrandLogo />
        <span class="brand-label">{t("brand")}</span>
        {narrow ? <Tooltip label={t("threads.close")}><Button variant="ghost" icon buttonRef={closeRef} label={t("threads.close")} onClick={onClose}><Icon role="settings.close" /></Button></Tooltip> : null}
      </div>
    </div>
    <ShellPriority sidebar slots={apps} hidden={appsHidden}>
      <AppSidebarContent showDestinations={showDestinations} narrow={narrow} t={t} onClose={onClose} destinations={destinations} selection={selection}>
        {children}
      </AppSidebarContent>
    </ShellPriority>
    {footer}
    {narrow ? <ModalOverlaySlot /> : null}
  </>;
  const attributes = { id: "thread-sidebar", class: "side", "aria-label": t("threads.title") };
  return narrow ? <dialog {...dialog} {...attributes}>{content}</dialog> : <aside {...attributes}>{content}</aside>;
}

function AppSidebarContent({showDestinations, narrow, t, onClose, destinations, selection, children}: Pick<ComponentProps<typeof AppSidebar>, "showDestinations" | "narrow" | "t" | "onClose" | "destinations" | "selection" | "children">) {
  const nav = useShellExtent<HTMLElement>("leading");
  const heading = useShellExtent<HTMLDivElement>("leading");
  return <div class="side-middle">
    {showDestinations ? <nav ref={nav} class="nav" aria-label={t("nav.views")}>{destinations.map(({key, ...item}) => <NavItem key={key} {...item} onSelect={narrow ? onClose : undefined} />)}</nav> : null}
    <div ref={heading} class="sidehead">
      <h2 id="sidebar-thread-list-heading" class="group-label" tabIndex={-1}>{t("threads.title")}</h2>
      {selection}
    </div>
    {children}
  </div>;
}

export function AppSidebarTools({children}: {children: ComponentChildren}) {
  const extent = useShellExtent<HTMLDivElement>("leading");
  return <div class="side-search" ref={extent}>{children}</div>;
}

export function AppSidebarBand({ label, count, countFact, lang, partial, loading, open, onFold, t, rows, continuation }: {
  label: string; count: string; countFact?: { count: number; exact: boolean }; lang?: Lang; partial?: boolean; loading: boolean; open: boolean; onFold(add: boolean): void;
  t: Translate; rows?: ComponentChildren; continuation?: ComponentChildren;
}) {
  const fold = { open, show: t("sidebar.expand"), hide: t("sidebar.collapse"), showLabel: t("sidebar.expandGroup", { name: label }), hideLabel: t("sidebar.collapseGroup", { name: label }), onToggle: () => onFold(open) };
  const partialLabel = partial ? t("threads.activePartial") : undefined;
  return <ThreadGroup label={label} count={countFact} countCaption={n => t("org.bandCount", { n })} locale={lang} countPartial={partial} countLoading={loading}
    fold={partialLabel ? { ...fold, hideLabel: `${fold.hideLabel}, ${partialLabel}`, showLabel: `${fold.showLabel}, ${partialLabel}` } : fold}>
    {open && rows ? <SidebarTree name={count ? `${label}, ${count}` : label}>{rows}</SidebarTree> : null}
    {open ? continuation : null}
  </ThreadGroup>;
}

export function AppSidebarListStatus({ loading, empty, filtered, t }: { loading: boolean; empty: boolean; filtered: boolean; t: Translate }) {
  return <>{loading ? <LoadingRows label={t("common.loading")} rows={2} /> : null}
    {empty ? <div class="side-note">{filtered ? t("threads.noMatch") : t("threads.empty")}</div> : null}</>;
}

export const sidebarLinkId = (key: string) => `thread-link-sidebar-${encodeURIComponent(key)}`;

type OccurrenceRowProps = Pick<ComponentProps<typeof ThreadItem>, "age" | "beforeLink" | "group" | "menu" | "onSelect" | "unread" | "shellLeading">;
export function AppSidebarOccurrence({ node, presentation, firstLoading, selected, t, lang, onFold, ...slots }: OccurrenceRowProps & {
  node: SidebarOccurrence; presentation: ThreadPresentation; firstLoading: boolean; selected?: string; t: Translate;
  lang: Lang; onFold(open: boolean): void;
}) {
  const selection = useContext(OwnerThreadSelection);
  const { occurrence, row, position } = node;
  const id = row.thread_id;
  const { summary: live, status, pending, pendingExact } = presentation;
  const number = (value: number) => formatNumber(value, lang);
  const count = node.totals?.count;
  const running = node.totals?.running;
  const label = [
    count === undefined ? t("sidebar.childrenAvailable") : t("sidebar.children", { n: number(count) }),
    ...(node.awaiting ? [t("sidebar.childrenAwaiting", { n: number(node.awaiting) })] : []),
    ...(running === undefined ? [] : [t("sidebar.childrenRunning", { n: number(running) })]),
  ].join(lang === "ja" ? "、" : ", ");
  return <ThreadItem {...slots} onSelect={event => {
    if (selection && !selection.active && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault(); selection.open(selection.threadContext(id));
    }
    slots.onSelect?.(event);
  }} sidebar treePosition={position} linkId={sidebarLinkId(occurrence)}
    href={formatRoute({ view: "conversation", threadId: id })} title={live.title}
    status={status} statusLabel={status ? statusLabel(t, status) : ""}
    depth={node.depth} current={id === selected && selection?.active !== false} pending={pending} pendingExact={pendingExact}
    lang={lang}
    childrenFold={node.childAvailable ? { locale: lang, count: count === undefined ? undefined : { count, exact: true }, awaiting: node.awaiting ? { count: node.awaiting, exact: true } : undefined, running: running ? { count: running, exact: true } : undefined, open: node.expanded, loading: firstLoading,
      label,
      awaitingLabel: t("sidebar.needsYou"), runningLabel: statusLabel(t, "running"), onToggle: onFold } : undefined} />;
}
