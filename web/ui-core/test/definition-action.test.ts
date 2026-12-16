import { expect, it } from "vitest";
import type { ShellDefinition } from "../../data/src/schedules";
import { beginDefinition, initObservation, settleDefinition, transitionObservation } from "../../data/src/store-thread-observation";
import { transitionDefinitionAction } from "../src/definition-action";

it("keeps the accepted schedule while a held list blocks the disable intent", () => {
  const row: ShellDefinition = { id: "morning", enabled: true, cwd: "/fixture", command: "echo morning" };
  const scope = { owner: { endpoint: "test" }, ownerEpoch: 1, cancellation: {}, attached: true, cancelled: false, readable: true };
  const open = transitionObservation(transitionObservation(initObservation(), "attach"), "observeDefinitions");
  const first = beginDefinition(open, "schedule", scope)!;
  const accepted = settleDefinition(first.state, first.receipt, scope, { ok: true, value: new Map([[row.id, row]]) })!.state;
  const held = beginDefinition(transitionObservation(accepted, "invalidateReads"), "schedule", scope)!;
  const facts = (state: typeof accepted) => ({ connected: true, threadId: "lead", facts: state.definitions.schedule });
  const blocked = transitionDefinitionAction(facts(held.state), "lead", row, "disable");
  expect(blocked).toMatchObject({ reason: "activity.actionRefused" });
  expect(blocked).not.toHaveProperty("command");
  expect(blocked.state.facts?.value?.get(row.id)?.enabled).toBe(true);

  const ready = settleDefinition(held.state, held.receipt, scope, { ok: true, value: new Map([[row.id, row]]) })!.state;
  const allowed = transitionDefinitionAction(facts(ready), "lead", row, "disable");
  expect(allowed).toMatchObject({ command: { kind: "schedule", action: "disable", id: row.id } });
  expect(allowed.state.facts?.value?.get(row.id)?.enabled).toBe(true);
});
