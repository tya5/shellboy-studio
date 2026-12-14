import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { countSlotProblems } from './check-count-slots.mjs';

function issues(cwd, join, newline, path, text) {
  const normalize = name => name.replaceAll('\\', '/');
  const file = join(cwd, 'fixture.tsx');
  const renderer = join(cwd, 'system/components/StableValue/index.tsx');
  const sources = new Map([
    [normalize(file), text.replaceAll('\n', newline)],
    [normalize(renderer), 'declare const countPayload: unique symbol; export type CountFact = { readonly [countPayload]: number }; export declare function fullCount(fact: CountFact): string;'],
  ]);
  const host = ts.createCompilerHost({ noLib: true });
  host.getCurrentDirectory = () => normalize(cwd);
  host.getSourceFile = (name, target) => {
    const source = sources.get(normalize(name));
    return source === undefined ? undefined : ts.createSourceFile(name, source, target, true);
  };
  host.fileExists = name => sources.has(normalize(name));
  host.directoryExists = name => [...sources.keys()].some(source => source.startsWith(`${normalize(name).replace(/\/$/, '')}/`));
  const program = ts.createProgram([file], { noLib: true, jsx: ts.JsxEmit.Preserve }, host);
  const source = program.getSourceFile(normalize(file));
  assert(source, `missing virtual fixture: ${file}`);
  return countSlotProblems(program, source, path);
}

for (const [platform, cwd, join, newline] of [
  ['POSIX/LF', '/virtual', posix.join, '\n'],
  ['Windows/CRLF', 'C:\\virtual', win32.join, '\r\n'],
]) test(`restricts text conversions by the opaque fact type and exact renderer-owned markup (${platform})`, () => {
  const check = (path, text) => issues(cwd, join, newline, path, text);
  const imported = 'import { fullCount as show, type CountFact } from "./system/components/StableValue/index"; declare const fact: CountFact;';
  assert(check('screens/Example.tsx', `${imported}\n<span title={show(fact)} />;`).length >= 1);
  assert(check('system/components/New/index.tsx', `${imported}\n<span>{show(fact)}</span>;`).length >= 1);
  assert.equal(check('screens/Example.tsx', 'import type { CountFact } from "./system/components/StableValue/index"; declare const opaque: CountFact; const renamed = opaque; <span>{renamed}</span>;').length, 1);
  assert.equal(check('system/components/New/index.tsx', '<span data-count-badge="">7</span>;').length, 1);
  assert.equal(check('screens/Example.tsx', '<span class="count">7</span>;').length, 1);
  assert.deepEqual(check('screens/Example.tsx', 'const show = () => 1; <span>{show()}</span>;'), []);
  assert.deepEqual(check('system/components/NavItem/index.tsx', `${imported}\n<span title={show(fact)} />;`), []);
});
