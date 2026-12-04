import { isImeKeydown } from "../../../../../ui-core/src";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Button } from "../Button";
import { MonitorPopover } from "../MonitorPopover";
import { Field } from "../Field";

export type ConnectionModel = { connection: string; model: string };
export const modelLabel = ({ connection, model }: ConnectionModel) => `${connection} / ${model}`;

/** A filtered list of complete choices, independent of the operation that uses them. */
export function ConnectionModelList({ choices, selected, searchLabel, emptyLabel, disabled, disabledReason, onSelect, query: suppliedQuery, onQuery, onCommitId }: {
  choices: readonly ConnectionModel[];
  selected: ConnectionModel;
  searchLabel: string;
  emptyLabel: string;
  disabled?: boolean;
  disabledReason?: string;
  onSelect: (choice: ConnectionModel) => void;
  query?: string;
  onQuery?: (query: string) => void;
  onCommitId?: (id: string, connection?: string) => void;
}) {
  const [localQuery, setQuery] = useState("");
  const query = suppliedQuery ?? localQuery;
  const shown = choices.filter((choice) => modelLabel(choice).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <>
    <Field disabled={disabled} ariaLabel={searchLabel} placeholder={searchLabel} value={query} onInput={(event) => (onQuery ?? setQuery)(event.currentTarget.value)} onKeyDown={(event) => {
      if (event.key !== "Enter" || isImeKeydown(event) || event.repeat || disabled || !onCommitId) return;
      const id = event.currentTarget.value.trim();
      if (!id) return;
      event.preventDefault();
      const connections = [...new Set(shown.map(choice => choice.connection))];
      onCommitId(id, connections.length === 1 ? connections[0] : undefined);
    }} />
    <div class="model-picker-list" role="group" aria-label={searchLabel}>
      {shown.length ? shown.map((choice) => <Button key={JSON.stringify(choice)} variant="ghost" disabled={disabled} disabledReason={disabledReason} aria-pressed={choice.connection === selected.connection && choice.model === selected.model} onClick={() => onSelect(choice)}>{modelLabel(choice)}</Button>) : <span role="status">{emptyLabel}</span>}
    </div>
  </>;
}

/** Catalog data is scoped to the open picker, never to saved settings. */
export function useConnectionModels(connections: readonly string[], load: (connection: string) => Promise<{ choices: string[]; error?: string }>) {
  const [catalog, setCatalog] = useState<{ choices: ConnectionModel[]; errors: string[]; loading: boolean }>({ choices: [], errors: [], loading: true });
  useEffect(() => {
    let active = true;
    void Promise.all(connections.map(async (connection) => {
      const { choices, error } = await load(connection);
      return { choices: [...new Set(choices)].sort().map((model) => ({ connection, model })), error };
    })).then((results) => {
      if (active) setCatalog({ choices: results.flatMap((item) => item.choices), errors: results.flatMap((item) => item.error ? [item.error] : []), loading: false });
    });
    return () => { active = false; };
  }, [connections, load]);
  return catalog;
}

export function ModelChooser({ label, trigger, open, disabled, disabledReason, onToggle, onClose, children }: {
  label: string; trigger: string; open: boolean; disabled?: boolean; disabledReason?: string; onToggle: () => void; onClose: () => void; children: ComponentChildren;
}) {
  return <MonitorPopover label={trigger} className="model-picker-anchor" ghost disabled={disabled} disabledReason={disabledReason}
    controlled={{ open, toggle: onToggle, close: onClose, panelClass: "model-picker", panelLabel: label, focusSearch: true }}>
    {children}
  </MonitorPopover>;
}
