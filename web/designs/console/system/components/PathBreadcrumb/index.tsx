import { Fragment, type RefObject } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { isImeKeydown } from "../../../../../ui-core/src/commands";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { Menu, isMenuOpenKey } from "../Menu";
import "./style.css";

type Segment = { name: string; path: string };
const compactQuery = "(width < 37.5625rem)";
const Divider = () => <span class="path-separator" aria-hidden="true"><Icon role="path.separator" size="small" /></span>;

/** The middle-ancestors trigger; a component so the segment map captures no element (system/patterns/render-lifetime.md). */
function PathOverflow({ id, label, anchor, method, setMethod }: { id: string; label: string; anchor: RefObject<HTMLButtonElement>; method?: "keyboard" | "pointer"; setMethod(method?: "keyboard" | "pointer"): void }) {
  return <li class="path-overflow"><Divider />
    <Button variant="ghost" icon label={label} id={`path-overflow-${id}`} buttonRef={anchor}
      aria-haspopup="menu" aria-expanded={!!method} aria-controls={method ? `path-menu-${id}` : undefined}
      onClick={event => setMethod(method ? undefined : event.detail === 0 ? "keyboard" : "pointer")}
      onKeyDown={event => { if (!method && !isImeKeydown(event) && isMenuOpenKey(event.key)) { event.preventDefault(); setMethod("keyboard"); } }}>
      <Icon role="path.ancestors" size="small" />
    </Button>
  </li>;
}

export function PathBreadcrumb({ label, overflowLabel, ancestors, current, onNavigate, focusAddress }: {
  label: string; overflowLabel: string; ancestors: readonly Segment[]; current: Segment; onNavigate(path: string): void; focusAddress(): void;
}) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const [method, setMethod] = useState<"keyboard" | "pointer">();
  const hidden = ancestors.slice(1, -1);
  useEffect(() => {
    if (!method || typeof matchMedia === "undefined") return;
    const media = matchMedia(compactQuery);
    const closeOnWide = () => {
      if (media.matches) return;
      setMethod(undefined);
      focusAddress();
    };
    media.addEventListener("change", closeOnWide);
    return () => media.removeEventListener("change", closeOnWide);
  }, [method, focusAddress]);
  return <nav class="path-breadcrumb" aria-label={label}><ol>
    {ancestors.map((segment, index) => <Fragment key={segment.path}>{index === 1 && hidden.length > 0 && <PathOverflow id={id} label={overflowLabel} anchor={anchor} method={method} setMethod={setMethod} />}<li key={segment.path} data-path-middle={index > 0 && index < ancestors.length - 1 || undefined}>
      {index > 0 && <Divider />}
      <Button variant="plain" title={segment.path} onClick={() => { focusAddress(); onNavigate(segment.path); }}>{segment.name}</Button>
    </li></Fragment>)}
    <li>{ancestors.length > 0 && <Divider />}<span aria-current="location" title={current.path}>{current.name}</span></li>
  </ol>
    <Menu open={!!method && hidden.length > 0} anchor={anchor.current} openMethod={method} onClose={() => setMethod(undefined)}
      id={`path-menu-${id}`} labelledBy={`path-overflow-${id}`} entries={hidden.map(segment => ({ key: segment.path, label: segment.name,
        icon: "thread.directory", focusAfterSelect: focusAddress, onSelect: () => onNavigate(segment.path) }))} />
  </nav>;
}
