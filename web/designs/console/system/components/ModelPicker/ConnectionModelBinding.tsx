import { useSignal, type ReadonlySignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { OwnerView } from "../../../../../data/src";
import type { AppModel, Translate } from "../../../../../ui-core/src";
import { Button } from "../Button";
import { Notice } from "../Notice";
import { ConnectionModelList, ModelChooser, modelLabel, type ConnectionModel } from "./ConnectionModelList";
import { modelCatalogView, transitionModelCatalog, type CatalogDemand, type ModelCatalogState } from "./catalog-state";

export type CatalogOperations = Pick<AppModel["ops"], "modelList">;

export function ConnectionModelBinding({ readConnections, owner, ops, t, label, saving, readChoice, onSave }: {
  readConnections(): readonly string[]; owner: ReadonlySignal<OwnerView>; ops: CatalogOperations; t: Translate; label: string; saving: boolean;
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
    {open.value && <ModelCatalog readConnections={readConnections} owner={owner} ops={ops} readChoice={readChoice}
      t={t} onSelect={next => { close(); onSave(next); }} />}
    <Button variant="ghost" onClick={close}>{t("model.close")}</Button>
  </ModelChooser>{reason && <Notice tone={saving ? "wait" : "advisory"}>{reason}</Notice>}</>;
}

function ModelCatalog({ readConnections, owner, ops, readChoice, t, onSelect }: {
  readConnections(): readonly string[]; owner: ReadonlySignal<OwnerView>; ops: CatalogOperations; readChoice(): ConnectionModel; t: Translate;
  onSelect: (choice: ConnectionModel) => void;
}) {
  const state = useSignal<ModelCatalogState>({});
  const demand = { owner: owner.value, connections: readConnections() };
  const names = JSON.stringify(demand.connections);
  const readDemand = () => ({ owner: owner.peek(), connections: readConnections() });
  useEffect(() => {
    const { state: next } = transitionModelCatalog(state.peek(), readDemand(), { type: "load" });
    state.value = next;
    const { request } = next;
    if (!request) return;
    void Promise.all(request.connections.map(connection => ops.modelList({ connection }))).then(replies => {
      const results = replies.map(result => result.ok ? { models: result.value.models } : { models: [], error: result.error.message });
      state.value = transitionModelCatalog(state.peek(), readDemand(), { type: "result", request, results }).state;
    });
    return () => { state.value = transitionModelCatalog(state.peek(), readDemand(), { type: "retire", request }).state; };
  }, [demand.owner, names, ops]);
  return <ModelCatalogView state={state.value} demand={demand} current={readChoice()} t={t} onSelect={choice => {
    const next = transitionModelCatalog(state.peek(), readDemand(), { type: "select", rendered: demand, choice, configured: readChoice() });
    state.value = next.state;
    if (next.save) onSelect(next.save);
  }} />;
}

export function ModelCatalogView({ state, demand, current, t, onSelect }: {
  state: ModelCatalogState; demand: CatalogDemand; current: ConnectionModel; t: Translate; onSelect(choice: ConnectionModel): void;
}) {
  const catalog = modelCatalogView(state, demand, current);
  return <>
    <ConnectionModelList choices={catalog.choices} selected={current} searchLabel={t("model.search")} loadingLabel={catalog.loading ? t("common.loading") : undefined} emptyLabel={t("model.empty")} onSelect={onSelect}
      notices={catalog.errors.map((error, index) => <Notice key={index} tone="bad">{error}</Notice>)} />
  </>;
}
