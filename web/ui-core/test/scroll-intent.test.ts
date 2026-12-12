import { describe, expect, it } from "vitest";
import { ScrollIntent } from "../src/scroll-intent";

const box = () => ({ scrollTop: 950, scrollHeight: 1050, clientHeight: 100 });

function program(intent: ScrollIntent, sample: ReturnType<typeof box>, requested: number): void {
  const target = intent.programTarget(sample, requested);
  if (target !== undefined) sample.scrollTop = target;
  intent.recordProgram(sample);
}

describe("scroll intent", () => {
  it.each(["wheel", "touch", "key"])("stays following when %s cannot move a short conversation", (gesture) => {
    const intent = new ScrollIntent();
    const el = { scrollTop: 0, scrollHeight: 80, clientHeight: 100 };
    intent.observe(el).following;
    if (gesture === "wheel") intent.wheel(-1);
    if (gesture === "touch") { intent.touchStart(10); intent.touchMove(20); }
    if (gesture === "key") intent.key("PageUp");
    expect(intent.following).toBe(true);
    expect(intent.observe(el).following).toBe(true);
  });

  it("detaches after actual upward movement even near the bottom", () => {
    const intent = new ScrollIntent(), el = box();
    program(intent, el, 950);
    intent.observe(el).following;
    intent.wheel(-1);
    el.scrollTop = 949;
    expect(intent.observe(el).following).toBe(false);
    el.scrollTop = 950;
    expect(intent.observe(el).following).toBe(true);
  });
  it("distinguishes programmatic adjustment and explicit upward input", () => {
    const intent = new ScrollIntent(), el = box();
    program(intent, el, 700);
    expect(intent.observe(el).following).toBe(true);
    intent.key("PageUp");
    expect(intent.following).toBe(true);
    el.scrollTop = 650;
    expect(intent.observe(el).following).toBe(false);
    intent.following = true;
    intent.touchStart(10);
    intent.touchMove(20);
    expect(intent.following).toBe(true);
    el.scrollTop = 600;
    expect(intent.observe(el).following).toBe(false);
  });
});

describe("layout is not upward input", () => {
  it("does not detach when shrinking content clamps the scroll offset", () => {
    const intent = new ScrollIntent(), el = box();
    program(intent, el, 950); intent.observe(el).following;
    Object.assign(el, { scrollHeight: 850, scrollTop: 750 });
    expect(intent.observe(el).following).toBe(true);
  });
  it("does not detach when a taller viewport clamps the scroll offset", () => {
    const intent = new ScrollIntent(), el = box();
    program(intent, el, 950); intent.observe(el).following;
    Object.assign(el, { clientHeight: 200, scrollTop: 850 });
    expect(intent.observe(el).following).toBe(true);
  });
  it.each(["wheel", "touch", "key"])("waits for actual motion after %s, then detaches", (gesture) => {
    const intent = new ScrollIntent(), el = box();
    program(intent, el, 950); intent.observe(el).following;
    if (gesture === "wheel") intent.wheel(-1);
    if (gesture === "touch") { intent.touchStart(10); intent.touchMove(20); }
    if (gesture === "key") intent.key("PageUp");
    expect(intent.following).toBe(true);
    el.scrollTop = 900;
    expect(intent.observe(el).following).toBe(false);
  });
  it("treats scrollbar motion as motion without a preceding wheel or key event", () => {
    const intent = new ScrollIntent(), el = box();
    program(intent, el, 950); intent.observe(el).following;
    el.scrollTop = 500;
    expect(intent.observe(el).following).toBe(false);
  });
  it("resumes following when detached content now fits the viewport", () => {
    const intent = new ScrollIntent(), el = box();
    program(intent, el, 950); intent.observe(el).following;
    el.scrollTop = 500; intent.observe(el).following;
    Object.assign(el, { scrollHeight: 80, clientHeight: 100, scrollTop: 0 });
    expect(intent.observe(el).following).toBe(true);
  });
});

it("does not plan a scroll write when already at the requested end", () => {
  const intent = new ScrollIntent();
  const sample = { scrollTop: 400, scrollHeight: 600, clientHeight: 200 };
  expect(intent.programTarget(sample, sample.scrollHeight)).toBeUndefined();
  expect(intent.programTarget({ ...sample, scrollTop: 300 }, sample.scrollHeight)).toBe(400);
});

it.each(["layout", "event"])("keeps following a resize clamp observed by %s first, then detaches on Home movement", (first) => {
  const intent = new ScrollIntent(), el = box();
  const userMoves: number[] = [];
  const event = () => {
    const result = intent.observe(el);
    if (result.moved) userMoves.push(el.scrollTop);
    return result.following;
  };
  const layout = () => {
    if (intent.following && event()) program(intent, el, el.scrollHeight);
    return intent.following;
  };
  const ordered = first === "layout" ? [layout, event] : [event, layout];
  program(intent, el, 950);
  intent.key("Home");
  Object.assign(el, { clientHeight: 200, scrollTop: 850 });
  for (const observe of ordered) expect(observe()).toBe(true);
  expect(userMoves).toEqual([]);
  el.scrollTop = 0;
  for (const observe of ordered) expect(observe()).toBe(false);
  expect(el.scrollTop).toBe(0);
  expect(userMoves).toEqual([0]);
});

it("recognizes Home movement below the clamped offset in the first resized observation", () => {
  const intent = new ScrollIntent(), el = box();
  program(intent, el, 950);
  intent.key("Home");
  Object.assign(el, { clientHeight: 200, scrollTop: 0 });
  expect(intent.observe(el).following).toBe(false);
});
