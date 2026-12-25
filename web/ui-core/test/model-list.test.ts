import { expect, it } from "vitest";
import { projectModelList, type ModelListInput, type ModelListView } from "../src/model-list";
import type { ConnectionCatalogue } from "../src/model-picker";

// #589: the grouped list both pickers draw. Rules only; drawing, keys and dispatch are covered where they are mounted.
const CONNECTIONS: ConnectionCatalogue[] = [
  { connection: "zeta", kind: "http", state: "listed", models: ["shared", "large"] },
  { connection: "alpha", kind: "http", state: "failed", error: "Could not reach it", models: ["kept", "shared"] },
  { connection: "new", kind: "http", state: "waiting" },
  { connection: "plain-agent", kind: "agent", state: "listed", models: [] },
  { connection: "coder", kind: "agent", state: "listed", models: ["sonnet"] },
];
const selected = { connection: "zeta", model: "shared" };
const thread = (over: Partial<Extract<ModelListInput, { purpose: "thread" }>> = {}): ModelListInput =>
  ({ purpose: "thread", connections: CONNECTIONS, query: "", selected, selectedKind: "http", locked: false, catalogueUnavailable: false, ...over });
const shape = (view: ModelListView) => view.groups.map(group => [group.connection, group.heading ? group.count?.count ?? "–" : "no heading",
  group.reading ? "reading" : group.failure ?? "", group.options.map(option => option.model || option.connection)]);

it("keeps the configured order, the owner's order and each connection's own state", () => {
  const view = projectModelList(thread());
  expect(shape(view)).toEqual([
    ["zeta", 2, "", ["shared", "large"]], ["alpha", "–", "Could not reach it", ["kept", "shared"]], ["new", "–", "reading", []],
    ["plain-agent", "no heading", "", ["plain-agent"]], ["coder", 1, "", ["sonnet"]],
  ]);
  // The same model on two connections: two options with their own keys; only the saved pair is selected.
  expect(view.options.filter(option => option.model === "shared").map(option => [option.key, option.selected]))
    .toEqual([[JSON.stringify(["zeta", "shared"]), true], [JSON.stringify(["alpha", "shared"]), false]]);
  expect(view.empty).toBe(false);
});

it("searches model names, keeps a matching connection whole and never hides a failed or unanswered one", () => {
  expect(shape(projectModelList(thread({ query: " LARGE " })))).toEqual([["zeta", 2, "", ["large"]], ["alpha", "–", "Could not reach it", []], ["new", "–", "reading", []]]);
  expect(shape(projectModelList(thread({ query: "coder" }))).find(([connection]) => connection === "coder")).toEqual(["coder", 1, "", ["sonnet"]]);
});

it("gives a row the agent's own name for its model and finds it by that name too (#597)", () => {
  const coder: ConnectionCatalogue = { connection: "coder", kind: "agent", state: "listed", models: ["opus", "sonnet"], names: { opus: "Opus 5.5" } };
  const named = (query: string) => projectModelList(thread({ connections: [CONNECTIONS[0]!, coder], query })).options.map(option => [option.model, option.name]);
  expect(named("")).toEqual([["shared", undefined], ["large", undefined], ["opus", "Opus 5.5"], ["sonnet", undefined]]);
  expect(named("5.5")).toEqual([["opus", "Opus 5.5"]]);
});

it("offers the search text on an HTTP Thread's connection and commits it where Enter would", () => {
  const typed = projectModelList(thread({ query: " my-model " }));
  expect(typed.groups[0]!.options).toMatchObject([{ connection: "zeta", model: "my-model", typed: true, selected: false }]);
  expect(typed.commit).toEqual({ id: "my-model", connection: undefined });
  // The sole matching connection takes the ID; an agent never takes a typed ID.
  expect(projectModelList(thread({ query: "large" })).commit).toEqual({ id: "large", connection: "zeta" });
  expect(projectModelList(thread({ query: "sonnet" })).commit).toBeUndefined();
  for (const over of [{ locked: true }, { selectedKind: "agent" as const }]) {
    const view = projectModelList(thread({ query: "my-model", ...over }));
    expect(view.options.some(option => option.typed)).toBe(false);
  }
  expect(projectModelList(thread({ query: "my-model", selectedKind: "agent" })).commit).toBeUndefined();
});

it("takes the callers' rules as inputs: an unread catalogue, a default that needs a model, an unknown kind", () => {
  expect(projectModelList(thread({ catalogueUnavailable: true })).groups.map(group => group.connection)).toEqual(["zeta", "alpha", "plain-agent", "coder"]);
  const settings = projectModelList({ purpose: "default", connections: CONNECTIONS, query: "my-model", selected });
  expect([settings.groups.map(group => group.connection), settings.commit, settings.informational]).toEqual([["alpha", "new"], undefined, undefined]);
  const unknown = projectModelList(thread({ selectedKind: undefined, connections: [], selected: { connection: "gone", model: "old" } }));
  expect([unknown.informational, unknown.empty]).toEqual([{ connection: "gone", model: "old" }, false]);
  expect(projectModelList(thread({ connections: [] })).empty).toBe(true);
  // An answer without models counts 0 and has no row; a saved model the list lacks is not invented.
  const none = projectModelList(thread({ connections: [{ connection: "zeta", kind: "http", state: "listed", models: [] }], selected: { connection: "zeta", model: "retired" } }));
  expect([none.groups[0]!.count?.count, none.options]).toEqual([0, []]);
});
