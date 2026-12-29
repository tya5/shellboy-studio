import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';

const web = new URL('../../../', import.meta.url);
const permittedWriters = new Set([
  'designs/console/screens/WindowedScroll.tsx:writeScrollPosition:scrollTop',
  'designs/console/system/owned-scrollport.ts:writeOwnedScrollPosition:scrollTop',
  'designs/console/system/owned-scrollport.ts:writeDocumentTabPosition:scrollLeft',
]);
function* views(dir) {
  for (const item of readdirSync(new URL(`${dir}/`, web), { withFileTypes: true })) {
    if (item.name === 'test' || item.name === 'node_modules') continue;
    const file = `${dir}/${item.name}`;
    if (item.isDirectory()) yield* views(file);
    else if (/\.[cm]?[jt]sx?$/.test(file) && !/\.(test|spec)\./.test(file)) yield file;
  }
}
const writers = new Set();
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
      const key = `${file}:${owner}:${member(node.left)}`;
      if (assignment && permittedWriters.has(key) && !writers.has(key)) writers.add(key);
      else throw new Error(`${file}:${line + 1}: route native scrolling through its scrollport owner`);
    }
    ts.forEachChild(node, child => visit(child, owner));
  }
  visit(source);
}
if (writers.size !== permittedWriters.size) throw new Error('each declared scrollport writer is required exactly once');
