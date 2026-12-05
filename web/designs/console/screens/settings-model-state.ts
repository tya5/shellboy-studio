import type { OwnerView } from "../../../data/src";
import type { ConnectionModel } from "../system/components/ModelPicker/ConnectionModelList";

type CatalogItem = { choices: ConnectionModel[]; error?: string };
export type CatalogDemand = { owner: OwnerView; connections: readonly string[] };
type Request = CatalogDemand;
export type ModelCatalogState = { demand?: CatalogDemand; request?: Request; results?: CatalogItem[] };
export type ModelCatalogEvent = { type: "load" } | { type: "retire"; request: Request }
  | { type: "result"; request: Request; results: readonly { models: string[]; error?: string }[] }
  | { type: "select"; rendered: CatalogDemand; choice: ConnectionModel; configured: ConnectionModel };

function matches(demand: CatalogDemand, other?: CatalogDemand) {
  return other !== undefined && demand.owner === other.owner && demand.connections.length === other.connections.length
    && demand.connections.every((connection, index) => connection === other.connections[index]);
}

export function transitionModelCatalog(state: ModelCatalogState, demand: CatalogDemand, event: ModelCatalogEvent): { state: ModelCatalogState; save?: ConnectionModel } {
  const current = matches(demand, state.demand) ? state : {};
  switch (event.type) {
    case "load": return { state: demand.owner.state === "connected" && demand.connections.length ? { demand, request: demand } : {} };
    case "retire": return { state: current.request === event.request ? {} : current };
    case "result": {
      if (current.request !== event.request) return { state: current };
      return { state: { demand, results: event.request.connections.map((connection, index) => {
        const { models, error } = event.results[index]!;
        return { choices: [...new Set(models)].sort().map(model => ({ connection, model })), error };
      }) } };
    }
    case "select": {
      const admitted = matches(demand, event.rendered) && modelCatalogView(current, demand, event.configured).choices.some(choice => samePair(choice, event.choice));
      return { state: current, ...(admitted ? { save: event.choice } : {}) };
    }
  }
}

const samePair = (a: ConnectionModel, b: ConnectionModel) => a.connection === b.connection && a.model === b.model;

export function modelCatalogView(state: ModelCatalogState, demand: CatalogDemand, current: ConnectionModel) {
  const results = matches(demand, state.demand) ? state.results : undefined;
  const choices = results?.flatMap(item => item.choices) ?? [];
  return {
    choices: current.connection && current.model && !choices.some(choice => samePair(choice, current))
      ? [current, ...choices] : choices,
    loading: !results,
    errors: results?.flatMap(item => item.error ? [item.error] : []) ?? [],
  };
}
