import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// One form for every Retry (Studio issue 624): a Retry label is drawn only by a `Button variant="retry"`. A label
// reaches its Button either directly (`t("action.retry")` among the Button's children) or through a name that says
// it is one (`retry`, `retryLabel`, `labels.retry`); a Button that shows such a name is a Retry Button too.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = resolve(root, '../..');

/** The English labels that read or send again: "Retry", "Try again", "Retry sign-out", "Retry previous period". */
export function retryKeys(dictionary) {
  const keys = new Set();
  for (const [, key, value] of dictionary.matchAll(/^\s*"([\w.]+)": "([^"]*)",?$/gm))
    if (/^(Retry|Try again)(\s[\w-]+){0,2}$/.test(value)) keys.add(key);
  return keys;
}

const retryName = name => /retry/i.test(name);

function nameOf(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return undefined;
}

/** A value read by name (`retry`, `labels.retry`), not a call, a part of a longer name or a declaration. */
function namedValue(node) {
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return false;
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return false;
  if (ts.isCallExpression(parent) && parent.expression === node) return false;
  return !ts.isJsxAttribute(parent) && !ts.isPropertyAssignment(parent) && !ts.isVariableDeclaration(parent) && !ts.isParameter(parent) && !ts.isBindingElement(parent);
}

function isButton(node) {
  return ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'Button';
}

function variantOf(element) {
  const attribute = element.openingElement.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText() === 'variant');
  return attribute?.initializer;
}

/** The label's conditions inside the Button's children, innermost first: `[condition text, whenTrue?]`. */
function conditionsOf(node, element) {
  const found = [];
  for (let child = node, parent = node.parent; parent && parent !== element; child = parent, parent = parent.parent)
    if (ts.isConditionalExpression(parent) && child !== parent.condition) found.push([parent.condition.getText(), child === parent.whenTrue]);
  return found;
}

/** The variant the Button takes when its label is shown: each conditional of the variant is resolved by the same
 * condition around the label (`variant={a ? "list-action" : b ? "retry" : "ghost"}` with `t(a ? … : b ? retry : …)`). */
function variantIsRetry(element, label) {
  const variant = variantOf(element);
  if (!variant) return false;
  if (ts.isStringLiteral(variant)) return variant.text === 'retry';
  if (!ts.isJsxExpression(variant) || !variant.expression) return false;
  const conditions = conditionsOf(label, element);
  let expression = variant.expression;
  while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  while (ts.isConditionalExpression(expression)) {
    const condition = expression.condition.getText();
    const branch = conditions.find(([text]) => text === condition);
    if (!branch) return false;
    expression = branch[1] ? expression.whenTrue : expression.whenFalse;
    while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  }
  return ts.isStringLiteral(expression) && expression.text === 'retry';
}

/** The string-literal keys a call's first argument can take, through nested conditionals (`t(a ? "x" : "y")`). */
function literalBranches(node) {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  if (ts.isStringLiteral(node)) return [node];
  if (ts.isConditionalExpression(node)) return [...literalBranches(node.whenTrue), ...literalBranches(node.whenFalse)];
  return [];
}

function enclosingButtonChild(node) {
  for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isJsxOpeningElement(parent) || ts.isJsxSelfClosingElement(parent)) return undefined;
    if (isButton(parent) && child !== parent.openingElement && child !== parent.closingElement) return parent;
    if (ts.isJsxElement(parent) || ts.isArrowFunction(parent) || ts.isFunctionDeclaration(parent)) return undefined;
  }
  return undefined;
}

function heldByRetryName(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isPropertyAssignment(parent) || ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent))
      return retryName(parent.name.getText());
    if (ts.isJsxAttribute(parent)) return retryName(parent.name.getText());
    if (ts.isJsxElement(parent) || ts.isBlock(parent) || ts.isSourceFile(parent)) return false;
  }
  return false;
}

export function retryVariantProblems(file, path, keys) {
  const issues = [];
  const line = node => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const check = (node, label, call) => {
    const button = enclosingButtonChild(node);
    if (button) { if (!variantIsRetry(button, node)) issues.push(`${path}:${line(node)}: the Retry label ${label} is drawn by a Button without variant="retry"`); }
    else if (call && !heldByRetryName(node)) issues.push(`${path}:${line(node)}: the Retry label ${label} is outside a Button and not held by a retry name`);
  };
  const visit = node => {
    if (ts.isCallExpression(node) && node.arguments[0])
      for (const key of literalBranches(node.arguments[0])) if (keys.has(key.text)) check(key, key.text, true);
    if (namedValue(node) && retryName(nameOf(node) ?? '')) check(node, nameOf(node), false);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return issues;
}

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx$/.test(entry.name) && !/\.(test|stories)\.tsx$/.test(entry.name) ? [path] : [];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const keys = retryKeys(readFileSync(join(web, 'ui-core/src/i18n.ts'), 'utf8'));
  if (keys.size === 0) { console.error('check-retry-variant: no Retry labels found in ui-core/src/i18n.ts'); process.exit(1); }
  const issues = sources(root).flatMap(path => {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    return retryVariantProblems(file, relative(web, path), keys);
  });
  if (issues.length) { console.error(issues.join('\n')); process.exit(1); }
}
