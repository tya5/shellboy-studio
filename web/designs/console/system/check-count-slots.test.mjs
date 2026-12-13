import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { countSlotProblems } from './check-count-slots.mjs';

function issues(path, text) {
  const cwd = process.cwd();
  const file = `${cwd}/fixture.tsx`;
  const host = ts.createCompilerHost({ noLib: true });
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, target) => name === file ? ts.createSourceFile(name, text, target, true) : read(name, target);
  const program = ts.createProgram([file], { noLib: true, jsx: ts.JsxEmit.Preserve }, host);
  return countSlotProblems(program, program.getSourceFile(file), path);
}

test('requires the shared renderer even for aliased count facts or new shared components', () => {
  const declaration = 'declare const fact: { count: number; exact: boolean };';
  assert.equal(issues('screens/Example.tsx', `${declaration} const n = fact.count; <span>{n}</span>;`).length, 1);
  assert.equal(issues('system/components/New/index.tsx', `${declaration} const { count: n } = fact; <span>{n}</span>;`).length, 1);
  assert.equal(issues('system/components/New/index.tsx', '<span data-count-badge="">7</span>;').length, 1);
  assert.equal(issues('screens/Example.tsx', '<span class="count">7</span>;').length, 1);
  assert.deepEqual(issues('screens/Example.tsx', `${declaration} <ListDivider count={fact} />;`), []);
  assert.deepEqual(issues('system/components/StableValue/index.tsx', `${declaration} <span data-count-badge="">{fact.count}</span>;`), []);
});
