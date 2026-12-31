// Studio #747: the choice a person made for a Work group is found again while its Turn runs and after.
import { expect, it } from "vitest";
import { pressWorkGroup, projectHistoryWindowItems, workGroupChoice } from "../src/conversation-items";
import type { HistoryItem } from "../../data/src/protocol";

const notice = { node_id: "n-start", kind: "event", provenance: { notification: { kind: "turn_started" } } } as HistoryItem;
const reasoning = { node_id: "r0", kind: "assistant_response", items: [{ kind: "reasoning_unavailable", item_identity: "think" }] } as HistoryItem;
const call = (ids: string[], n = 1, callId = `c${n}`) => ({ node_id: `a${n}`, kind: "assistant_response", items: [{ kind: "tool_call", item_identity: `c${n}-call`, execution_ids: ids,
  descriptor: { call_id: callId, call_id_state: "available", name: "shell", name_state: "available" }, detail_availability: "unavailable" }] }) as HistoryItem;
const between = { node_id: "u1", kind: "user", excerpt: "and then" } as HistoryItem;
const groups = (nodes: HistoryItem[]) => projectHistoryWindowItems({ revision: 1, nodes, keyScope: ["history"] }).projection.workGroups!;
const group = (nodes: HistoryItem[]) => groups(nodes).at(-1)!;
/** A choice written when the group looked like `before` is found when it looks like `after`. */
const kept = (before: HistoryItem[], after: HistoryItem[]) => group(before).identityKeys.some(key => group(after).choiceKeys.includes(key));

it("finds the choice from the Turn's start notice through its first call and that call's linked execution", () => {
  expect(kept([notice], [notice, call([])])).toBe(true);
  expect(kept([notice, call([])], [notice, call(["e1"])])).toBe(true);
});

it("finds the choice of a group that starts with a call once its execution is linked, and once older work joins it", () => {
  expect(kept([call([])], [call(["e1"])])).toBe(true);
  expect(kept([call(["e1"])], [reasoning, call(["e1"])])).toBe(true);
});

it("keeps a group closed when the person opened and then closed it and older rows join it", () => {
  const opened = pressWorkGroup(new Map(), group([call(["e1"])]), true);
  const closed = pressWorkGroup(opened, group([call(["e1"])]), false);
  expect(workGroupChoice(closed, group([reasoning, call(["e1"])]))).toBe(false);
});

it("lets the latest press win when two groups with opposite choices join, and a press on the joined group replace both", () => {
  const [first, second] = groups([call(["e1"], 1), between, call(["e2"], 2)]);
  const joined = group([call(["e1"], 1), call(["e2"], 2)]);
  const secondLast = pressWorkGroup(pressWorkGroup(new Map(), first!, false), second!, true);
  const firstLast = pressWorkGroup(pressWorkGroup(new Map(), second!, true), first!, false);
  expect(workGroupChoice(secondLast, joined)).toBe(true);
  expect(workGroupChoice(firstLast, joined)).toBe(false);
  const pressed = pressWorkGroup(secondLast, joined, false);
  expect(workGroupChoice(pressed, joined)).toBe(false);
  expect(workGroupChoice(pressed, second!)).not.toBe(true);
  expect(workGroupChoice(new Map(), joined)).toBeUndefined();
});

it("keeps two groups apart when their calls claim the same call ID", () => {
  const [first, second] = groups([call(["e1"], 1, "same"), between, call(["e2"], 2, "same")]);
  expect(workGroupChoice(pressWorkGroup(new Map(), first!, true), second!)).toBeUndefined();
});

it("finds the choice of a call once Core spills its node, by the call and execution it carried", () => {
  const shell = [{ execution_id: "e1", kind: "shell", state: "completed" }];
  const pressedOn = [{ ...call(["e1"]), executions: shell } as HistoryItem];
  const spilled = { node_id: "s1", kind: "spill", executions: shell, items: [],
    spill_tools: { status: "known", truncated: false, items: [{ call_id: "c1", execution_id: "e1", original_node_id: "a1" }] } } as unknown as HistoryItem;
  expect(workGroupChoice(pressWorkGroup(new Map(), group(pressedOn), true), group([spilled]))).toBe(true);
});
