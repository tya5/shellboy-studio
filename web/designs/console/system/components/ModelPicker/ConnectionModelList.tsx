import { isImeKeydown, type Translate } from "../../../../../ui-core/src";
import type { ConnectionCatalogue } from "../../../../../ui-core/src/model-picker";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { LoadingRows } from "../LoadingRows";
import { PickerChoice } from "./PickerChoice";
import { MonitorPopover } from "../MonitorPopover";
import { Field } from "../Field";
import { Notice } from "../Notice";

export type ConnectionModel = { connection: string; model: string };
export const isReading = ({ state }: ConnectionCatalogue) => state === "waiting" || state === "checking";
export const catalogueNotices = (connections: readonly ConnectionCatalogue[], t: Translate) => connections.flatMap(entry => entry.state === "failed"
  ? [<Notice key={entry.connection} tone="bad">{`${entry.connection}: ${typeof entry.error === "string" ? entry.error : t(entry.error.reason)}`}</Notice>] : []);
export const modelLabel = ({ connection, model }: ConnectionModel) => model ? `${connection} / ${model}` : connection;

/** A filtered list of complete choices, independent of the operation that uses them. */
export function ConnectionModelList({ choices, information, selected, searchLabel, emptyLabel, loadingLabel, canCommit = true, disabledReason, onSelect, query: suppliedQuery, onQuery, onCommitId, notices }: {
  choices: readonly ConnectionModel[];
  information?: string | undefined;
  selected: ConnectionModel;
  searchLabel: string;
  emptyLabel: string;
  loadingLabel?: string | undefined;
  canCommit?: boolean;
  disabledReason?: string | undefined;
  onSelect: (choice: ConnectionModel) => void;
  query?: string;
  onQuery?: (query: string) => void;
  onCommitId?: (id: string, connection?: string) => void;
  /** Notices below the list; they take their height from it, so the panel keeps its own. */
  notices?: ComponentChildren;
}) {
  const [localQuery, setQuery] = useState("");
  const query = suppliedQuery ?? localQuery;
  const info = information?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()) ? information : undefined;
  const shown = choices.filter((choice) => modelLabel(choice).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <>
    <Field ariaLabel={searchLabel} placeholder={searchLabel} value={query} onInput={(event) => (onQuery ?? setQuery)(event.currentTarget.value)} onKeyDown={(event) => {
      if (event.key !== "Enter" || isImeKeydown(event) || event.repeat || !canCommit || !onCommitId) return;
      const id = event.currentTarget.value.trim();
      if (!id) return;
      event.preventDefault();
      const connections = [...new Set(shown.map(choice => choice.connection))];
      onCommitId(id, connections.length === 1 ? connections[0] : undefined);
    }} />
    <div class="model-picker-results">
      <div class="model-picker-list" role="group" aria-label={searchLabel}>
        {info && <span class="caption muted">{info}</span>}
        {shown.length ? shown.map(choice => <PickerChoice key={JSON.stringify(choice)} ghost label={modelLabel(choice)} blocked={!canCommit} reason={disabledReason}
          pressed={choice.connection === selected.connection && choice.model === selected.model} onClick={() => onSelect(choice)} />)
          : !info && (loadingLabel && !choices.length ? <LoadingRows label={loadingLabel} rows={1} /> : <span role="status">{emptyLabel}</span>)}
      </div>
      {notices}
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
