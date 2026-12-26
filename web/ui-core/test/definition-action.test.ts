import { expect, it } from "vitest";
import type { ShellDefinition } from "../../data/src/schedules";
import { beginDefinition, initObservation, settleDefinition, transitionObservation } from "../../data/src/store-thread-observation";
import { transitionDefinitionAction } from "../src/definition-action";

it("decides from the accepted schedule while a held list reads, and refuses only after the read fails", () => {
  const row: ShellDefinition = { id: "morning", enabled: true, cwd: "/fixture", command: "echo morning" };
  const scope = { owner: { endpoint: "test" }, ownerEpoch: 1, cancellation: {}, attached: true, cancelled: false, readable: true };
  const open = transitionObservation(transitionObservation(initObservation(), "attach"), "observeDefinitions");
  const first = beginDefinition(open, "schedule", scope)!;
  const accepted = settleDefinition(first.state, first.receipt, scope, { ok: true, value: new Map([[row.id, row]]) })!.state;
  const facts = (state: typeof accepted) => ({ connected: true, threadId: "lead", facts: state.definitions.schedule });
  const before = transitionDefinitionAction(facts(accepted), "lead", row, "disable");
  expect(before).toMatchObject({ command: { kind: "schedule", action: "disable", id: row.id } });

  // A hint (stale) and the read it starts (loading) are not states: the same decision stands (#530).
  const held = beginDefinition(transitionObservation(accepted, "invalidateReads"), "schedule", scope)!;
  expect(held.state.definitions.schedule).toMatchObject({ loading: true });
  expect(transitionDefinitionAction(facts(held.state), "lead", row, "disable")).toEqual({ ...before, state: facts(held.state) });

  const failed = settleDefinition(held.state, held.receipt, scope, { ok: false, error: { kind: "connection_lost", diagnosticText: "lost" } })!.state;
  const refused = transitionDefinitionAction(facts(failed), "lead", row, "disable");
  expect(refused).toMatchObject({ reason: "activity.actionRefused" });
  expect(refused).not.toHaveProperty("command");
  expect(refused.state.facts?.value?.get(row.id)?.enabled).toBe(true);
});
