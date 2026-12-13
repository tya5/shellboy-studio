import { createContext, type ComponentChildren, type ComponentProps, type Ref } from "preact";

import { useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "../Button";
import { ListRow } from "../ListRow";
import { Disclosure } from "../Disclosure";

const SectionGroupContext = createContext<boolean | object>(false);

export function SectionGroup({ children }: { children: ComponentChildren }) {
  return <SectionGroupContext.Provider value={true}>{children}</SectionGroupContext.Provider>;
}

type ListLocation = { id: string; group?: object };
const SectionPage = createContext<{ active?: ListLocation; open(location?: ListLocation): void; retire(location: ListLocation): void } | undefined>(undefined);

export function SectionPages({ children }: { children: ComponentChildren }) {
  const [active, open] = useState<ListLocation>();
  const retire = ({ id, group }: ListLocation) => open(current => current?.id === id && current.group === group ? undefined : current);
  return <SectionPage.Provider value={{ active, open, retire }}>{children}</SectionPage.Provider>;
}

type RowProps = ComponentProps<typeof ListRow>;
export type SectionListRow = { key: string | number; useRow(): RowProps };
export function sectionRow(key: SectionListRow["key"], props: RowProps): SectionListRow {
  return { key, useRow: () => props };
}
function BoundRow({ row }: { row: SectionListRow }) {
  return <ListRow {...row.useRow()} />;
}

type SectionList = { id: string; rows: readonly SectionListRow[]; count?: number; continuation?: ComponentChildren; showAll(n?: number): string; back: string };

/** A titled block of one subject, with where its numbers come from. */
export function Section({ settingId, title, count, headingStatus, sub, source, actions, compactActions, headingRef, hideHeading = false, inspectorHeading, disclosure, status, empty, beforeRows, list, group, children }: { settingId?: string; title: string; count?: number | string; headingStatus?: string; sub?: ComponentChildren; source?: ComponentChildren; actions?: ComponentChildren; compactActions?: boolean; headingRef?: Ref<HTMLHeadingElement>; hideHeading?: boolean; inspectorHeading?: boolean; disclosure?: Pick<ComponentProps<typeof Disclosure>, "open" | "onToggle"> & { key?: string | number }; status?: string; empty?: string; beforeRows?: SectionListRow | null; list?: SectionList; group?: ComponentChildren; children?: ComponentChildren }) {
  const page = useContext(SectionPage);
  const grouped = useContext(SectionGroupContext);
  const Container = grouped ? "div" : "section";
  const parent = typeof grouped === "object" ? grouped : undefined;
  const groupScope = useRef({}).current;
  const full = !!list && page?.active?.id === list.id && page.active.group === parent;
  const nestedFull = page?.active?.group === groupScope;
  const opener = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const id = list?.id;
  useLayoutEffect(() => () => { if (id) page?.retire({ id, group: parent }); }, [id, parent]);
  const overflow = list && (list.rows.length > 5 || !!list.continuation);
  useLayoutEffect(() => {
    if (full) back.current?.focus();
    else if (restore.current) { restore.current = false; opener.current?.focus(); }
  }, [full]);
  const body = <>{status && <p class="sect-status" role="status">{status}</p>}{beforeRows && <BoundRow row={beforeRows} />}{list?.rows.slice(0, !page || full ? undefined : 5).map(row => <BoundRow key={row.key} row={row} />)}{children}{(full || !page) && list?.continuation}{empty && !status && <p class="sect-status">{empty}</p>}
    {list && page && !full && overflow && <Button variant="list-action" label={list.showAll(list.count)} buttonRef={opener} onClick={() => page.open({ id: list.id, group: parent })}>{list.showAll(list.count)}</Button>}</>;
  if (page?.active && !full && !nestedFull) return null;
  return (
    <Container class={grouped ? "sect-group" : "sect"} aria-label={title} role={grouped ? "region" : undefined} data-setting-id={settingId}>
      {full && list && <Button variant="ghost" buttonRef={back} onClick={() => { restore.current = true; page?.open(); }}>{list.back}</Button>}
      {disclosure ? <Disclosure {...disclosure} touchTarget data-section-disclosure="" data-inspector-heading={inspectorHeading || undefined}>
        <summary aria-disabled={full || undefined} tabIndex={full ? -1 : undefined} onClick={full ? event => event.preventDefault() : undefined}>{title}</summary>
        <div class="sect-disclosure-body">{body}</div>
      </Disclosure> : <>
        {!hideHeading && !nestedFull && <div class="sect-head" data-inspector-heading={inspectorHeading || undefined} data-compact-actions={compactActions || undefined}>
          <div class="sect-title">
            <h3 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{count || headingStatus ? <><span>{title}</span>{count ? <span class="sect-count">{count}</span> : null}{headingStatus ? <span class="sect-heading-status" role="status"><span aria-hidden="true">&middot; </span>{headingStatus}</span> : null}</> : title}</h3>
            {sub ? <div class="muted caption">{sub}</div> : null}
          </div>
          {actions}
        </div>}
        {body}
      </>}
      {group ? <SectionGroupContext.Provider value={groupScope}>{group}</SectionGroupContext.Provider> : null}
      {source ? <div class="sect-source">{source}</div> : null}
    </Container>
  );
}

/** Card body with optional rows supplied using SectionRow. */
export function SectionBody({ children }: { children?: ComponentChildren }) {
  return <div class="sect-body">{children}</div>;
}

export function SectionRow({ children }: { children?: ComponentChildren }) {
  return <div class="sect-row">{children}</div>;
}
