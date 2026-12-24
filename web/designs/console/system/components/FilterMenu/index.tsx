import { CountBadge, type CountFact } from "../StableValue";
import { fullCount } from "../StableValue/spelling";
import "./style.css";
import { effect } from "@preact/signals-core";
import type { OwnerSource, ScreenData } from "../../../../../ui-core/src/owner-connection";
import { ThreadHeadings } from "../../../../../ui-core/src/headings";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { isMenuOpenKey, Menu, type MenuEntry } from "../Menu";
import { ownerScope } from "../../../../../ui-core/src/owner-connection";

export function FilterMenu({ label, count, data, canTag, canCwd, entries }: {
  label: string; count: CountFact; data: OwnerSource & Pick<ScreenData, "availability" | "operations" | "listHint">; canTag: boolean; canCwd: boolean;
  entries: (catalogs: { tags: readonly string[]; directories: readonly string[]; moreTags?: () => void; moreDirectories?: () => void }) => MenuEntry[];
}) {
  const [open, setOpen] = useState(false);
  const owner = ownerScope(data);
  const readable = data.availability.value === "connected";
  const catalogs = useMemo(() => {
    const names = () => new ThreadHeadings(data.operations, () => ({ mode: "exclude", query: "" }), () => {});
    return { tag: names(), cwd: names() };
  }, [data, owner]);
  useEffect(() => {
    if (!open || !readable) return;
    return effect(() => {
      data.listHint.value;
      if (canTag) void catalogs.tag.reload("tag");
      if (canCwd) void catalogs.cwd.reload("cwd");
      return () => { catalogs.tag.leave(); catalogs.cwd.leave(); };
    });
  }, [open, data, catalogs, owner, readable, canTag, canCwd]);
  const tags = catalogs.tag.headings.value;
  const directories = catalogs.cwd.headings.value;
  const items = open ? entries({ tags: tags.names, directories: directories.names,
    moreTags: canTag && catalogs.tag.canLoadMoreNames() ? () => { if (!tags.loading) catalogs.tag.loadMoreNames(); } : undefined,
    moreDirectories: canCwd && catalogs.cwd.canLoadMoreNames() ? () => { if (!directories.loading) catalogs.cwd.loadMoreNames(); } : undefined,
  }) : [];
  const [method, setMethod] = useState<"keyboard" | "pointer">("pointer");
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const full = fullCount(count);
  return <><Button variant="ghost" icon class="filter-menu-trigger" label={full ? `${label} (${full})` : label} title={label} buttonRef={trigger} id={`${id}-trigger`} aria-expanded={open} aria-haspopup="menu" aria-controls={`${id}-filters`} onKeyDown={event => {
    if (!isMenuOpenKey(event.key)) return;
    event.preventDefault();
    if (!open) { setMethod("keyboard"); setOpen(true); }
  }} onClick={e => { setMethod(e.detail === 0 ? "keyboard" : "pointer"); setOpen(!open); }}>
    <Icon role="sidebar.filter" size="small" /><CountBadge count={count} className="filter-menu-count" />
  </Button><Menu open={open} anchor={trigger.current} returnFocusTo={trigger.current} openMethod={method} id={`${id}-filters`} labelledBy={`${id}-trigger`} entries={items} onClose={() => setOpen(false)} /></>;
}
