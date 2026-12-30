import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { admitConsoleLayout } from "../designs/console/layout";

it("admits the layout example of the agent guide", () => {
  const guide = readFileSync(new URL("../../docs/guides/agent-guide.md", import.meta.url), "utf8");
  const example = guide.split("\n## Write a Studio layout\n")[1]!.split("```json\n")[1]!.split("\n```")[0]!;
  expect(admitConsoleLayout(example)).toMatchObject({ok: true});
});
