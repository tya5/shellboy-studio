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
  const references = new Set(timers);
  function aliases(node) {
    if (ts.isImportSpecifier(node) && timers.has((node.propertyName ?? node.name).text)) references.add(node.name.text);
    if (ts.isBindingElement(node) && node.propertyName && timers.has(nameOf(node.propertyName))) references.add(nameOf(node.name));
    ts.forEachChild(node, aliases);
  }
  aliases(source);
  const isTraffic = node => {
    if (traffic.test(nameOf(node))) return true;
    if (ts.isCallExpression(node)) return isTraffic(node.expression);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return isTraffic(node.expression);
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) return isTraffic(node.expression);
    return false;
  };
  const expectedValue = node => {
    if (ts.isCallExpression(node) && nameOf(node.expression) === 'expect') return node.arguments[0];
    return ts.isPropertyAccessExpression(node) ? expectedValue(node.expression) : undefined;
  };
  function scan(node, waiting = false) {
    if (ts.isNewExpression(node) && nameOf(node.expression) === "Promise" && node.arguments?.some(arg => references.has(nameOf(arg)))) {
      report(node, "wait for an observable condition instead of a timer or frame");
    }
    if (ts.isCallExpression(node)) {
      const name = nameOf(node.expression);
      if (references.has(name)) report(node, 'wait for an observable condition instead of a timer or frame');
      if (ts.isPropertyAccessExpression(node.expression) && ['vi', 'expect'].includes(nameOf(node.expression.expression)) && waiters.has(name)) {
        report(node, 'use waitForCondition for readiness');
      }
      const value = inventoryMatchers.has(name) && expectedValue(node.expression);
      if (waiting && (countMatchers.has(name) || (value && isTraffic(value)))) {
        report(node, 'observe a specific state or receipt, not a traffic inventory');
      }
      if (waiters.has(name)) {
        for (const arg of node.arguments) scan(arg, true);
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
  return problems;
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
