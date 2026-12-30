/// <reference types="node" />
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseHomeProfile } from "../src/home-profile";

for (const folder of ["valid", "invalid"] as const) {
  const directory = new URL(`../../test/fixtures/home/${folder}/`, import.meta.url);
  const files = readdirSync(directory);
  it(`has ${folder} files in the shared corpus`, () => expect(files.length).toBeGreaterThan(0));
  it.each(files)(`admits the shared ${folder} contract fixture %s`, name => {
    expect(parseHomeProfile(readFileSync(new URL(name, directory))).ok).toBe(folder === "valid");
  });
}

it("refuses malformed UTF-8 rather than replacing it", () => {
  const original = new TextEncoder().encode('{"version":1,"title":"X","sources":["usage"]}');
  original[original.indexOf(88)] = 0xff;
  expect(parseHomeProfile(original)).toEqual({ ok: false, reason: "invalid_format" });
});
