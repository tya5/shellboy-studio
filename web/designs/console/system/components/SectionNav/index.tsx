import { createContext } from "preact";
import { isImeKeydown, type DesignContext, type SectionView } from "../../../../../ui-core/src";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { Icon, type IconRole } from "../Icon";
import { IconButton } from "../Button";
import { ShellToggle } from "../ShellToggle";
import { WorkSheet } from "../WorkSheet";
import { visibleFocusTarget } from "../../focus";
import { Field } from "../Field";

export interface SectionNavItem {
  key: string;
  href: string;
  role: IconRole;
  label: string;
  current: boolean;
  description?: string;
  status?: string;
  close?: { label: string; run: () => void };
  group?: string;
  searchTerms?: readonly string[];
  searchRows?: readonly { id: string; label: string; terms: readonly string[] }[];
}

type SectionLayout = Pick<DesignContext, "prefs" | "setPrefs"> & { narrow: boolean; t: DesignContext["model"]["t"]["value"] };
export const SectionLayoutContext = createContext<SectionLayout | null>(null);

export function SectionNav({ view, title, items, grouped = false, searchLabel, onResult, errorLabel }: { view: SectionView; title: string; items: SectionNavItem[]; grouped?: boolean; searchLabel?: string; onResult?: (label: string | undefined) => void; errorLabel?: string | undefined }) {
  const layout = useContext(SectionLayoutContext);
  if (!layout) throw new Error("SectionNav requires SectionLayoutContext");
  const { narrow, prefs, setPrefs, t } = layout;
  const [sheet, setSheet] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!narrow) setSheet(false); }, [narrow]);
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLocaleLowerCase();
  const matches = items.flatMap<{ item: SectionNavItem; id?: string; label?: string }>((item) => {
    const rows = item.searchRows?.filter((row) => row.terms.some((term) => term.toLocaleLowerCase().includes(normalized))) ?? [];
    if (rows.length) return rows.map(({ id, label }) => ({ item, id, label }));
    return [item.label, item.description, item.group, ...(item.searchTerms ?? [])].some((term) => term?.toLocaleLowerCase().includes(normalized)) ? [{ item }] : [];
  });
  const openResult = (id?: string) => { onResult?.(id); setQuery(""); setSheet(false); };
  const ordinaryActivation = (event: MouseEvent | KeyboardEvent) => !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && (!("button" in event) || event.button === 0);
  const groupOrder = [...new Set(items.map((item) => item.group).filter((group): group is string => Boolean(group)))];
  const row = (item: SectionNavItem) => {
    const link = <a key={item.key} class="secnav-item" href={item.href} aria-current={item.current ? "page" : undefined} onClick={event => {
      if (ordinaryActivation(event)) setSheet(false);
    }}>{item.close ? <span class="secnav-status">{item.status ? <span class="st bad" role="img" aria-label={item.status}><span class="mark"><span class="dot" /></span></span> : null}</span> : <Icon role={item.role} />}<span data-icon-label="">{item.label}</span></a>;
    return item.close ? <div class="secnav-row" key={item.key}>{link}<IconButton class="secnav-close" glyph="tab.close" label={item.close.label} onClick={() => {
      item.close!.run();
      if (narrow) setSheet(false);
      else opener.current?.focus();
    }} /></div> : link;
  };
  const nav = (
    <nav class="secnav" aria-label={title}>
      <p class="secnav-label">{title}</p>
      {searchLabel ? <div class="secnav-search"><Field leading={<Icon role="thread.search" size="small" />} ariaLabel={searchLabel} placeholder={searchLabel} value={query} onInput={(event) => setQuery(event.currentTarget.value)} onKeyDown={(event) => {
        const first = matches[0];
        if (ordinaryActivation(event) && !isImeKeydown(event) && event.key === "Enter" && normalized && first) { event.preventDefault(); openResult(first.id); window.location.hash = first.item.href.slice(1); }
      }} /></div> : null}
      {normalized ? <div class="secnav-results secnav-list">{matches.map(({ item, id, label }, index) => <a key={`${item.key}/${id ?? ""}`} class="secnav-item" href={item.href} aria-current={index === 0 ? "true" : undefined} onClick={event => { if (ordinaryActivation(event)) openResult(id); }}><Icon role={item.role} /><span data-icon-label="">{label ? `${item.label} / ${label}` : item.label}</span></a>)}</div> : grouped ? groupOrder.map((group) => <section class="secnav-group" key={group} aria-label={group}><h3 class="group-label">{group}</h3><div class="secnav-list">{items.filter((item) => item.group === group).map(row)}</div></section>) : <div class="secnav-list">{items.map(row)}</div>}
    </nav>
  );
  const expanded = narrow ? sheet : prefs.value.sectionNavCollapsed?.[view] !== true;
  const toggleLabel = t(expanded ? "sections.collapse" : "sections.expand");
  return <div class="secnav-disclosure" data-section-layout={narrow ? "phone" : expanded ? "expanded" : "collapsed"}>
    <ShellToggle panel={false} expanded={expanded} label={!expanded && errorLabel ? `${toggleLabel}: ${errorLabel}` : toggleLabel}
      errorLabel={!expanded ? errorLabel : undefined} buttonRef={opener} dialog={narrow} onClick={() => narrow ? setSheet(!sheet) : setPrefs({ sectionNavCollapsed: { ...prefs.peek().sectionNavCollapsed, [view]: expanded } })} />
    {narrow ? <WorkSheet open={sheet} title={title} close={{ label: t("common.close") }} onClose={() => setSheet(false)}
      getReturnFocusTarget={() => visibleFocusTarget(opener.current)}><div class="secnav-sheet">{nav}</div></WorkSheet> : expanded ? nav : null}
  </div>;
}
