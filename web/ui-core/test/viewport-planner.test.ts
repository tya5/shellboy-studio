import { expect, it } from "vitest";
import { ViewportPlanner, type ViewportCut, type ViewportPlan } from "../src/viewport-planner";

const keys = Array.from({ length: 20 }, (_, i) => `row-${i}`);
const cut = (): ViewportCut => ({ scope: {}, measurementContext: {}, keys, estimate: 10 });
const native = (scrollTop: number, scrollHeight = 200, clientHeight = 30) => ({
  kind: "native" as const, sample: { scrollTop, scrollHeight, clientHeight },
});
const program = (scrollTop: number, scrollHeight = 200, clientHeight = 30) => ({
  ...native(scrollTop, scrollHeight, clientHeight), kind: "program" as const,
});

it("publishes a prepended cut, range and anchor correction together without clearing the old cut", () => {
  const planner = new ViewportPlanner(), first = cut();
  const seen: (ViewportPlan | undefined)[] = [];
  const stop = planner.result.subscribe(value => seen.push(value));
  planner.accept(first, { observation: native(78), intent: { kind: "detach" }, anchor: { key: "row-8", viewportOffset: 2 } });
  expect(seen.at(-1)).toMatchObject({ cut: first, range: [3, 15], offset: 78, extent: 200, anchor: "preserved" });
  // A pending refresh is not an accepted cut. A sample for it cannot replace the old publication.
  const prepended = { ...first, keys: ["older", ...keys] };
  planner.update(prepended, { measurements: [["older", 18]] });
  expect(seen).toHaveLength(2);
  planner.accept(prepended, { measurements: [["older", 18]] });
  expect(seen).toHaveLength(3);
  expect(seen.at(-1)).toMatchObject({ cut: prepended, range: [4, 16], offset: 96, scrollTo: 96,
    before: 48, after: 50, extent: 218, following: false, anchor: "preserved", visibleMeasuredKeys: [] });
  stop();
});

it("reconciles range at the same offset and only reports measured positive intersections", () => {
  const planner = new ViewportPlanner(), view = cut();
  planner.accept(view, { observation: native(20), intent: { kind: "detach" } });
  expect(planner.result.value?.range).toEqual([0, 10]);
  planner.update(view, { measurements: [["row-0", 20], ["row-1", 0], ["row-2", 20], ["row-11", 15], ["unknown", 500]] });
  expect(planner.result.value).toMatchObject({ offset: 20, scrollTo: undefined, range: [0, 9], visibleMeasuredKeys: ["row-2"] });
  const stable = planner.result.value;
  planner.update(view, { observation: native(20), measurements: [["row-0", 20], ["row-3", -1]] });
  expect(planner.result.value).toBe(stable);
});

it("preserves a qualified subrow coordinate as a row above it grows", () => {
  const planner = new ViewportPlanner(), view = cut();
  planner.accept(view, { observation: native(82), intent: { kind: "detach" }, anchor: { key: "row-8", insideRow: 6, viewportOffset: 4 } });
  planner.update(view, { measurements: [["row-0", 22]] });
  expect(planner.result.value).toMatchObject({ offset: 94, scrollTo: 94, anchor: "preserved" });
  planner.update(view, { observation: program(94, 212) });
  expect(planner.result.value).toMatchObject({ offset: 94, scrollTo: undefined, following: false });
  planner.update(view, { observation: native(94, 212) });
  expect(planner.result.value).toMatchObject({ offset: 94, anchor: "preserved" });
});

it("keeps detached append still and follows the tail on Jump and later growth", () => {
  const planner = new ViewportPlanner(), first = cut();
  planner.accept(first, { observation: native(40), intent: { kind: "detach" } });
  const appended = { ...first, keys: [...keys, "new"] };
  planner.accept(appended);
  expect(planner.result.value).toMatchObject({ offset: 40, scrollTo: undefined, following: false });
  const seen: (ViewportPlan | undefined)[] = [];
  const unsubscribe = planner.result.subscribe(value => seen.push(value));
  planner.update(appended, { measurements: [["new", 16]], intent: { kind: "jump" } });
  expect(seen).toHaveLength(2);
  expect(seen.at(-1)).toMatchObject({ offset: 186, scrollTo: 186, range: [14, 21], following: true, extent: 216 });
  planner.update(appended, { measurements: [["new", 22]] });
  expect(seen.at(-1)).toMatchObject({ offset: 192, following: true });
  unsubscribe();
});

it.each([true, false])("does not mistake a clamp for movement (clamp sampled first: %s)", clampFirst => {
  const planner = new ViewportPlanner(), view = cut();
  planner.accept(view, { observation: program(170) });
  planner.update(view, { intent: { kind: "upward" } });
  if (clampFirst) {
    planner.update(view, { observation: native(150, 200, 50) });
    expect(planner.result.value).toMatchObject({ following: true, offset: 150 });
  }
  planner.update(view, { observation: native(0, 200, 50) });
  expect(planner.result.value).toMatchObject({ following: false, offset: 0, scrollTo: undefined });
});

it("does not silently substitute another row for an unresolved or removed anchor", () => {
  const planner = new ViewportPlanner(), first = cut();
  planner.accept(first, { observation: native(60), intent: { kind: "detach" }, anchor: { key: "row-6", viewportOffset: 0 } });
  const later = { ...first, keys: keys.filter(key => key !== "row-6") };
  planner.accept(later);
  expect(planner.result.value).toMatchObject({ offset: 60, scrollTo: undefined, anchor: "unresolved" });
  planner.update(later, { anchor: "removed" });
  expect(planner.result.value).toMatchObject({ offset: 60, scrollTo: undefined, anchor: "lost" });
});

it("does not retain heights for evicted keys, another measurement context, or a retired scope", () => {
  const planner = new ViewportPlanner(), first = cut();
  planner.accept(first, { measurements: [["row-0", 80], ["row-1", 30]], intent: { kind: "detach" } });
  const trimmed = { ...first, keys: keys.slice(1) };
  planner.accept(trimmed);
  expect(planner.result.value?.extent).toBe(210);
  const restored = { ...first };
  planner.accept(restored);
  expect(planner.result.value?.extent).toBe(220);
  const resized = { ...restored, measurementContext: {} };
  planner.accept(resized, { measurements: [["row-0", 50]] });
  expect(planner.result.value?.extent).toBe(240);
  const differentOwner = { ...resized, scope: {} };
  planner.accept(differentOwner);
  planner.update(resized, { measurements: [["row-0", 60]], intent: { kind: "detach" } });
  expect(planner.result.value).toMatchObject({ extent: 200, following: true, anchor: "none" });
  planner.release();
  planner.update(differentOwner, { observation: native(40) });
  expect(planner.result.value).toBeUndefined();
});

it("answers an accepted empty cut without inventing visible rows or a scroll write", () => {
  const planner = new ViewportPlanner();
  planner.accept({ ...cut(), keys: [] }, { observation: native(0, 0) });
  expect(planner.result.value).toMatchObject({ range: [0, 0], before: 0, after: 0, extent: 0, offset: 0,
    scrollTo: undefined, visibleMeasuredKeys: [] });
});

it("does not apply a scroll before the first observation or reuse an unqualified subrow after a rewrite", () => {
  const planner = new ViewportPlanner(), first = cut();
  planner.accept(first);
  expect(planner.result.value?.scrollTo).toBeUndefined();
  planner.update(first, { observation: native(82), intent: { kind: "detach" }, anchor: { key: "row-8", insideRow: 6, viewportOffset: 4 } });
  const rewritten = { ...first };
  planner.accept(rewritten, { measurements: [["row-0", 22]] });
  expect(planner.result.value).toMatchObject({ anchor: "unresolved", offset: 82, scrollTo: undefined });
  planner.update(rewritten, { anchor: { key: "row-8", insideRow: 2, viewportOffset: 4 } });
  expect(planner.result.value).toMatchObject({ anchor: "preserved", offset: 90, scrollTo: 90 });
});
