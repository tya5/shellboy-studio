import { useSignal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import type { AppModel, Translate } from "../../../../../ui-core/src";
import { modelChoices } from "../../../../../ui-core/src/model-picker";
import { Button } from "../Button";
import { Notice } from "../Notice";
import { catalogueNotices, ConnectionModelList, isReading, ModelChooser, modelLabel, type ConnectionModel } from "./ConnectionModelList";

export function ConnectionModelBinding({ readConnections, browse, t, label, saving, readChoice, onSave }: {
  readConnections(): readonly string[]; browse: AppModel["browseModels"]; t: Translate; label: string; saving: boolean;
  readChoice(): ConnectionModel; onSave(choice: ConnectionModel): void;
}) {
  const open = useSignal(false);
  const choice = readChoice();
  const hasConnections = readConnections().length > 0;
  const close = () => { open.value = false; };
  const blocked = saving || !hasConnections;
  const reason = blocked ? t(saving ? "activity.actionPending" : "model.empty") : undefined;
  return <><ModelChooser label={label} trigger={choice.connection && choice.model ? modelLabel(choice) : t("model.change")}
    open={open.value} disabled={blocked} disabledReason={reason}
    onToggle={() => { open.value = !open.value; }} onClose={close}>
    {open.value && <ModelCatalog readConnections={readConnections} browse={browse} readChoice={readChoice}
      t={t} onSelect={next => { close(); onSave(next); }} />}
    <Button variant="ghost" onClick={close}>{t("model.close")}</Button>
  </ModelChooser>{reason && <Notice tone={saving ? "wait" : "advisory"}>{reason}</Notice>}</>;
}

function ModelCatalog({ readConnections, browse, readChoice, t, onSelect }: {
  readConnections(): readonly string[]; browse: AppModel["browseModels"]; readChoice(): ConnectionModel; t: Translate;
  onSelect: (choice: ConnectionModel) => void;
}) {
  const catalogue = useMemo(() => browse(readConnections), [browse]);
  useEffect(() => catalogue.observe(), [catalogue]);
  const connections = catalogue.view.value;
  // Settings saves a model with the connection, so an agent without one is not a choice here.
  const pairs = (entries: typeof connections) => modelChoices(entries).filter(choice => choice.model);
  const choices = pairs(connections);
  const current = readChoice();
  const listed = (rows: readonly ConnectionModel[], choice: ConnectionModel) => rows.some(row => row.connection === choice.connection && row.model === choice.model);
  return <>
    <ConnectionModelList choices={current.connection && current.model && !listed(choices, current) ? [current, ...choices] : choices} selected={current}
      searchLabel={t("model.search")} loadingLabel={connections.some(isReading) ? t("common.loading") : undefined} emptyLabel={t("model.empty")}
      onSelect={choice => { if (listed([readChoice(), ...pairs(catalogue.view.peek())], choice)) onSelect(choice); }}
      notices={catalogueNotices(connections, t)} />
  </>;
}
