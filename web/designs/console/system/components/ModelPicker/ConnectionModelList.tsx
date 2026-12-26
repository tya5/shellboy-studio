import { refusalWords } from "../../../../../ui-core/src/refusal-words";
import { isImeKeydown, type Translate } from "../../../../../ui-core/src";
import { projectModelList, type ModelListSource, type ModelOption } from "../../../../../ui-core/src/model-list";
import type { ComponentChildren, JSX } from "preact";
import { useContext, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ownedScrollport } from "../../owned-scrollport";
import { SectionLanguage } from "../../section/language";
import { Field } from "../Field";
import { Icon } from "../Icon";
import { IconButton } from "../Button";
import { ListDivider } from "../ListDivider";
import { LoadingCount } from "../LoadingRows";
import { MenuRow } from "../Menu";
import { MonitorPopover } from "../MonitorPopover";
import { Notice } from "../Notice";
import { countFact } from "../StableValue";
import { type ControlState } from "../../connection-status";

export type ConnectionModel = { connection: string; model: string };
export const modelLabel = ({ connection, model }: ConnectionModel) => model ? `${connection} / ${model}` : connection;

/** A press anywhere in the list but on a failure keeps the focus in the search field, where the keys work. */
const keepSearchFocus = (event: MouseEvent) => { if (!(event.target as Element).closest("[role=alert]")) event.preventDefault(); };
/** The rows that can hold the place, with their keys: options by DOM id, a connection's heading by its group. */
const holdable = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[role=option], [role=group][aria-label] > :first-child:not([role=option])")]
  .map(node => ({ node, key: node.getAttribute("role") === "option" ? node.id : `heading:${node.parentElement!.getAttribute("aria-label")}` }));

/** The searchable list of both pickers. ui-core projects it; this draws it and owns the keys and the position. */
export function ConnectionModelList({ t, list: input, canCommit = true, disabledReason, onSelect, onCommitId, pickerNotice, close }: {
  t: Translate;
  /** The list's close icon, at the inline end of the search row (Studio 660); a list inside a popover without one closes by its trigger. */
  close?: { label: string; activate: () => void } | undefined;
  list: ModelListSource;
  canCommit?: boolean;
  disabledReason?: string | undefined;
  onSelect: (choice: ConnectionModel) => void;
  onCommitId?: (id: string, connection?: string) => void;
  /** The one Notice about the picker as a whole. It takes its height from the list, so the panel keeps its own. */
  pickerNotice?: ComponentChildren;
}) {
  const [query, setQuery] = useState("");
  /** The key of the row the arrow keys reached. It survives a new list, and typing clears it. */
  const [active, setActive] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  /** The row that holds the person's place and its offset in the scrollport, as last drawn or scrolled. */
  const held = useRef<{ key: string; offset: number }>();
  const shown = useRef({ active, hasNotice: !!pickerNotice });
  const listId = useId();
  const locale = useContext(SectionLanguage)?.value;
  const view = projectModelList({ ...input, query });
  const activeIndex = view.options.findIndex(option => option.key === active);
  const idOf = (key: string) => `${listId}-${encodeURIComponent(key)}`;
  const activeId = active === undefined ? undefined : idOf(active);
  const firstReading = view.groups.find(group => group.reading);
  // The reached row holds the place while it is visible; otherwise the first visible row of a scrolled list does.
  const capture = () => {
    const box = root.current;
    if (!box) return;
    const { top, bottom } = box.getBoundingClientRect();
    const visible = ({ node }: { node: HTMLElement }) => { const rect = node.getBoundingClientRect(); return rect.bottom > top && rect.top < bottom; };
    const nodes = holdable(box), reached = nodes.find(row => row.key === activeId);
    const row = reached && visible(reached) ? reached : box.scrollTop > 0 ? nodes.find(visible) : undefined;
    held.current = row && { key: row.key, offset: row.node.getBoundingClientRect().top - top };
  };
  // One owner of the position (native anchoring is off): when the groups change, the held row keeps its offset.
  useLayoutEffect(() => {
    const box = root.current, scrollport = ownedScrollport("models", box);
    if (!box || !scrollport) return;
    const hold = held.current;
    if (hold) {
      const node = holdable(box).find(row => row.key === hold.key)?.node;
      const moved = node ? node.getBoundingClientRect().top - box.getBoundingClientRect().top - hold.offset : 0;
      if (Math.abs(moved) >= 0.5) scrollport.setTop(box.scrollTop + moved);
    }
    // The person moved by the arrow keys, or the Notice that answers their Enter took height from the list.
    if (activeIndex >= 0 && (shown.current.active !== active || shown.current.hasNotice !== !!pickerNotice))
      scrollport.reveal(holdable(box).find(row => row.key === activeId)?.node);
    shown.current = { active, hasNotice: !!pickerNotice };
    capture();
  });
  const commit = (intent = view.commit) => { if (intent && canCommit && onCommitId) onCommitId(intent.id, intent.connection); };
  const choose = ({ typed, connection, model }: ModelOption) => typed ? commit() : onSelect({ connection, model });
  const onKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
    if (isImeKeydown(event)) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const from = activeIndex >= 0 ? activeIndex : step > 0 ? -1 : view.options.length;
      setActive(view.options[Math.min(Math.max(from + step, 0), view.options.length - 1)]?.key);
    } else if (event.key === "Enter" && !event.repeat) {
      event.preventDefault();
      // The field can hold text the list has not drawn yet (input and Enter in one task); Enter commits what it holds.
      const text = event.currentTarget.value;
      if (active === undefined) return commit(text === query ? view.commit : projectModelList({ ...input, query: text }).commit);
      // The reached row can leave the list. Enter then does nothing; it never commits the search text instead.
      if (activeIndex < 0) setActive(undefined);
      else if (canCommit) choose(view.options[activeIndex]!);
    }
  };
  const { informational } = view;
  return <>
    <div class="model-picker-search"><Field ariaLabel={t("model.search")} placeholder={t("model.search")} leading={<Icon role="thread.search" size="small" />} value={query} onKeyDown={onKeyDown}
      onInput={event => { setQuery(event.currentTarget.value); setActive(undefined); held.current = undefined; }}
      role="combobox" autoComplete="off" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="true" aria-controls={listId}
      aria-activedescendant={activeIndex >= 0 ? activeId : undefined} />{close ? <IconButton glyph="settings.close" label={close.label} onClick={close.activate} /> : null}</div>
    <div class="model-picker-results">
      <div class="model-picker-list" data-model-list-scroll ref={root} id={listId} role="listbox" tabIndex={-1} aria-label={t("model.models")} onMouseDown={keepSearchFocus} onScroll={capture}>
        {informational && <section><ListDivider label={informational.connection} /><span class="model-picker-text">{informational.model || informational.connection}</span></section>}
        {view.groups.map(group => <section key={group.connection} role="group" aria-label={group.connection} aria-busy={group.reading || undefined}>
          {group.heading && <ListDivider label={group.connection} count={countFact(group.count)} counting={group.reading} locale={locale} />}
          {group.failure !== undefined && <Notice tone="bad"><span class="model-picker-failure-name">{group.connection}: </span>{typeof group.failure === "string" ? group.failure : "error" in group.failure ? refusalWords(t, group.failure.operation, group.failure.error) : t(group.failure.reason)}</Notice>}
          {group.reading && <div class="model-picker-waiting" {...(group === firstReading ? { role: "status", "aria-label": t("common.loading") } : {})}><LoadingCount rowPlaceholder onRaised /></div>}
          {group.options.map(option => <MenuRow key={option.key} label={option.model || option.connection} detail={option.name} name={modelLabel(option)} blocked={!canCommit} reason={disabledReason}
            option={{ id: idOf(option.key), active: option.key === active, checked: option.selected }} onClick={() => choose(option)} />)}
        </section>)}
        {view.empty && <span class="model-picker-text" role="status">{t("model.empty")}</span>}
      </div>
      {pickerNotice}
    </div>
  </>;
}

export function ModelChooser({ label, trigger, open, state, reason, onToggle, onClose, children }: {
  label: string; trigger: string; open: boolean; state?: ControlState | undefined; reason?: string | undefined; onToggle: () => void; onClose: () => void; children: ComponentChildren;
}) {
  return <MonitorPopover label={trigger} className="model-picker-anchor" triggerVariant="picker-value" blockedTriggerName={reason ? `${trigger}: ${reason}` : undefined} state={state}
    open={open} onToggle={onToggle} onClose={onClose} panelClass="model-picker" panelLabel={label}>
    {children}
  </MonitorPopover>;
}
