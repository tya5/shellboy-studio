import { modelChoices, type ConnectionCatalogue } from "../../../../../ui-core/src/model-picker";

export type ConnectionModel = { connection: string; model: string };
/** One connection's part of the list. A `typed` choice is the search text itself, offered as a model ID. */
export type ModelGroup = { entry: ConnectionCatalogue; choices: readonly ConnectionModel[]; typed?: boolean };

export const isReading = ({ state }: ConnectionCatalogue) => state === "waiting" || state === "checking";
/** An agent that declares no model is one row with its own name, so it needs no heading. */
export const isBareAgent = (entry: ConnectionCatalogue) => entry.kind === "agent" && entry.state === "listed" && !entry.models.length;

/**
 * Search matches the model name; a matching connection name keeps all its rows. A connection that failed or has
 * not answered stays, so a search cannot hide it. Without any match the text is a choice for `typedConnection`.
 */
export function modelGroups(connections: readonly ConnectionCatalogue[], query: string, typedConnection?: string): ModelGroup[] {
  const model = query.trim(), wanted = model.toLocaleLowerCase();
  const matches = (name: string) => name.toLocaleLowerCase().includes(wanted);
  const groups = connections.map(entry => ({ entry, choices: modelChoices([entry]).filter(choice => matches(entry.connection) || matches(choice.model)) }));
  const typed = model && !groups.some(group => group.choices.length) ? typedConnection : undefined;
  return groups.flatMap<ModelGroup>(group => {
    const { entry } = group, { connection } = entry;
    if (connection === typed) return [{ entry, choices: [{ connection, model }], typed: true }];
    return group.choices.length || matches(connection) || isReading(entry) || entry.state === "failed" ? [group] : [];
  });
}
