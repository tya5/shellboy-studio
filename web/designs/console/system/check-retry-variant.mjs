import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// One form for every Retry (Studio issue 624), read only at one explicit boundary: a `Button` whose children are one
// `t("key")` call. The retry form is the literal `variant="retry"`, never chosen by a condition, and a key such a
// Button draws is drawn by no Button of another form. Anything else is not read: no word lists, no names, no guessing
// through conditionals.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const web = resolve(root, '../..');

function buttons(file) {
  const found = [];
  const visit = node => {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === 'Button') found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The key when the Button's only content is one `t("key")` call (any translator spelling), else undefined. */
function labelKey(element) {
  const children = element.children.filter(child => !ts.isJsxText(child) || child.text.trim() !== '');
  if (children.length !== 1 || !ts.isJsxExpression(children[0]) || !children[0].expression) return undefined;
  const call = children[0].expression;
  return ts.isCallExpression(call) && call.arguments.length >= 1 && ts.isStringLiteral(call.arguments[0]) ? call.arguments[0].text : undefined;
}

/** Each source file's Buttons, reduced to what the boundary reads: the literal `variant` (`null` for an expression),
 * whether an expression names the retry form, and the key of a one-`t("key")` label. */
export function readButtons(file, path) {
  return buttons(file).map(element => {
    const value = element.openingElement.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.getText() === 'variant')?.initializer;
    const literal = !value || ts.isStringLiteral(value);
    return { at: `${path}:${file.getLineAndCharacterOfPosition(element.getStart(file)).line + 1}`, variant: !value ? undefined : literal ? value.text : null,
      conditionalRetry: !literal && /["']retry["']/.test(value.getText(file)), key: labelKey(element) };
  });
}

export function retryVariantProblems(all) {
  const retryKeys = new Set(all.filter(b => b.variant === 'retry' && b.key).map(b => b.key));
  return all.flatMap(b => [
    ...(b.conditionalRetry ? [`${b.at}: the retry form is chosen by a condition; write one Button with variant="retry" for it`] : []),
    ...(b.key && retryKeys.has(b.key) && b.variant !== 'retry' ? [`${b.at}: the Retry label ${b.key} is drawn by a Button without variant="retry"`] : []),
  ]);
}

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx$/.test(entry.name) && !/\.(test|stories)\.tsx$/.test(entry.name) ? [path] : [];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = sources(root).flatMap(path => readButtons(ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), relative(web, path)));
  if (!all.some(b => b.variant === 'retry' && b.key === 'action.retry')) { console.error('check-retry-variant: no Retry Button drawing action.retry found'); process.exit(1); }
  const issues = retryVariantProblems(all);
  if (issues.length) { console.error(issues.join('\n')); process.exit(1); }
}
