import { isImeKeydown, type Translate } from "../../../../../ui-core/src";
import { catalogueCount, type ConnectionCatalogue } from "../../../../../ui-core/src/model-picker";
import type { ComponentChildren, JSX } from "preact";
import { useContext, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ownedScrollport } from "../../owned-scrollport";
import { SectionLanguage } from "../../section/language";
import { Field } from "../Field";
import { Icon } from "../Icon";
import { ListDivider } from "../ListDivider";
import { LoadingCount } from "../LoadingRows";
import { MenuRow } from "../Menu";
import { MonitorPopover } from "../MonitorPopover";
import { Notice } from "../Notice";
import { countFact } from "../StableValue";
import { isBareAgent, isReading, modelGroups, type ConnectionModel } from "./model-groups";

export type { ConnectionModel } from "./model-groups";
export const modelLabel = ({ connection, model }: ConnectionModel) => model ? `${connection} / ${model}` : connection;

const rowKey = ({ connection, model }: ConnectionModel) => JSON.stringify([connection, model]);
/** A pressed row does not take the focus from the search field, where the arrow keys work. */
const keepSearchFocus = (event: MouseEvent) => { if ((event.target as Element).closest("[role=option]")) event.preventDefault(); };

/** The searchable list of both pickers: one group per connection, independent of the operation that uses a choice. */
export function ConnectionModelList({ t, connections, unknown, typedConnection, selected, canCommit = true, disabledReason, onSelect, onCommitId, pickerNotice }: {
  t: Translate;
  connections: readonly ConnectionCatalogue[];
  /** The saved pair while its connection's kind is unknown: shown, but not a choice. */
  unknown?: ConnectionModel | undefined;
  /** The connection a typed ID goes to when nothing matches; absent where typed IDs are not allowed. */
  typedConnection?: string | undefined;
  selected: ConnectionModel;
  canCommit?: boolean;
  disabledReason?: string | undefined;
  onSelect: (choice: ConnectionModel) => void;
  onCommitId?: (id: string, connection?: string) => void;
  /** The one Notice about the picker as a whole. It takes its height from the list, so the panel keeps its own. */
  pickerNotice?: ComponentChildren;
}) {
  const [query, setQuery] = useState("");
  /** The row the arrow keys reached. It survives a new list, and typing clears it. */
  const [active, setActive] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const locale = useContext(SectionLanguage)?.value;
  const groups = modelGroups(connections, query, typedConnection);
  const choices = groups.flatMap(group => group.choices);
  const activeIndex = choices.findIndex(choice => rowKey(choice) === active);
  const rowId = (index: number) => `${listId}-${index}`;
  // The person moves by the arrow keys; the Notice that answers their Enter takes height from the list.
  useLayoutEffect(() => {
    if (activeIndex >= 0) ownedScrollport("models", list.current)?.reveal(list.current?.querySelectorAll("[role=option]")[activeIndex]);
  }, [active, !pickerNotice]);
  const firstReading = groups.find(({ entry }) => isReading(entry));
  const empty = !choices.length && !firstReading && !unknown && (query.trim() || !groups.length);
  /** The sole matching connection takes the ID. Otherwise it names none, so it follows the current connection. */
  const commit = (text: string) => {
    const id = text.trim();
    if (!id || !canCommit || !onCommitId) return;
    const targets = modelGroups(connections, id).filter(group => group.choices.length);
    onCommitId(id, targets.length === 1 ? targets[0]!.entry.connection : undefined);
  };
  const typedGroup = groups.find(group => group.typed);
  const choose = (choice: ConnectionModel) => typedGroup ? commit(choice.model) : onSelect(choice);
  const onKeyDown = (event: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
    if (isImeKeydown(event)) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const from = activeIndex >= 0 ? activeIndex : step > 0 ? -1 : choices.length;
      const next = choices[Math.min(Math.max(from + step, 0), choices.length - 1)];
      setActive(next && rowKey(next));
    } else if (event.key === "Enter" && !event.repeat) {
      event.preventDefault();
      if (active === undefined) return commit(event.currentTarget.value);
      // The reached row can leave the list. Enter then does nothing; it never commits the search text instead.
      if (activeIndex < 0) setActive(undefined);
      else if (canCommit) choose(choices[activeIndex]!);
    }
  };
  return <>
    <Field ariaLabel={t("model.search")} placeholder={t("model.search")} leading={<Icon role="thread.search" size="small" />} value={query} onInput={event => { setQuery(event.currentTarget.value); setActive(undefined); }} onKeyDown={onKeyDown}
      role="combobox" autoComplete="off" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="true" aria-controls={listId} aria-activedescendant={activeIndex >= 0 ? rowId(activeIndex) : undefined} />
    <div class="model-picker-results">
      <div class="model-picker-list" data-model-list-scroll ref={list} id={listId} role="listbox" tabIndex={-1} aria-label={t("model.models")} onMouseDown={keepSearchFocus} aria-busy={!!firstReading || undefined}>
        {unknown && <section><ListDivider label={unknown.connection} /><span class="model-picker-text">{unknown.model || unknown.connection}</span></section>}
        {groups.map(group => {
          const { entry, typed } = group;
          return <section key={entry.connection} role="group" aria-label={entry.connection}>
            {!isBareAgent(entry) && <ListDivider label={entry.connection} count={countFact(catalogueCount(entry))} counting={isReading(entry)} locale={locale} />}
            {entry.state === "failed" && <Notice tone="bad">{typeof entry.error === "string" ? entry.error : t(entry.error.reason)}</Notice>}
            {isReading(entry) && <div class="model-picker-waiting" {...(group === firstReading ? { role: "status", "aria-label": t("common.loading") } : {})}><LoadingCount rowPlaceholder onRaised /></div>}
            {group.choices.map(choice => { const index = choices.indexOf(choice); return <MenuRow key={typed ? "typed" : choice.model} label={choice.model || choice.connection} name={modelLabel(choice)} blocked={!canCommit} reason={disabledReason}
              option={{ id: rowId(index), active: index === activeIndex, checked: choice.connection === selected.connection && choice.model === selected.model }} onClick={() => choose(choice)} />; })}
          </section>;
        })}
        {empty && <span class="model-picker-text" role="status">{t("model.empty")}</span>}
      </div>
      {pickerNotice}
    </div>
  </>;
}

export function ModelChooser({ label, trigger, open, disabled, disabledReason, onToggle, onClose, children }: {
  label: string; trigger: string; open: boolean; disabled?: boolean; disabledReason?: string | undefined; onToggle: () => void; onClose: () => void; children: ComponentChildren;
}) {
  return <MonitorPopover label={trigger} className="model-picker-anchor" triggerVariant="picker-value" {...(disabled && disabledReason ? { blockedTriggerName: `${trigger}: ${disabledReason}` } : { disabled })}
    open={open} onToggle={onToggle} onClose={onClose} panelClass="model-picker" panelLabel={label}>
    {children}
  </MonitorPopover>;
}
