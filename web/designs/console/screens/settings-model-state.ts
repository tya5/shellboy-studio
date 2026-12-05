import type { OwnerView } from "../../../data/src";
import type { ConnectionModel } from "../system/components/ModelPicker/ConnectionModelList";

type CatalogItem = { choices: ConnectionModel[]; error?: string };
export type CatalogDemand = { owner: OwnerView; connections: readonly string[] };
type Request = CatalogDemand;
export type ModelCatalogState = { demand?: CatalogDemand; request?: Request; results?: CatalogItem[] };
export type ModelCatalogEvent = { type: "load" } | { type: "retire"; request: Request }
  | { type: "result"; request: Request; results: readonly { models: string[]; error?: string }[] };

function matches(demand: CatalogDemand, other?: CatalogDemand) {
  return other !== undefined && demand.owner === other.owner && demand.connections.length === other.connections.length
    && demand.connections.every((connection, index) => connection === other.connections[index]);
}

export function transitionModelCatalog(state: ModelCatalogState, demand: CatalogDemand, event: ModelCatalogEvent): ModelCatalogState {
  const current = matches(demand, state.demand) ? state : {};
  switch (event.type) {
    case "load": return demand.owner.state === "connected" && demand.connections.length ? { demand, request: demand } : {};
    case "retire": return current.request === event.request ? {} : current;
    case "result": {
      if (current.request !== event.request) return current;
      return { demand, results: event.request.connections.map((connection, index) => {
        const { models, error } = event.results[index]!;
        return { choices: [...new Set(models)].sort().map(model => ({ connection, model })), error };
      }) };
    }
  }
}

export function modelCatalogView(state: ModelCatalogState, demand: CatalogDemand, current: ConnectionModel) {
  const results = matches(demand, state.demand) ? state.results : undefined;
  const choices = results?.flatMap(item => item.choices) ?? [];
  return {
    choices: current.connection && current.model && !choices.some(choice => choice.connection === current.connection && choice.model === current.model)
      ? [current, ...choices] : choices,
    loading: !results,
    errors: results?.flatMap(item => item.error ? [item.error] : []) ?? [],
  };
}
