import { describe, expect, it } from "vitest";
import { APP_TEMPLATES } from "../src";

describe("new app drafts", () => {
  it("has localized prompts, not bundled apps", () => {
    expect(APP_TEMPLATES).toHaveLength(5);
    for (const template of APP_TEMPLATES) for (const lang of ["en", "ja"] as const) {
      expect(template.title[lang]).toBeTruthy();
      expect(template.draft[lang]).toBeTruthy();
    }
  });
});
