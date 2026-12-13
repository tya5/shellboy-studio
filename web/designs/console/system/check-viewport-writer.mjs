import { readFileSync } from 'node:fs';
import ts from 'typescript';

// History coordinates may only be written by the WindowedScroll transaction.
// Other surfaces (e.g. Settings and the branch map) have their own scrollports.
const screens = ['Conversation', 'ConversationComposer', 'ConversationItems', 'ConversationSurfaceView',
  'WindowedScroll', 'conversationViewport', 'scrollIntent', 'scrollTransaction'];
let writers = 0;
for (const name of screens) {
  const file = `${name}.${name[0] === name[0].toUpperCase() ? 'tsx' : 'ts'}`;
  const text = readFileSync(new URL(`../screens/${file}`, import.meta.url), 'utf8');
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
    // The ordinal adapter's scroll observations are not DOM mutations.
    if (assignment || step || method) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      if (assignment && name === 'WindowedScroll' && owner === 'writeScrollPosition' && member(node.left) === 'scrollTop') writers++;
      else throw new Error(`${file}:${line + 1}: route History scrolling through writeScrollPosition`);
    }
    ts.forEachChild(node, child => visit(child, owner));
  }
  visit(source);
}
if (writers !== 1) throw new Error(`expected one History scroll writer, found ${writers}`);
