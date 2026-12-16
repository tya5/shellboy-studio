// Render lifetime: see designs/console/system/patterns/render-lifetime.md.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const rule = 'see system/patterns/render-lifetime.md';
const isJsx = node => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);
const isFunction = node => ts.isFunctionLike(node) && 'body' in node && !!node.body;
function strip(node) {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
  return node;
}
/**
 * True when evaluating the expression yields elements. A function value is a render function, not an element,
 * unless it is a call argument (`rows.map(row => <Row />)`, `useMemo(() => <View />)`) whose JSX becomes the value.
 */
function elementValued(node) {
  if (!node) return false;
  if (isJsx(node)) return true;
  if (isFunction(node) && !(ts.isCallExpression(node.parent) && node.parent.arguments.includes(node))) return false;
  return !!ts.forEachChild(node, child => elementValued(child) || undefined);
}
function ownerOf(node) {
  for (let parent = node.parent; parent; parent = parent.parent) if (isFunction(parent)) return parent;
}
function functionName(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) return fn.parent.name.text;
}
const isHook = fn => /^use[A-Z0-9]/.test(functionName(fn) ?? '');

/** Rejects mounted-element bindings that a nested function captures, and hook results that hold elements. */
export function renderLifetimeProblems(program, file, path) {
  const checker = program.getTypeChecker();
  const issues = [];
  const fail = (node, message) => issues.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${message} (${rule})`);
  const elements = new Map();
  const remember = (name, owner) => {
    const symbol = checker.getSymbolAtLocation(name);
    if (symbol && owner) elements.set(symbol, owner);
  };
  (function collect(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && elementValued(node.initializer)) remember(node.name, ownerOf(node));
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left) && elementValued(node.right)) {
      const declaration = checker.getSymbolAtLocation(node.left)?.valueDeclaration;
      if (declaration && ts.isVariableDeclaration(declaration)) remember(declaration.name, ownerOf(declaration));
    }
    ts.forEachChild(node, collect);
  })(file);
  const elementOf = node => {
    if (!ts.isIdentifier(node)) return;
    const symbol = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
    return symbol && elements.has(symbol) && symbol.valueDeclaration?.name !== node ? elements.get(symbol) : undefined;
  };
  const holdsElement = node => elementValued(node) || !!(function find(child) {
    return (!isFunction(child) && elementOf(child)) || ts.forEachChild(child, find);
  })(node);
  (function visit(node) {
    const owner = elementOf(node);
    if (owner && ownerOf(node) !== owner) fail(node, `nested function captures element binding \`${node.text}\`; render it from a component or pass data`);
    const result = ts.isReturnStatement(node) ? node.expression
      : ts.isArrowFunction(node) && !ts.isBlock(node.body) ? node.body : undefined;
    const hook = ts.isReturnStatement(node) ? ownerOf(node) : node;
    if (result && hook && isHook(hook) && holdsElement(result)) fail(result, `hook \`${functionName(hook)}\` returns elements; return data and handlers and render them from a component`);
    ts.forEachChild(node, visit);
  })(file);
  return issues;
}

export function programFor(files, host) {
  return ts.createProgram(files, { noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve, allowJs: true }, host);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const web = new URL('../../../', import.meta.url);
  function* sources(dir) {
    for (const item of readdirSync(new URL(`${dir}/`, web), { withFileTypes: true })) {
      if (item.name === 'test' || item.name === 'node_modules') continue;
      const file = `${dir}/${item.name}`;
      if (item.isDirectory()) yield* sources(file);
      else if (/\.[jt]sx$/.test(file) && !/\.(test|spec)\./.test(file)) yield file;
    }
  }
  const paths = [...sources('app'), ...sources('designs'), ...sources('ui-core/src')];
  const absolute = paths.map(path => fileURLToPath(new URL(path, web)));
  const program = programFor(absolute);
  const issues = paths.flatMap((path, index) => {
    const file = program.getSourceFile(absolute[index]);
    if (!file) throw new Error(`${path}: not parsed`);
    return renderLifetimeProblems(program, file, path);
  });
  if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
}
