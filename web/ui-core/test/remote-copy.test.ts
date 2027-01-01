/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import cli from "../../../src/main.rs?raw";
import debug from "../../debug/index.html?raw";
import { MESSAGES } from "../src/i18n";

describe("generic remote access copy", () => {
  it("keeps English/Japanese keys aligned", () => {
    expect(Object.keys(MESSAGES.en).sort()).toEqual(Object.keys(MESSAGES.ja).sort());
  });
  it("keeps CLI and debug no-auth warnings generic and prohibits public exposure", () => {
    for (const text of [cli.split("#[cfg(test)]")[0]!, debug]) {
      expect(text).not.toMatch(/tailnet|tailnet-only/i);
      expect(text).toContain("public");
      expect(text).toContain("Funnel");
    }
    expect(cli).toContain("NEVER expose");
  });
});
