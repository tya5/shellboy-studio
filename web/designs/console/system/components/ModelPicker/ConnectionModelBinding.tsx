import { useSignal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import type { AppModel, Translate } from "../../../../../ui-core/src";
import type { ConnectionCatalogue } from "../../../../../ui-core/src/model-picker";
import { Notice } from "../Notice";
import { ConnectionModelList, ModelChooser, modelLabel, type ConnectionModel } from "./ConnectionModelList";
import { projectModelList } from "../../../../../ui-core/src/model-list";
import type { Control } from "../../connection-status";

export function ConnectionModelBinding({ readConnections, browse, t, label, control, readChoice, onSave }: {
  readConnections(): readonly string[]; browse: AppModel["browseModels"]; t: Translate; label: string; control: Control;
  readChoice(): ConnectionModel; onSave(choice: ConnectionModel): void;
}) {
  const open = useSignal(false);
  const choice = readChoice();
  const hasConnections = readConnections().length > 0;
  const close = () => { open.value = false; };
  // Whatever holds or runs it, no line comes and goes under the trigger (Studio issue 629). No connection to choose from
  // is the standing reason it names, also while saving.
  const reason = hasConnections ? control.reason : t("model.empty");
  return <><ModelChooser label={label} trigger={choice.connection && choice.model ? modelLabel(choice) : t("model.change")}
    open={open.value} state={control.state} reason={reason}
    onToggle={() => { open.value = !open.value; }} onClose={close}>
    {open.value && <ModelCatalog readConnections={readConnections} browse={browse} readChoice={readChoice}
      t={t} close={close} onSelect={next => { close(); onSave(next); }} />}
  </ModelChooser>{reason && <Notice tone="advisory">{reason}</Notice>}</>;
}

function ModelCatalog({ readConnections, browse, readChoice, t, close, onSelect }: {
  readConnections(): readonly string[]; browse: AppModel["browseModels"]; readChoice(): ConnectionModel; t: Translate;
  close: () => void; onSelect: (choice: ConnectionModel) => void;
}) {
  const catalogue = useMemo(() => browse(readConnections), [browse]);
  useEffect(() => catalogue.observe(), [catalogue]);
  const list = (connections: readonly ConnectionCatalogue[]) => ({ purpose: "default" as const, connections, selected: readChoice() });
  return <ConnectionModelList t={t} close={{ label: t("model.close"), activate: close }} list={list(catalogue.view.value)} onSelect={choice => {
    if (projectModelList({ ...list(catalogue.view.peek()), query: "" }).options.some(row => row.connection === choice.connection && row.model === choice.model)) onSelect(choice);
  }} />;
}
