#!/usr/bin/env node
// Storybook's packages are installed in web/storybook only, so `npm run check` cannot typecheck the stories; their
// imports of Studio's own code break silently when a component moves (Studio #605: RowCheckbox moved to ListRow, and
// the landing batch's Storybook build failed). This check, run by `npm run check`, resolves every relative import of a
// story with TypeScript and requires each imported name to be an export of that module.
// Run directly: node storybook/check-story-imports.mjs
import { readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const STORIES = dirname(fileURLToPath(import.meta.url));

/** `file:line name` for each relative import name its module does not export, or whose module is missing. */
export function missingStoryImports(files) {
  const options = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, jsxImportSource: "preact", allowJs: false, noEmit: true, skipLibCheck: true, types: [] };
  const program = ts.createProgram(files, options);
  const checker = program.getTypeChecker();
  const missing = [];
  for (const file of files) {
    const source = program.getSourceFile(file);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.startsWith(".")) continue;
      const at = name => `${relative(process.cwd(), file)}:${source.getLineAndCharacterOfPosition(statement.getStart(source)).line + 1} ${name}`;
      const module = checker.getSymbolAtLocation(statement.moduleSpecifier);
      if (!module) { missing.push(at(specifier)); continue; }
      const exports = new Set(checker.getExportsOfModule(module).map(symbol => symbol.name));
      const clause = statement.importClause;
      if (clause?.name && !exports.has("default")) missing.push(at("default"));
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const name = (element.propertyName ?? element.name).text;
          if (!exports.has(name)) missing.push(at(name));
        }
      }
    }
  }
  return missing;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = readdirSync(STORIES).filter(name => name.endsWith(".stories.tsx")).map(name => join(STORIES, name));
  const missing = missingStoryImports(files);
  if (missing.length) {
    console.error(`Story imports that name no export:\n${missing.join("\n")}`);
    process.exit(1);
  }
  console.log(`story imports: ${files.length} stories, every relative import names an export`);
}
