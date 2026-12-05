import type { ConnectionModel } from "../system/components/ModelPicker/ConnectionModelList";

type CatalogItem = { choices: ConnectionModel[]; error?: string };
export type ModelCatalogState = { sequence: number; request?: { id: number; connections: readonly string[] }; results?: CatalogItem[] };
export type ModelCatalogEvent = { type: "load"; connections: readonly string[] } | { type: "retire" }
  | { type: "result"; id: number; results: readonly { models: string[]; error?: string }[] };

export function transitionModelCatalog(state: ModelCatalogState, event: ModelCatalogEvent): ModelCatalogState {
  switch (event.type) {
    case "load": return { ...state, sequence: state.sequence + 1, request: { id: state.sequence + 1, connections: event.connections } };
    case "retire": return { ...state, request: undefined };
    case "result": {
      if (state.request?.id !== event.id) return state;
      return { ...state, request: undefined, results: state.request.connections.map((connection, index) => {
        const { models, error } = event.results[index]!;
        return { choices: [...new Set(models)].sort().map(model => ({ connection, model })), error };
      }) };
    }
  }
}

export function modelCatalogView(state: ModelCatalogState, current: ConnectionModel) {
  const choices = state.results?.flatMap(item => item.choices) ?? [];
  return {
    choices: current.connection && current.model && !choices.some(choice => choice.connection === current.connection && choice.model === current.model)
      ? [current, ...choices] : choices,
    loading: !state.results,
    errors: state.results?.flatMap(item => item.error ? [item.error] : []) ?? [],
  };
}
