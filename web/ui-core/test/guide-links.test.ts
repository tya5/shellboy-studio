import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CORE_SETTINGS_GUIDE, GUIDE_SECTIONS } from "../src/guide-links";
import { LANGS } from "../src/i18n";

const text = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

it.each(LANGS)("finds every linked section in the user guide (%s)", lang => {
  // GitHub's anchor: lower case, punctuation dropped, spaces as hyphens.
  const anchors = [...text("docs/guides/user-guide.md").matchAll(/^#{1,6} (.+)$/gm)]
    .map(([, heading]) => heading!.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replaceAll(" ", "-"));
  for (const section of Object.values(GUIDE_SECTIONS)) expect(anchors).toContain(section[lang]);
});

it("names Core's settings guide at the Core release this Studio is built with", () => {
  const core = /^name = "shellboy-protocol"\nversion = "([^"]+)"/m.exec(text("Cargo.lock"))![1];
  expect(CORE_SETTINGS_GUIDE).toContain(`/shellboy/blob/v${core}/docs/guides/configuration.md#`);
});
