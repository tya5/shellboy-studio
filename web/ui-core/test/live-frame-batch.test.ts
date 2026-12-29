import { effect } from "@preact/signals-core";
import { expect, test } from "vitest";
import { Handoff } from "../../data/src/handoff";
import { RetainedBudget } from "../../data/src/retained-budget";
import { liveFrameBatch } from "../src/live-frame-batch";

test("one page frame publishes both visible live texts together and drops a retired source", () => {
  let draw: (() => void) | undefined;
  let frames = 0;
  const schedule = liveFrameBatch(callback => {
    frames++;
    draw = callback;
    return () => { draw = undefined; };
  });
  const budget = new RetainedBudget();
  const [a, b, hidden] = Array.from({ length: 3 }, () => new Handoff(schedule, () => 1, budget)) as [Handoff, Handoff, Handoff];
  const published = (source: Handoff) => source.records.value.at(-1)?.text;
  const states: unknown[] = [];
  const stop = effect(() => { states.push([published(a), published(b), published(hidden)]); });
  const receive = (source: Handoff, text: string) => source.apply({ attempt_id: "attempt", gap: false, deltas: [{ offset: 0, text, reasoning: false }] });
  try {
    receive(a, "First pane");
    receive(b, "Second pane");
    receive(hidden, "Never displayed");
    hidden.close();
    expect(states).toEqual([[undefined, undefined, undefined]]);
    draw!();
    expect(states).toEqual([[undefined, undefined, undefined], ["First pane", "Second pane", undefined]]);
    expect(frames).toBe(1);
  } finally { stop(); a.close(); b.close(); }
});
