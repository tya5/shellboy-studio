import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const countClass = /(?:^|\s)(?:count|badge|\S+-(?:badge|count|count-slot))(?:\s|$)/;
const countName = /(?:^count$|Count$|Badge$|_count$)/;
function rawCount(node) {
  if (ts.isParenthesizedExpression(node)) return rawCount(node.expression);
  if (ts.isConditionalExpression(node)) return rawCount(node.whenTrue) || rawCount(node.whenFalse);
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) return rawCount(node.right);
  if (ts.isTemplateExpression(node)) return node.templateSpans.some(span => rawCount(span.expression));
  if (ts.isIdentifier(node)) return countName.test(node.text);
  if (ts.isPropertyAccessExpression(node)) return countName.test(node.name.text);
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'formatCount';
}
export function countSlotProblems(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const issues = [];
  const reject = node => issues.push(`${path}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: render counts through a shared component slot`);
  function visit(node) {
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText();
      if ((name === 'data-stable-value' || name === 'data-count-badge') || ((name === 'class' || name === 'className') && node.initializer && ts.isStringLiteral(node.initializer) && countClass.test(node.initializer.text))) reject(node);
    }
    if (ts.isJsxExpression(node) && node.expression && rawCount(node.expression) && !ts.isJsxAttribute(node.parent)) reject(node);
    ts.forEachChild(node, visit);
  }
  visit(file);
  return issues;
}
function* files(dir) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) yield* files(path);
    else if (item.name.endsWith('.tsx')) yield path;
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const issues = ['screens', 'layout'].flatMap(dir => [...files(fileURLToPath(new URL(`../${dir}/`, import.meta.url)))].flatMap(path => countSlotProblems(path, readFileSync(path, 'utf8'))));
  if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1; }
}
