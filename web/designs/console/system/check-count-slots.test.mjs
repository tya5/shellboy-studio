import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { compareSites, countSlotProblems, ownerSites } from './check-count-slots.mjs';

function issues(cwd, join, newline, path, text) {
  const normalize = name => name.replaceAll('\\', '/');
  const file = join(cwd, 'fixture.tsx');
  const renderer = join(cwd, 'system/components/StableValue/spelling.ts');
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
  return countSlotProblems(program, source, path, host);
}

for (const [platform, cwd, join, newline] of [
  ['POSIX/LF', '/virtual', posix.join, '\n'],
  ['Windows/CRLF', 'C:\\virtual', win32.join, '\r\n'],
]) test(`confines the spelling module and protects exact renderer-owned markup (${platform})`, () => {
  const check = (path, text) => issues(cwd, join, newline, path, text);
  const imported = 'import { fullCount as show, type CountFact } from "./system/components/StableValue/spelling"; declare const fact: CountFact;';
  assert(check('screens/Example.tsx', `${imported}\n<span title={show(fact)} />;`).length >= 1);
  assert(check('system/components/New/index.tsx', `${imported}\n<span>{show(fact)}</span>;`).length >= 1);
  const spelling = '"./system/components/StableValue/spelling"';
  assert.equal(check('screens/Helper.ts', `import * as spelling from ${spelling}; export const stringify = spelling.fullCount;`).length, 1);
  assert.equal(check('screens/Helper.ts', `export { fullCount as show } from ${spelling};`).length, 1);
  assert.equal(check('screens/Helper.ts', `const load = () => import(${spelling});`).length, 1);
  assert.equal(check('screens/Example.tsx', 'import type { CountFact } from "./system/components/StableValue/spelling"; declare const opaque: CountFact; const renamed = opaque; <span>{renamed}</span>;').length, 2);
  assert.equal(check('system/components/New/index.tsx', '<span data-count-badge="">7</span>;').length, 1);
  assert.equal(check('screens/Example.tsx', '<span class="count">7</span>;').length, 1);
  assert.deepEqual(check('screens/Example.tsx', 'const show = () => 1; <span>{show()}</span>;'), []);
  assert.deepEqual(check('system/components/NavItem/index.tsx', `${imported}\n<span title={show(fact)} />;`), []);
});

function sites(path, text) {
  const cwd = '/virtual', fixture = `${cwd}/designs/console/${path}`;
  const sources = new Map([
    [fixture, text],
    [`${cwd}/data/src/protocol.ts`, 'export interface ThreadSummary { id: string; activity?: string; has_children: boolean; awaiting_named_count?: number } export interface ThreadDetails { run_id?: string } export type OwnerState = { state: "connected"; info: { instance_id?: string } } | { state: "unreachable" };'],
    [`${cwd}/data/src/page-run.ts`, 'export type Section = { complete?: boolean; emptyAllowed?: boolean; items: string[] };'],
    [`${cwd}/ui-core/src/accepted-page.ts`, 'export type SubjectState = "ready" | "loading" | "empty";'],
    [`${cwd}/data/src/protocol.ts`.replace('protocol', 'store-session'), 'import type { OwnerState } from "./protocol"; export type OwnerView = { state: "unknown" } | OwnerState;'],
    [`${cwd}/data/src/store.ts`, 'import type { OwnerView } from "./store-session"; type Signal<T> = { value: T; peek(): T }; export declare class ShellboyData { owner: Signal<OwnerView>; connection: Signal<"connecting" | "open" | "closed">; availability: Signal<"connected" | "connecting">; }'],
    [`${cwd}/ui-core/src/owner-connection.ts`, 'type Data = { owner: { value: { state: string } }; connection: { value: string } }; export declare function ownerInfo(data: Pick<Data, "owner">): { instance_id?: string } | undefined; export declare function ownerScope(data: Pick<Data, "owner">): Data["owner"]["value"]; export declare function bridgeOpen(data: Pick<Data, "connection">): boolean; type Pick<T, K extends keyof T> = { [P in K]: T[P] };'],
    [`${cwd}/designs/console/system/components/StableValue/spelling.ts`, 'export type CountFact = { n: number }; export declare function countFact(evidence: { count: number; exact: boolean }): CountFact; export declare function countFact(count: number, exact?: boolean): CountFact;'],
  ]);
  const host = ts.createCompilerHost({ noLib: true });
  host.getCurrentDirectory = () => cwd;
  host.getSourceFile = (name, target) => sources.has(name) ? ts.createSourceFile(name, sources.get(name), target, true) : undefined;
  host.fileExists = name => sources.has(name);
  host.directoryExists = name => [...sources.keys()].some(source => source.startsWith(`${name.replace(/\/$/, '')}/`));
  const program = ts.createProgram([...sources.keys()], { noLib: true, strictNullChecks: true }, host);
  return ownerSites(program, program.getSourceFile(fixture), path);
}

test('lists owner facts read in screens and produced section states (Studio issue 558)', () => {
  const imports = 'import type { ThreadSummary, ThreadDetails } from "../../../data/src/protocol"; import type { Section } from "../../../data/src/page-run"; import type { SubjectState } from "../../../ui-core/src/accepted-page"; import { countFact } from "../system/components/StableValue/spelling";\n';
  const declared = 'declare const row: ThreadSummary, detail: ThreadDetails, page: Section, owner: { state: string };\n';
  assert.deepEqual(sites('screens/Example.tsx', `${imports}${declared}row.activity; row.id; detail.run_id; const { has_children: kids } = row; page.complete; page.items;`),
    ['owner-field screens/Example.tsx activity', 'owner-field screens/Example.tsx run_id', 'owner-field screens/Example.tsx has_children', 'owner-field screens/Example.tsx complete']);
  assert.deepEqual(sites('screens/Example.tsx', `${imports}declare const s: SubjectState; const a: SubjectState = s === "ready" ? "loading" : "empty"; const b: { state?: SubjectState } = { state: "ready" }; switch (s) { case "ready": }`),
    ['section-state screens/Example.tsx loading', 'section-state screens/Example.tsx empty', 'section-state screens/Example.tsx ready']);
  assert.deepEqual(sites('screens/Example.tsx', `${imports}countFact(3); countFact({ count: 3, exact: true });`), ['raw-count screens/Example.tsx countFact']);
  assert.deepEqual(sites('system/section/Example.ts', `${imports}${declared}const a: SubjectState = "ready"; row.activity;`), []);
  assert.deepEqual(sites('test/example.test.tsx', `${imports}const a: SubjectState = "ready"; countFact(1);`), []);
});

test('refuses the raw connection sources in screens, whatever is done with the value (Studio issue 558 #13)', () => {
  const imports = 'import type { ShellboyData } from "../../../data/src/store"; import type { OwnerView } from "../../../data/src/store-session"; import { ownerInfo, ownerScope, bridgeOpen } from "../../../ui-core/src/owner-connection";\n';
  const declared = 'type Pick<T, K extends keyof T> = { [P in K]: T[P] }; declare const data: ShellboyData; declare const picked: Pick<ShellboyData, "owner" | "connection">;\n';
  const check = (path, text) => sites(path, `${imports}${declared}${text}`);
  assert.deepEqual(check('screens/Example.tsx', 'const signal = data.owner; const view = signal.value;'), ['connection screens/Example.tsx owner']);
  assert.deepEqual(check('screens/Example.tsx', 'const { owner, connection: link } = picked;'), ['connection screens/Example.tsx owner', 'connection screens/Example.tsx connection']);
  assert.deepEqual(check('screens/Example.tsx', 'switch (picked.connection.value) { case "open": }'), ['connection screens/Example.tsx connection']);
  assert.deepEqual(check('screens/Example.tsx', 'declare const scope: OwnerView; switch (scope.state) { case "connected": } const { info } = scope as { state: "connected"; info: {} } & typeof scope;'),
    ['connection screens/Example.tsx state', 'connection screens/Example.tsx info']);
  assert.deepEqual(check('screens/Example.tsx', 'ownerInfo(data)?.instance_id; ownerScope(data) === ownerScope(picked); bridgeOpen(picked); data.availability.value === "connected";'), []);
  assert.deepEqual(check('test/example.test.tsx', 'data.owner.value.state; picked.connection.value;'), []);
});

test('the allowlist only shrinks (Studio issue 558)', () => {
  assert.deepEqual(compareSites(['a', 'a', 'b'], ['a', 'a', 'b']), { unlisted: [], gone: [] });
  assert.deepEqual(compareSites(['a', 'a'], ['a', 'b']), { unlisted: ['a'], gone: ['b'] });
});
