import type { ComponentChildren } from "preact";
import { ThreadListRow } from "../ListRow";
import type { MenuEntry } from "../Menu";

export type RowCheckboxProps = { label: string; checked: boolean; disabled?: boolean; disabledDescriptionId?: string; onToggle: () => void };
export function RowCheckbox({ label, checked, disabled, disabledDescriptionId, onToggle }: RowCheckboxProps) {
  const description = disabled ? disabledDescriptionId : undefined;
  return <label class="tcheck"><input type="checkbox" aria-label={label} checked={checked} disabled={disabled && !description}
    aria-disabled={description ? true : undefined} aria-describedby={description}
    onClick={description ? event => event.preventDefault() : undefined} onChange={disabled ? undefined : onToggle} /></label>;
}

export function SelectRow({ title, href, linkId, status, depth, checked, checkLabel, onToggle, note, tags, tagsLabel, age, action, moveAction, menu, drag }: { title: string; href: string; linkId?: string; status: ComponentChildren; depth: number; checked: boolean; checkLabel: string; onToggle: () => void; note?: string; tags?: readonly string[]; tagsLabel?: string; age?: string; action?: ComponentChildren; moveAction?: ComponentChildren; menu?: { label: string; entries: MenuEntry[] }; drag?: { onDragStart: () => void; onDrop: () => void; over: boolean; onOver: (over: boolean) => void } }) {
  const dnd = drag ? { draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer?.setData("text/plain", title); drag.onDragStart(); }, onDragOver: (e: DragEvent) => { e.preventDefault(); drag.onOver(true); }, onDragLeave: () => drag.onOver(false), onDrop: (e: DragEvent) => { e.preventDefault(); drag.onOver(false); drag.onDrop(); } } : {};
  return <ThreadListRow rowProps={{ ...dnd, class: `select-row-root${checked ? " on" : ""}${drag?.over ? " select-row-drop" : ""}${depth > 0 ? ` select-row-depth-${Math.min(depth, 4)}` : ""}` }} selected={checked} menu={menu} afterActions={age ? <span class="mono muted">{age}</span> : null}><RowCheckbox label={checkLabel} checked={checked} onToggle={onToggle} /><span class="srow-status">{status}</span><div class="srow-text"><div class="srow-title"><a id={linkId} href={href}>{title}</a>{moveAction}</div>{note ? <div class="muted caption">{note}</div> : null}{tags && tags.length > 0 ? <ul class="select-row-tags" aria-label={tagsLabel}>{tags.map((tag) => <li key={tag} class="tag-badge">{tag}</li>)}</ul> : null}</div>{action}</ThreadListRow>;
}
