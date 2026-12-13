import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

const web = new URL('../../../', import.meta.url);
const independent = new Map([
  ['designs/console/screens/Branches.tsx', 'Branch map pan/restore'],
  ['designs/console/screens/Instructions.tsx', 'Instructions list'],
  ['designs/console/screens/SettingsView.tsx', 'Global Settings pane'],
  ['designs/console/screens/ThreadSettingsPanel.tsx', 'Inspector Settings pane'],
  ['designs/console/system/components/Picker/index.tsx', 'Picker result list'],
  ['designs/console/system/components/SubView/index.tsx', 'Isolated Inspector subview'],
]);
function* views(dir) {
  for (const item of readdirSync(new URL(`${dir}/`, web), { withFileTypes: true })) {
    if (item.name === 'test' || item.name === 'node_modules') continue;
    const file = `${dir}/${item.name}`;
    if (item.isDirectory()) yield* views(file);
    else if (/\.[cm]?[jt]sx?$/.test(file) && !/\.(test|spec)\./.test(file)) yield file;
  }
}
let writers = 0;
for (const file of [...views('designs'), ...views('ui-core/src')]) {
  const text = readFileSync(new URL(file, web), 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const member = node => ts.isPropertyAccessExpression(node) ? node.name.text
    : ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) ? node.argumentExpression.text : undefined;
  function visit(node, owner) {
    if (ts.isFunctionDeclaration(node)) owner = node.name?.text;
    const assignment = ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment && ['scrollTop', 'scrollLeft'].includes(member(node.left));
    const step = (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)
      && ['scrollTop', 'scrollLeft'].includes(member(node.operand));
    const method = ts.isCallExpression(node) && ['scroll', 'scrollTo', 'scrollBy', 'scrollIntoView', 'scrollIntoViewIfNeeded'].includes(member(node.expression));
    if (assignment || step || method) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      if (assignment && file === 'designs/console/screens/WindowedScroll.tsx' && owner === 'writeScrollPosition' && member(node.left) === 'scrollTop') writers++;
      else if (!independent.has(file)) throw new Error(`${file}:${line + 1}: route History scrolling through writeScrollPosition`);
    }
    ts.forEachChild(node, child => visit(child, owner));
  }
  visit(source);
}
if (writers !== 1) throw new Error(`expected one History scroll writer, found ${writers}`);
