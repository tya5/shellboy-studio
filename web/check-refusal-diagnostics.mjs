import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const readers = new Set([
  "ui-core/src/refusal-words.ts",
  "ui-core/src/model.ts", // Retained-send size accounting.
  "designs/console/screens/ConversationComposer.tsx",
  "designs/console/screens/OwnerDiagnostic.tsx",
]);
const skip = new Set(["test", "tests", "test-support", "mocks", "node_modules"]);
const failures = [];
function scan(dir) {
  for (const leaf of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${leaf.name}`;
    if (leaf.isDirectory() && !skip.has(leaf.name)) scan(path);
    if (!leaf.isFile() || !/\.tsx?$/.test(leaf.name) || /\.(test|stories)\.tsx?$/.test(leaf.name)) continue;
    const text = readFileSync(join(root, path), "utf8");
    // Object keys and type fields fill the diagnostic; bare, dotted, and bracket reads are restricted.
    const reads = /\bdiagnosticText\b/.test(text.replace(/\bdiagnosticText\s*:/g, ""));
    const alias = /\b(?:const|let|var)\s*\{[^{}]*\bdiagnosticText\s*:/.test(text);
    if ((reads || alias) && !readers.has(path) || /\berrorMessage\s*\(/.test(text)) failures.push(path);
  }
}
for (const dir of ["data/src", "ui-core/src", "designs/console"]) scan(dir);
if (failures.length) {
  console.error(`Refusal diagnostic text may only be read by its owner or the existing diagnostic:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
