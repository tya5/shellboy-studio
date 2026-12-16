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
function ownerOf(node) {
  for (let parent = node.parent; parent; parent = parent.parent) if (isFunction(parent)) return parent;
}
function functionName(fn) {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text;
  if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) return fn.parent.name.text;
}
const isHook = fn => /^use[A-Z0-9]/.test(functionName(fn) ?? '');

const hookCallName = node => {
  if (!ts.isCallExpression(node)) return;
  const callee = strip(node.expression);
  const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
  return name && /^use[A-Z0-9]/.test(name) ? name : undefined;
};
/** Operators whose result is never one of their operands, so an element operand does not flow through. */
const testsOnly = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanEqualsToken, ts.SyntaxKind.InstanceOfKeyword, ts.SyntaxKind.InKeyword]);
const bindingNames = name => ts.isIdentifier(name) ? [name] : name.elements.flatMap(element => ts.isOmittedExpression(element) ? [] : bindingNames(element.name));
/** The variable that an assignment target writes into: `x`, `x.current`, `x[i].y`. */
function assignedRoot(node) {
  node = strip(node);
  while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) node = strip(node.expression);
  return ts.isIdentifier(node) ? node : undefined;
}

/**
 * Element bindings of one file. A binding holds elements when its value is built from JSX, refers to another element binding
 * outside a nested function (object or array literals, destructuring, intermediate variables), is written through
 * (`ref.current = <X />`), or is the result of a hook that returns elements. Repeated to a fixed point.
 */
function analyze(program, file, hooks) {
  const checker = program.getTypeChecker();
  const elements = new Map();
  const symbolOf = node => ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
    ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
  const elementOf = node => {
    if (!ts.isIdentifier(node)) return;
    const symbol = symbolOf(node);
    return symbol && elements.has(symbol) && symbol.valueDeclaration?.name !== node ? elements.get(symbol) : undefined;
  };
  const primitive = node => {
    const type = checker.getTypeAtLocation(node);
    const flags = type.isUnion() ? type.types.reduce((all, part) => all | part.flags, 0) : type.flags;
    return !(flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) && !(flags & ~(ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike
      | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void));
  };
  /** True when the expression's value can hold elements. Function values are render functions unless they are call arguments. */
  const holds = node => !!(function find(child) {
    if (isJsx(child)) return true;
    if (ts.isExpression(child) && primitive(child)) return false;
    if (elementOf(child) || hooks.has(hookCallName(child))) return true;
    if (isFunction(child) && !(ts.isCallExpression(child.parent) && child.parent.arguments.includes(child))) return false;
    if (ts.isPrefixUnaryExpression(child) || ts.isTypeOfExpression(child)) return false;
    if (ts.isBinaryExpression(child) && testsOnly.has(child.operatorToken.kind)) return false;
    if (ts.isCallExpression(child)) { // A called function is not part of the value; a method's receiver is (`rows.slice(1)`).
      const callee = strip(child.expression);
      return child.arguments.some(find) || (ts.isPropertyAccessExpression(callee) && find(callee.expression));
    }
    return !!ts.forEachChild(child, find);
  })(node);
  const remember = (name, owner) => {
    const symbol = checker.getSymbolAtLocation(name);
    if (!symbol || !owner || elements.has(symbol)) return false;
    elements.set(symbol, owner);
    return true;
  };
  for (let grew = true; grew;) {
    grew = false;
    (function collect(node) {
      if (ts.isVariableDeclaration(node) && node.initializer && holds(node.initializer))
        for (const name of bindingNames(node.name)) grew = remember(name, ownerOf(node)) || grew;
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && holds(node.right)) {
        const root = assignedRoot(node.left);
        const declaration = root && checker.getSymbolAtLocation(root)?.valueDeclaration;
        if (declaration && ts.isVariableDeclaration(declaration)) grew = remember(root, ownerOf(declaration)) || grew;
      }
      ts.forEachChild(node, collect);
    })(file);
  }
  return { elementOf, holds };
}
const hookResult = node => {
  const result = ts.isReturnStatement(node) ? node.expression : ts.isArrowFunction(node) && !ts.isBlock(node.body) ? node.body : undefined;
  const hook = ts.isReturnStatement(node) ? ownerOf(node) : node;
  return result && hook && isHook(hook) ? { result, hook } : undefined;
};

/** Names of the hooks in these files whose result holds elements, to a fixed point across files. */
export function elementHooks(program, files) {
  const hooks = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const file of files) {
      const { holds } = analyze(program, file, hooks);
      (function visit(node) {
        const found = hookResult(node);
        if (found && !hooks.has(functionName(found.hook)) && holds(found.result)) { hooks.add(functionName(found.hook)); grew = true; }
        ts.forEachChild(node, visit);
      })(file);
    }
  }
  return hooks;
}

/** Rejects element bindings that a nested function captures, and hook results that hold elements. */
export function renderLifetimeProblems(program, file, path, hooks = elementHooks(program, [file])) {
  const issues = [];
  const fail = (node, message) => issues.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}: ${message} (${rule})`);
  const { elementOf, holds } = analyze(program, file, hooks);
  (function visit(node) {
    const owner = elementOf(node);
    if (owner && ownerOf(node) !== owner) fail(node, `nested function captures element binding \`${node.text}\`; render it from a component or pass data`);
    const found = hookResult(node);
    if (found && holds(found.result)) fail(found.result, `hook \`${functionName(found.hook)}\` returns elements; return data and handlers and render them from a component`);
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
  const files = absolute.map((file, index) => {
    const source = program.getSourceFile(file);
    if (!source) throw new Error(`${paths[index]}: not parsed`);
    return source;
  });
  const hooks = elementHooks(program, files);
  const issues = paths.flatMap((path, index) => renderLifetimeProblems(program, files[index], path, hooks));
  if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
}
