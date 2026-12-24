import { useSignal } from "@preact/signals";
import { useEffect, useMemo } from "preact/hooks";
import type { AppModel, Translate } from "../../../../../ui-core/src";
import type { ConnectionCatalogue } from "../../../../../ui-core/src/model-picker";
import { Button } from "../Button";
import { Notice } from "../Notice";
import { ConnectionModelList, ModelChooser, modelLabel, type ConnectionModel } from "./ConnectionModelList";
import { projectModelList } from "../../../../../ui-core/src/model-list";
import { ACTION_PENDING, running } from "../../connection-status";

export function ConnectionModelBinding({ readConnections, browse, t, label, saving, readChoice, onSave }: {
  readConnections(): readonly string[]; browse: AppModel["browseModels"]; t: Translate; label: string; saving: boolean;
  readChoice(): ConnectionModel; onSave(choice: ConnectionModel): void;
}) {
  const open = useSignal(false);
  const choice = readChoice();
  const hasConnections = readConnections().length > 0;
  const close = () => { open.value = false; };
  // Its own save runs: the trigger is running. No connection to choose from is the standing reason it names, also while
  // saving. The shared wait Notice stays until Studio issue 629 decides it.
  const state = saving ? running(t(ACTION_PENDING)) : undefined;
  const reason = hasConnections ? undefined : t("model.empty");
  return <><ModelChooser label={label} trigger={choice.connection && choice.model ? modelLabel(choice) : t("model.change")}
    open={open.value} state={state} reason={reason}
    onToggle={() => { open.value = !open.value; }} onClose={close}>
    {open.value && <ModelCatalog readConnections={readConnections} browse={browse} readChoice={readChoice}
      t={t} onSelect={next => { close(); onSave(next); }} />}
    <Button variant="ghost" onClick={close}>{t("model.close")}</Button>
  </ModelChooser>{(saving || reason) && <Notice tone={saving ? "wait" : "advisory"}>{saving ? t(ACTION_PENDING) : reason}</Notice>}</>;
}

function ModelCatalog({ readConnections, browse, readChoice, t, onSelect }: {
  readConnections(): readonly string[]; browse: AppModel["browseModels"]; readChoice(): ConnectionModel; t: Translate;
  onSelect: (choice: ConnectionModel) => void;
}) {
  const catalogue = useMemo(() => browse(readConnections), [browse]);
  useEffect(() => catalogue.observe(), [catalogue]);
  const list = (connections: readonly ConnectionCatalogue[]) => ({ purpose: "default" as const, connections, selected: readChoice() });
  return <ConnectionModelList t={t} list={list(catalogue.view.value)} onSelect={choice => {
    if (projectModelList({ ...list(catalogue.view.peek()), query: "" }).options.some(row => row.connection === choice.connection && row.model === choice.model)) onSelect(choice);
  }} />;
}
