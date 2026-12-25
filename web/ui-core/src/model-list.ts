import type { CountEvidence } from "./accepted-page";
import { catalogueCount, modelChoices, type ConnectionCatalogue } from "./model-picker";

type Choice = { connection: string; model: string };
type Kind = "agent" | "http";
type Failure = Extract<ConnectionCatalogue, { state: "failed" }>["error"];
/** One row of the list. Its key is the pair, so a list arriving elsewhere does not change it. `name` is the agent's own name for the model, when it gave one (Core #739). */
export type ModelOption = { readonly key: string; readonly connection: string; readonly model: string; readonly name?: string | undefined; readonly selected: boolean; readonly typed: boolean };
/** One connection's part of the list. An agent that declares no model is one option without a heading. */
export type ModelListGroup = {
  readonly connection: string; readonly heading: boolean; readonly count: CountEvidence; readonly reading: boolean;
  readonly failure?: Failure | undefined; readonly options: readonly ModelOption[];
};
export type ModelListView = {
  /** The saved pair whose connection kind is unknown: shown, but not a choice. */
  readonly informational?: Choice | undefined;
  readonly groups: readonly ModelListGroup[];
  /** Every option in display order, the order the arrow keys follow. */
  readonly options: readonly ModelOption[];
  readonly empty: boolean;
  /** What committing the search text does, for Enter and for the typed row alike; absent where it is not allowed. */
  readonly commit?: { readonly id: string; readonly connection?: string | undefined } | undefined;
};
/**
 * `thread`: the Conversation picker, where an HTTP Thread may commit a typed ID. `default`: a Settings default, which
 * needs a model, so an agent without one is not offered.
 */
export type ModelListInput = ModelListSource & { query: string };
/** What a caller supplies; the list adds the search text. */
export type ModelListSource = { connections: readonly ConnectionCatalogue[]; selected: Choice } & (
  | { purpose: "thread"; selectedKind: Kind | undefined; locked: boolean; catalogueUnavailable: boolean }
  | { purpose: "default" });

const reading = ({ state }: ConnectionCatalogue) => state === "waiting" || state === "checking";
const bareAgent = (entry: ConnectionCatalogue) => entry.kind === "agent" && entry.state === "listed" && !entry.models.length;
const optionKey = ({ connection, model }: Choice) => JSON.stringify([connection, model]);

/**
 * The grouped list both pickers draw (#589). Connections keep the configured order and models the owner's. Search
 * matches the model and the agent's name for it (#597); a matching connection name keeps all its rows; a connection that failed or has not
 * answered stays. Without a match, an HTTP Thread's own connection offers the search text as a typed option.
 */
export function projectModelList(input: ModelListInput): ModelListView {
  const { query, selected } = input, thread = input.purpose === "thread" ? input : undefined;
  const id = query.trim(), wanted = id.toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(wanted);
  const offered = input.connections.filter(entry => thread ? !(thread.catalogueUnavailable && reading(entry)) : !bareAgent(entry));
  const option = (choice: Choice & { name?: string | undefined }, typed = false): ModelOption => ({ ...choice, key: optionKey(choice), typed,
    selected: !typed && choice.connection === selected.connection && choice.model === selected.model });
  const named = (entry: ConnectionCatalogue) => "names" in entry ? entry.names : undefined;
  const found = offered.map(entry => ({ entry, options: modelChoices([entry]).map(choice => ({ ...choice, name: named(entry)?.[choice.model] }))
    .filter(choice => matches(entry.connection) || matches(choice.model) || (choice.name !== undefined && matches(choice.name))).map(choice => option(choice)) }));
  const matching = found.filter(group => group.options.length);
  const typedTo = thread && !thread.locked && thread.selectedKind === "http" && id && !matching.length ? selected.connection : undefined;
  const groups = found.flatMap<ModelListGroup>(({ entry, options }) => {
    const { connection } = entry;
    const shown = connection === typedTo ? [option({ connection, model: id }, true)] : options;
    if (!shown.length && !matches(connection) && !reading(entry) && entry.state !== "failed") return [];
    return [{ connection, heading: !bareAgent(entry), count: catalogueCount(entry), reading: reading(entry),
      failure: entry.state === "failed" ? entry.error : undefined, options: shown }];
  });
  const options = groups.flatMap(group => group.options);
  const informational = thread && selected.connection && !thread.selectedKind ? selected : undefined;
  // The sole matching connection takes the ID; otherwise it names none and the Thread's connection takes it.
  const sole = matching.length === 1 ? matching[0]!.entry : undefined;
  const commit = thread && id && (sole ? sole.kind : thread.selectedKind) === "http" ? { id, connection: sole?.connection } : undefined;
  return { informational, groups, options, commit,
    empty: !options.length && !groups.some(group => group.reading) && !informational && (!!id || !groups.length) };
}
