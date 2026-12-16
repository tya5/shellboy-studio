import { effect } from "@preact/signals-core";
import { expect, it } from "vitest";
import type { Outcome } from "../src/errors";
import { outputsEmpty, type OutputsWindow } from "../src/outputs-cut";
import { OutputsObservation } from "../src/outputs-observation";

const instance = "fixture-owner";
const cursor = (seq: number, owner = instance) => btoa(JSON.stringify({ v: 1, instance_id: owner, seq })).replace(/=+$/, "");
const at = "2026-12-16T00:00:00Z";
const row = { artifact_id: "release-report", thread_id: "review", created_at: at, updated_at: at,
  latest: { title: "Release report", uri: "https://example.invalid/report", version: 1, mime: null, created_at: at } };
const window = (seq: number, artifacts: OutputsWindow["artifacts"] = [], owner?: string): Outcome<OutputsWindow> => ({ ok: true,
  value: { artifacts, attachments: [], artifactsComplete: true, attachmentsComplete: true, changeCursor: cursor(seq, owner) } });
const inserted = { seq: 12, change: { kind: "complete" as const, artifacts: [{ key: row.artifact_id, item: row }], attachments: [] } };
const removed = { seq: 16, change: { kind: "complete" as const, artifacts: [{ key: row.artifact_id }], attachments: [] } };
function harness() {
  const pending: Array<(result: Outcome<OutputsWindow>) => void> = [];
  const observation = new OutputsObservation(instance, () => new Promise(resolve => { pending.push(resolve); }));
  const settle = async (result: Outcome<OutputsWindow>) => { const reply = pending.shift(); if (!reply) throw new Error("No window read is pending"); reply(result); await Promise.resolve(); };
  return { observation, settle, pending };
}

it("publishes the baseline and a crossing keyed after-image together", async () => {
  const { observation, settle, pending } = harness();
  const displayed: string[] = [];
  const stop = effect(() => {
    const cut = observation.state.value.cut;
    if (cut) displayed.push(outputsEmpty(cut.artifacts) ? "None" : cut.artifacts.items.map(row => row.latest.title).join());
  });
  try {
    observation.refresh();
    observation.receive(inserted);
    await settle(window(11));
    expect(displayed).toEqual(["Release report"]);
    observation.receive(removed);
    expect(displayed).toEqual(["Release report", "None"]);
    expect(pending).toHaveLength(0);
  } finally { stop(); }
});

it("keeps accepted rows and accepted emptiness during one bounded recovery read", async () => {
  const { observation, settle, pending } = harness();
  observation.refresh();
  await settle(window(12, [row]));
  observation.receive({ seq: 14, change: { kind: "lost" } });
  const during = observation.state.peek().cut;
  expect(during?.artifacts.items.map(item => item.latest.title)).toEqual(["Release report"]);
  expect(outputsEmpty(during?.attachments)).toBe(true);
  observation.receive(removed);
  await settle(window(15));
  expect(outputsEmpty(observation.state.peek().cut?.artifacts)).toBe(true);
  expect(pending).toHaveLength(0);
});

it("cannot accept a retired or foreign-owner window", async () => {
  const { observation, settle } = harness();
  observation.refresh();
  observation.suspend();
  await settle(window(10, [row]));
  expect(observation.state.peek().cut).toBeUndefined();
  observation.refresh();
  await settle(window(11, [row], "replacement-owner"));
  expect(observation.state.peek().cut).toBeUndefined();
  expect(observation.state.peek().error?.kind).toBe("invalid_response");
});
