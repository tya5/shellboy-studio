import { describe, expect, it } from "vitest";
import { HeadingAnchor } from "../screens/scrollIntent";

describe("tool heading anchor", () => {
  it("compensates for the measured movement of the operated heading", () => {
    let top = 140;
    const heading = { isConnected: true, getBoundingClientRect: () => ({ top }) } as HTMLElement;
    const anchor = new HeadingAnchor();
    anchor.capture(heading);
    top = 175;
    const plan = anchor.peek()!;
    expect(plan.delta).toBe(35);
    expect(anchor.consume(plan)).toBe(true);
    expect(anchor.peek()).toBeUndefined();
  });
});
