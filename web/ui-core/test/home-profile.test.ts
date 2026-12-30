/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { parseHomeProfile } from "../src/home-profile";

const fixtures = import.meta.glob("../../test/fixtures/home/*/*.json", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
it("has accepted and refused files in the shared corpus", () => {
  expect(Object.keys(fixtures).some(path => path.includes("/valid/"))).toBe(true);
  expect(Object.keys(fixtures).some(path => path.includes("/invalid/"))).toBe(true);
});
it.each(Object.entries(fixtures))("admits the shared contract fixture %s", (path, source) => {
  expect(parseHomeProfile(source).ok).toBe(path.includes("/valid/"));
});
