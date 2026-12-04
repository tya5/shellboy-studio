import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const timers = new Set(['setTimeout', 'setInterval', 'sleep', 'waitForTimeout', 'requestAnimationFrame']);
const waiters = new Set(['waitForCondition', 'waitFor', 'waitUntil', 'poll']);
const traffic = /^(?:calls|sent|frames|traffic|callCount|[A-Za-z]+Calls)$/;
const countMatchers = new Set(['toHaveBeenCalledTimes', 'toBeCalledTimes', 'toHaveBeenCalled', 'toBeCalled']);
const inventoryMatchers = new Set(['toHaveLength', 'toEqual', 'toStrictEqual', 'toBe']);
const nameOf = node => ts.isIdentifier(node) ? node.text
  : ts.isPropertyAccessExpression(node) ? node.name.text
  : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text : '';

export function timingProblems(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const problems = [];
  const report = (node, message) => problems.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${message}`);
  const bindings = new Map();
  const isScope = node => ts.isSourceFile(node) || ts.isBlock(node) || ts.isFunctionLike(node)
    || ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isCatchClause(node);
  const bind = (node, name, value) => {
    let scope = node.parent;
    while (!isScope(scope)) scope = scope.parent;
    if (!bindings.has(scope)) bindings.set(scope, new Map());
    bindings.get(scope).set(name, value);
  };
  function collect(node) {
    if (ts.isFunctionDeclaration(node) && node.name) bind(node, node.name.text, { expression: node });
    if (ts.isImportSpecifier(node)) bind(node, node.name.text, { property: (node.propertyName ?? node.name).text });
    if (ts.isVariableDeclaration(node) || ts.isParameter(node)) {
      if (ts.isIdentifier(node.name)) bind(node, node.name.text, node.initializer ? { expression: node.initializer } : {});
      else if (ts.isObjectBindingPattern(node.name)) {
        for (const field of node.name.elements) if (ts.isIdentifier(field.name)) {
          bind(field, field.name.text, { property: nameOf(field.propertyName ?? field.name),
            expression: node.initializer, fallback: field.initializer });
        }
      }
    }
    ts.forEachChild(node, collect);
  }
  collect(source);
  function bindingFor(node) {
    if (!ts.isIdentifier(node)) return;
    for (let scope = node.parent; scope; scope = scope.parent) {
      const binding = bindings.get(scope)?.get(node.text);
      if (binding) return binding;
    }
  }
  function tracks(node, matches, throughReceiver, seen = new Set()) {
    if (!node || seen.has(node)) return false;
    seen.add(node);
    const binding = bindingFor(node);
    if (binding) return matches(binding.property ?? '') || tracks(binding.expression, matches, throughReceiver, seen)
      || tracks(binding.fallback, matches, throughReceiver, seen);
    if (matches(nameOf(node))) return true;
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) {
      return tracks(node.expression, matches, throughReceiver, seen);
    }
    return throughReceiver && (ts.isCallExpression(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      && tracks(node.expression, matches, throughReceiver, seen);
  }
  const isTimer = node => tracks(node, name => timers.has(name), false);
  const isTraffic = node => tracks(node, name => traffic.test(name), true);
  const expectedValue = node => {
    if (ts.isCallExpression(node) && nameOf(node.expression) === 'expect') return node.arguments[0];
    return ts.isPropertyAccessExpression(node) ? expectedValue(node.expression) : undefined;
  };
  const scannedPredicates = new Set();
  function scanPredicate(node) {
    if (!node || scannedPredicates.has(node)) return;
    scannedPredicates.add(node);
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return scanPredicate(node.expression);
    const binding = bindingFor(node);
    if (binding) {
      if (!binding.property) scanPredicate(binding.expression);
      scanPredicate(binding.fallback);
    } else if (ts.isFunctionLike(node) && node.body) scan(node.body, true);
  }
  function scan(node, waiting = false) {
    if (ts.isNewExpression(node) && nameOf(node.expression) === "Promise" && node.arguments?.some(isTimer)) {
      report(node, "wait for an observable condition instead of a timer or frame");
    }
    if (ts.isCallExpression(node)) {
      const name = nameOf(node.expression);
      if (isTimer(node.expression)) report(node, 'wait for an observable condition instead of a timer or frame');
      if (ts.isPropertyAccessExpression(node.expression) && ['vi', 'expect'].includes(nameOf(node.expression.expression)) && waiters.has(name)) {
        report(node, 'use waitForCondition for readiness');
      }
      const value = inventoryMatchers.has(name) && expectedValue(node.expression);
      if (waiting && (countMatchers.has(name) || (value && isTraffic(value)))) {
        report(node, 'observe a specific state or receipt, not a traffic inventory');
      }
      if (tracks(node.expression, candidate => waiters.has(candidate), false)) {
        for (const arg of node.arguments) {
          if (ts.isIdentifier(arg) || ts.isFunctionLike(arg) || ts.isParenthesizedExpression(arg) || ts.isAsExpression(arg)) scanPredicate(arg);
          else scan(arg, true);
        }
        return;
      }
    }
    if (waiting && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      && (nameOf(node) === 'callCount' || (nameOf(node) === 'length' && isTraffic(node.expression)))) {
      report(node, 'observe a specific state or receipt, not a traffic count');
    }
    if ((ts.isForStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) && (node.condition ?? node.expression)) {
      const condition = node.condition ?? node.expression;
      ts.forEachChild(node, child => scan(child, waiting || child === condition));
      return;
    }
    ts.forEachChild(node, child => scan(child, waiting));
  }
  scan(source);
  return [...new Set(problems)];
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry.name) && /(?:[/\\]test[/\\]|\.test\.)/.test(path)) yield path;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const web = fileURLToPath(new URL('../', import.meta.url));
  const targets = [...['app', 'data', 'designs', 'ui-core'].flatMap(root => [...files(join(web, root))]), join(web, '../tools/tail-e2e.mjs')];
  const problems = targets.flatMap(file => timingProblems(relative(web, file), readFileSync(file, 'utf8')));
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
}
