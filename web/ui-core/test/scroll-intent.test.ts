import { expect, it } from "vitest";
import { mayFollowEdge, initialScrollIntent, observeScroll, recordScrollPosition, scrollGesture, scrollTarget, type ScrollGesture, type ScrollSample } from "../src/scroll-intent";

const sample = (scrollTop: number, scrollHeight = 1050, clientHeight = 100): ScrollSample => ({ scrollTop, scrollHeight, clientHeight });
const upward: ScrollGesture = { kind: "upward", upward: true };
const touch: ScrollGesture[] = [{ kind: "touch-start", y: 10 }, { kind: "touch-move", y: 20 }];
const atEnd = () => recordScrollPosition(initialScrollIntent, sample(950));

it.each([ [upward], touch ])("stays following when upward input cannot move short content (%j)", (...gestures: ScrollGesture[]) => {
  const short = sample(0, 80);
  const state = gestures.reduce(scrollGesture, observeScroll(initialScrollIntent, short).state);
  expect(observeScroll(state, short).state.following).toBe(true);
});

it("detaches on actual upward movement even near the end, then resumes at the end", () => {
  const state = scrollGesture(observeScroll(atEnd(), sample(950)).state, upward);
  expect(state.following).toBe(true);
  const detached = observeScroll(state, sample(949)).state;
  expect(detached.following).toBe(false);
  expect(observeScroll(detached, sample(950)).state.following).toBe(true);
});

it("distinguishes programmatic motion, an upward gesture, and actual native motion", () => {
  const written = recordScrollPosition(initialScrollIntent, sample(700));
  const echo = observeScroll(written, sample(700)).state;
  expect(echo.following).toBe(true);
  const touchIntent = touch.reduce(scrollGesture, echo);
  expect(touchIntent.following).toBe(true);
  expect(observeScroll(touchIntent, sample(650)).state.following).toBe(false);
});

it.each([sample(750, 850), sample(850, 1050, 200)])("does not detach on a resize clamp (%j)", resized => {
  expect(observeScroll(atEnd(), resized).state.following).toBe(true);
});

it("recognizes scrollbar motion without a gesture and stays detached through a zero-range clamp", () => {
  const detached = observeScroll(atEnd(), sample(500)).state;
  expect(detached.following).toBe(false);
  const clamped = observeScroll(detached, sample(0, 80));
  expect(clamped.moved).toBe(false);
  expect(clamped.state.following).toBe(false);
  const regrown = observeScroll(clamped.state, sample(0));
  expect(regrown.state.following).toBe(false);
  expect(observeScroll(regrown.state, sample(950)).state.following).toBe(true);
});

it("does not plan a write when already at the requested end", () => {
  expect(scrollTarget(sample(400, 600, 200), 600, 1)).toBeUndefined();
  expect(scrollTarget(sample(300, 600, 200), 600, 1)).toBe(400);
});

it.each([true, false])("detaches for Home, not the resize clamp (clamp observed first: %s)", clampFirst => {
  let state = scrollGesture(atEnd(), upward);
  if (clampFirst) {
    state = observeScroll(state, sample(850, 1050, 200)).state;
    expect(state.following).toBe(true);
  }
  expect(observeScroll(state, sample(0, 1050, 200)).state.following).toBe(false);
});


it.each([
  [false, false, true, false],
  [false, true, true, true],
  [true, true, false, false],
  [true, false, false, true],
])('qualifies follow from coverage=%s, pending=%s, following=%s', (coverage, pending, following, expected) => {
  expect(mayFollowEdge(coverage, pending, following)).toBe(expected);
});

it("treats duplicate correction observations as passive but not a real half-pixel gesture", () => {
  let state = recordScrollPosition(initialScrollIntent, sample(700.5));
  for (let i = 0; i < 5; i++) {
    const observation = observeScroll(state, sample(700.5));
    expect(observation.moved).toBe(false);
    expect(observation.state.following).toBe(true);
    state = observation.state;
  }
  const motion = observeScroll(scrollGesture(state, upward), sample(700));
  expect(motion.moved).toBe(true);
  expect(motion.state.following).toBe(false);
});

it("skips a fractional anchor correction within one device pixel", () => {
  expect(scrollTarget(sample(100.5), 101, 0.5)).toBeUndefined();
  expect(scrollTarget(sample(100.5), 99.99, 0.5)).toBe(99.99);
});
