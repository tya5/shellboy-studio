import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { countSlotProblems } from './check-count-slots.mjs';

function issues(path, text) {
  const cwd = process.cwd();
  const file = `${cwd}/fixture.tsx`;
  const renderer = `${cwd}/system/components/StableValue/index.tsx`;
  const host = ts.createCompilerHost({ noLib: true });
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, target) => name === file ? ts.createSourceFile(name, text, target, true) : name === renderer ? ts.createSourceFile(name, 'declare const countPayload: unique symbol; export type CountFact = { readonly [countPayload]: number }; export declare function fullCount(fact: CountFact): string;', target, true) : read(name, target);
  const exists = host.fileExists.bind(host);
  host.fileExists = name => name === renderer || exists(name);
  const directoryExists = host.directoryExists.bind(host);
  host.directoryExists = name => renderer.startsWith(`${name}/`) || directoryExists(name);
  const program = ts.createProgram([file], { noLib: true, jsx: ts.JsxEmit.Preserve }, host);
  return countSlotProblems(program, program.getSourceFile(file), path);
}

test('restricts text conversions by the opaque fact type and exact renderer-owned markup', () => {
  const imported = 'import { fullCount as show, type CountFact } from "./system/components/StableValue/index"; declare const fact: CountFact;';
  assert(issues('screens/Example.tsx', `${imported} <span title={show(fact)} />;`).length >= 1);
  assert(issues('system/components/New/index.tsx', `${imported} <span>{show(fact)}</span>;`).length >= 1);
  assert.equal(issues('screens/Example.tsx', 'import type { CountFact } from "./system/components/StableValue/index"; declare const opaque: CountFact; const renamed = opaque; <span>{renamed}</span>;').length, 1);
  assert.equal(issues('system/components/New/index.tsx', '<span data-count-badge="">7</span>;').length, 1);
  assert.equal(issues('screens/Example.tsx', '<span class="count">7</span>;').length, 1);
  assert.deepEqual(issues('screens/Example.tsx', 'const show = () => 1; <span>{show()}</span>;'), []);
  assert.deepEqual(issues('system/components/NavItem/index.tsx', `${imported} <span title={show(fact)} />;`), []);
});
