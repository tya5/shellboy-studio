import { describe, expect, it } from "vitest";
import { lastAcceptedPage } from "../src/accepted-page";

describe("lastAcceptedPage", () => {
  const page = { items: ["held"] };
  it.each([
    ["accepted", { value: page, loading: false, stale: false, error: undefined }, page],
    ["hint received (stale)", { value: page, loading: false, stale: true, error: undefined }, page],
    ["read in flight", { value: page, loading: true, stale: true, error: undefined }, page],
    ["failed read", { value: page, loading: false, stale: true, error: { kind: "connection_lost" } }, undefined],
    ["no page yet", { value: undefined, loading: true, stale: false, error: undefined }, undefined],
  ] as const)("%s", (_, read, expected) => expect(lastAcceptedPage(read)).toBe(expected));
});
