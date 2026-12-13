import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const markerOwners = new Map([
  ['data-count-badge', 'system/components/StableValue/index.tsx'],
  ['data-stable-value', 'system/components/StableValue/index.tsx'],
  ['data-single', 'system/components/PanelTabs/index.tsx'],
]);
const classOwners = new Map([
  ['count', 'system/components/StableValue/index.tsx'],
  ['panel-tab-count', 'system/components/PanelTabs/index.tsx'],
]);
const numericOwners = new Set([...classOwners.values()]);

export function countSlotProblems(program, file, path) {
  const checker = program.getTypeChecker();
  const issues = [];
  const reject = node => issues.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: render counts through a shared component slot`);
  function rawCount(node, seen = new Set()) {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return rawCount(node.expression, seen);
    if (ts.isConditionalExpression(node)) return rawCount(node.whenTrue, seen) || rawCount(node.whenFalse, seen);
    if (ts.isTemplateExpression(node)) return node.templateSpans.some(span => rawCount(span.expression, seen));
    if (ts.isBinaryExpression(node)) return rawCount(node.right, seen) || (node.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken && rawCount(node.left, seen));
    if (ts.isPropertyAccessExpression(node)) {
      const shape = checker.getNonNullableType(checker.getTypeAtLocation(node.expression));
      if (node.name.text === 'count' && checker.getPropertyOfType(shape, 'exact')) return true;
    }
    if (ts.isCallExpression(node)) {
      let symbol = checker.getSymbolAtLocation(node.expression);
      if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      if (symbol?.declarations?.some(decl => decl.getSourceFile().fileName.endsWith('/ui-core/src/format.ts') && symbol.name === 'formatCount')) return true;
      return node.arguments.some(arg => rawCount(arg, seen));
    }
    if (ts.isIdentifier(node)) {
      const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (!declaration || seen.has(declaration)) return false;
      seen.add(declaration);
      if (ts.isVariableDeclaration(declaration) && declaration.initializer) return rawCount(declaration.initializer, seen);
      if (ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent)) {
        const name = declaration.propertyName ?? declaration.name;
        const shape = checker.getNonNullableType(checker.getTypeAtLocation(declaration.parent));
        return ts.isIdentifier(name) && name.text === 'count' && !!checker.getPropertyOfType(shape, 'exact');
      }
    }
    return false;
  }
  function visit(node) {
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(file);
      if (markerOwners.has(name) && markerOwners.get(name) !== path) reject(node);
      if ((name === 'class' || name === 'className') && node.initializer && ts.isStringLiteral(node.initializer)) {
        if (node.initializer.text.split(/\s+/).some(token => classOwners.has(token) && classOwners.get(token) !== path)) reject(node);
      }
    }
    if (!numericOwners.has(path) && ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent) && rawCount(node.expression)) reject(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return issues;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = resolve(root, '../../tsconfig.ui.json');
  const parsed = ts.getParsedCommandLineOfConfigFile(config, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: diagnostic => { throw Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')); } });
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const issues = program.getSourceFiles().flatMap(file => {
    const path = relative(root, file.fileName).split('\\').join('/');
    return /^(system|screens|layout)\/.+\.tsx$/.test(path) ? countSlotProblems(program, file, path) : [];
  });
  if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
}
