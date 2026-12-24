import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Two Button rules a type cannot hold (Studio issue 624):
// - A running action's pending words are its `busy` description, never a `disabledReason` caption: the caption
//   appears and goes away under the button while it runs.
// - The Text action look comes from the `ghost` variant, so a control that is not an action (a menu entry, an option,
//   a tab, a pressed choice, the current place) never takes `ghost`; it takes `plain` and keeps its owner's look.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = resolve(root, '../..');

/** The words that say a control's own read or action is running. */
export const PENDING_KEYS = new Set(['activity.actionPending', 'core.actionPending', 'common.loadingRows']);
/** Attributes that make a Button something other than an action. */
const NOT_ACTION = ['role', 'aria-pressed', 'aria-checked', 'aria-current', 'aria-selected'];

function unwrap(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

/** The string literals an expression can take, through nested conditionals and `??` / `||`. */
function literalBranches(node) {
  node = unwrap(node);
  if (ts.isStringLiteral(node)) return [node];
  if (ts.isConditionalExpression(node)) return [...literalBranches(node.whenTrue), ...literalBranches(node.whenFalse)];
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind))
    return [...literalBranches(node.left), ...literalBranches(node.right)];
  return [];
}

/** Pending keys a reason expression can show: `t("activity.actionPending")`, also inside a conditional. */
function pendingKeysIn(expression) {
  const found = [];
  const visit = node => {
    if (ts.isCallExpression(node) && node.arguments[0])
      for (const key of literalBranches(node.arguments[0])) if (PENDING_KEYS.has(key.text)) found.push(key.text);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(expression);
  return found;
}

function attributes(element) {
  return element.attributes.properties.filter(ts.isJsxAttribute);
}

export function buttonFormProblems(file, path) {
  const issues = [];
  const line = node => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const visit = node => {
    const reason = ts.isJsxAttribute(node) && node.name.getText() === 'disabledReason' && node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression
      : ts.isPropertyAssignment(node) && node.name.getText() === 'disabledReason' ? node.initializer : undefined;
    if (reason) for (const key of pendingKeysIn(reason))
      issues.push(`${path}:${line(node)}: the pending words ${key} are a disabledReason; pass them as busy`);
    const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : undefined;
    if (opening && opening.tagName.getText() === 'Button') {
      const own = attributes(opening);
      const marker = own.find(attribute => NOT_ACTION.includes(attribute.name.getText()));
      const variant = own.find(attribute => attribute.name.getText() === 'variant')?.initializer;
      const value = variant && (ts.isJsxExpression(variant) ? variant.expression : variant);
      if (marker && value && literalBranches(value).some(literal => literal.text === 'ghost'))
        issues.push(`${path}:${line(opening)}: a Button with ${marker.name.getText()} is not an action and takes plain, not ghost`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return issues;
}

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const issues = sources(root).flatMap(path => {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    return buttonFormProblems(file, relative(web, path));
  });
  if (issues.length) { console.error(issues.join('\n')); process.exit(1); }
}
