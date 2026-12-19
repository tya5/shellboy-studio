// Studio #584: every Core command operations.ts can send has an example in request-shapes.json,
// so the bridge test (ws.rs every_web_request_shape_is_admitted) checks it even when no web test
// sends it. Read statically from the source: a new call site needs an entry, or this fails.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import shapes from "../data/src/request-shapes.json";

const source = (file: string) => readFileSync(new URL(`../data/src/${file}`, import.meta.url), "utf8");
const operations = source("operations.ts");

// A command built from a template: its expansions, and the declaration that bounds them.
const templates: Record<string, { commands: string[]; bound: [file: string, text: string] }> = {
  "`${kind}.list`": { commands: ["schedule.list", "service.list"], bound: ["schedules.ts", 'export type DefinitionKind = "schedule" | "service";'] },
  "`schedule.${action}`": { commands: ["schedule.enable", "schedule.disable", "schedule.remove"], bound: ["operations.ts", 'action: "enable" | "disable" | "remove"'] },
  "`service.${action}`": { commands: ["service.start", "service.stop"], bound: ["operations.ts", 'action: "start" | "stop"'] },
};
// Bridge-local calls are answered by the bridge itself and never reach the allowlist.
const bridgeLocal = /^(bridge|apps|rescue)\./;

function sentCommands(): Set<string> {
  const sent = new Set<string>();
  for (const [, first] of operations.matchAll(/this\.(?:read|readBound|mutate)(?:<[^>(]*>)?\(\s*([^,]+),/g)) {
    const argument = first!.trim();
    const literal = /^"([^"]+)"$/.exec(argument);
    if (literal) { sent.add(literal[1]!); continue; }
    const template = templates[argument];
    if (template) {
      expect(source(template.bound[0]), `${argument} is bounded by ${template.bound[1]}`).toContain(template.bound[1]);
      template.commands.forEach(command => sent.add(command));
      continue;
    }
    // A variable: the command literals it is declared from (`const command = ... ? "a" : "b";`).
    // `read` and `readBound` forward their own parameter, which carries a name collected at its call site.
    const declared = [...operations.matchAll(new RegExp(`const ${argument} = ([^;]+);`, "g"))]
      .flatMap(([, value]) => [...value!.matchAll(/"([a-z_]+(?:\.[a-z_]+)+)"/g)].map(([, name]) => name!));
    expect(declared.length || argument === "command", `unrecognised command argument ${argument}`).toBeTruthy();
    declared.forEach(command => sent.add(command));
  }
  return new Set([...sent].filter(command => !bridgeLocal.test(command)));
}

it("lists a request shape for every Core command operations.ts can send", () => {
  const sent = sentCommands();
  expect(sent.size).toBeGreaterThan(70);
  expect(sent).toContain("layer.update");
  expect(sent).toContain("service.stop");
  const listed = new Set(shapes.map(shape => shape.command));
  expect([...sent].filter(command => !listed.has(command)).sort()).toEqual([]);
});
