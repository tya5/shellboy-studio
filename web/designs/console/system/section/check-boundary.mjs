import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const primitive = /(?:^|\/)(?:Section|SectionBody|SectionRow|ListRow|PropertyRow|MetricRow|WorkElementRow|SettingRow|ScheduleLayout|FactList|KeyValue)(?:\/|$)/;
const publicSection = /^(?:\.\.\/)+system\/section\/Section$/;
const rawClass = /(?:^|\s)(?:sect(?:-[\w-]+)?|section-(?:heading(?:-label)?|title|status|r0-line|value-(?:row|help|note)|property-editor)|(?:list|property|metric|work-element)-row(?:__[\w-]+)?)(?=\s|$)/;
const dot = "\u00b7";
const forbiddenMarkers = /^(?:data-section(?:-.+)?|data-(?:has-)?row-(?:family|control|menu|menu-owner|title|action)|data-card-row|data-panel-row-(?:id|navigation|trigger|marked|stacked)|data-reserved-(?:control|menu)|data-embedded-view)$/;

export function boundaryProblems(path, text) {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const issues = [];
  const fail = (node, rule) => issues.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${rule}`);
  function checkClass(node) {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) && rawClass.test(node.text)) fail(node, "raw section/row class");
    ts.forEachChild(node, checkClass);
  }
  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const entry = node.moduleSpecifier.text;
      const publicImport = publicSection.test(entry) && ts.isImportDeclaration(node) && named && "elements" in named
        && named.elements.length === 1 && (named.elements[0].propertyName ?? named.elements[0].name).text === "Section";
      if (!publicImport && (primitive.test(entry) || (named && "elements" in named && named.elements.some(item => primitive.test((item.propertyName ?? item.name).text))))) {
        fail(node, "import the public Section contract, not row primitives");
      }
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg) && primitive.test(arg.text)) fail(node, "do not load row primitives indirectly");
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(file);
      if (name === "class" || name === "className") if (node.initializer) checkClass(node.initializer);
      if (forbiddenMarkers.test(name)) fail(node, "section/row markers belong to the renderer");
    }
    if (ts.isPropertyAssignment(node)) {
      const key = ts.isComputedPropertyName(node.name) ? node.name.expression : node.name;
      if (ts.isStringLiteralLike(key) || ts.isIdentifier(key)) {
        if (forbiddenMarkers.test(key.text)) fail(node, "section/row markers belong to the renderer");
        if (key.text === "class" || key.text === "className") checkClass(node.initializer);
      }
    }
    if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) && node.text.includes(dot)) {
      fail(node, "use typed slots instead of a middle-dot join");
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return issues;
}

export function listTrackProblems(css) {
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[^{}]+(?=\{)/g) ?? [];
  return selectors.filter(selector => /\.panel-list-main\b|\bdata-row-title-lane\b/.test(selector))
    .map(selector => `list-section.css: ListRow owns its title tracks (${selector.trim()})`);
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.tsx?$/.test(entry.name)) yield path;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const screens = fileURLToPath(new URL("../../screens/", import.meta.url));
  const issues = [...files(screens)].flatMap(path => boundaryProblems(path, readFileSync(path, "utf8")));
  issues.push(...listTrackProblems(readFileSync(new URL("./list-section.css", import.meta.url), "utf8")));
  if (issues.length) { console.error(issues.join("\n")); process.exitCode = 1; }
}
