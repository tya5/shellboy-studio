import { expect, it } from 'vitest';
import { flush } from '../../data/test/harness';
import { RetainedBudget } from '../../data/src/retained-budget';
import { layerIdentity, readLayerPage, type DispatchHooks, type InstructionLayer, type LayerWrite, type OpError, type PageTransport } from '../../data/src';
import { InstructionLayers, resolveInstruction } from '../src/instruction-layers';

it('publishes in Core order with exact scoped status, not an invented Off for an older owner', () => {
  const global = { id: 'b', owner: 'user', scope: 'global', thread_id: null, read_only: false, enabled: true, applied: false, source: { kind: 'text', text: 'Global' } };
  const project = { ...global, id: 'agents', scope: 'thread', thread_id: 't', read_only: true, enabled: false, applied: true, source: { kind: 'file', path: '/work/AGENTS.md' } };
  const ordered = readLayerPage({ items: [global, project] }, 't');
  expect(ordered?.rows.map(row => [row.id, row.enabled, row.applied])).toEqual([['b', true, false], ['agents', false, true]]);
  expect(readLayerPage({ items: [{ ...project, applied: undefined }] }, 't')).toBeUndefined();
  expect(readLayerPage({ items: [project] }, 'other')).toBeUndefined();
});

const row: InstructionLayer = { id: 'lead', owner: 'user', registration: 'original', source: { kind: 'text', text: 'Lead' }, readOnly: false, launch: false, enabled: true, applied: true };
const lead = layerIdentity(row);
const refusal: OpError = { kind: 'owner', code: 'io_failed', message: 'Core refused' };
const toggle = (enabled = false): LayerWrite => ({ kind: 'toggle', row, enabled });

/** The layers over a fake store: the test answers every walk and write, and fires the store's owner lifecycle. */
function layers() {
  const reads: { instance?: string; shown?: readonly InstructionLayer[]; resolve(outcome: unknown): void }[] = [];
  const writes: { change: LayerWrite; hooks: DispatchHooks; resolve(outcome: unknown): void }[] = [];
  let notify: (event: PageTransport) => void = () => {};
  const live = { instance: 'i1' };
  const ops = {
    threadContext: (thread: string) => ({ threadId: thread }),
    instructionLayers: (_: unknown, __: unknown, read: { selectedInstance?: string }) => new Promise(resolve => { reads.push({ instance: read.selectedInstance, shown: owner.rows.peek(), resolve }); }),
    writeInstruction: (change: LayerWrite, hooks: DispatchHooks) => new Promise(resolve => { writes.push({ change, hooks, resolve }); }),
  } as unknown as ConstructorParameters<typeof InstructionLayers>[0];
  const owner = new InstructionLayers(ops, new RetainedBudget(), { observePageTransport: next => { notify = next; return () => {}; }, readable: () => true, instance: () => live.instance });
  const answer = async (outcome: unknown) => { reads.shift()!.resolve(outcome); await flush(); };
  const shown = (rows: readonly InstructionLayer[] = [row]) => answer({ ok: true, value: { rows, next: undefined } });
  const owned = async (event: PageTransport) => { notify(event); await flush(); };
  const facts = () => [owner.rows.peek(), owner.confirmed.peek()];
  return { owner, reads, writes, live, answer, shown, owned, facts };
}

it('keeps the layers over a loss and a new instance, writes nothing until the new instance has read them, and writes there (#678)', async () => {
  const l = layers();
  l.owner.observe({ hint: 1 });
  await l.shown();
  expect(l.facts()).toEqual([[row], true]);
  await l.owned('unavailable');
  expect(l.facts()).toEqual([[row], false]);
  expect(l.owner.submit(toggle())).toBe(false);
  l.live.instance = 'i2';
  await l.owned('owner-replaced');
  expect(l.reads.map(read => read.instance)).toEqual(['i2']);
  expect(l.facts()).toEqual([[row], false]);
  expect(l.owner.submit(toggle())).toBe(false);
  await l.shown([{ ...row, applied: false }]);
  expect(l.facts()).toEqual([[{ ...row, applied: false }], true]);
  expect(l.owner.submit(toggle())).toBe(true);
  expect(l.writes.map(write => write.hooks.selectedInstance)).toEqual(['i2']);
});

it('keeps the layers of a refused read with its failure, writes nothing, and reads again only on Retry (#678)', async () => {
  const l = layers();
  l.owner.observe({ hint: 1 });
  await l.shown();
  l.owner.observe({ hint: 2 });
  await l.answer({ ok: false, error: refusal });
  expect([...l.facts(), l.owner.error.peek()]).toEqual([[row], false, refusal]);
  expect(l.owner.submit(toggle())).toBe(false);
  await l.owned('returned');
  expect(l.reads).toHaveLength(0);
  l.owner.retry();
  await l.shown();
  expect([...l.facts(), l.owner.error.peek()]).toEqual([[row], true, undefined]);
});

it('drops the layers and ends the write and the sheets of another data directory before anything is asked (#678)', async () => {
  const l = layers();
  l.owner.observe({ hint: 1 });
  await l.shown();
  expect(l.owner.submit(toggle())).toBe(true);
  const directory = l.owner.directory.peek();
  await l.owned('owner-moved');
  expect(l.reads.map(read => read.shown)).toEqual([undefined]);
  expect([l.owner.directory.peek() !== directory, l.owner.write.peek()]).toEqual([true, { kind: 'done' }]);
  l.writes[0]!.resolve({ ok: true, value: { outcome: 'changed' } });
  await flush();
  expect([l.reads, l.owner.write.peek()]).toMatchObject([[{}], { kind: 'done' }]);
});

it('settles a changed write only by a walk started after it, while the shown rows still take writes (#532, #678)', async () => {
  const l = layers();
  l.owner.observe({ hint: 1 });
  await l.shown();
  l.owner.observe({ hint: 2 });
  expect(l.owner.submit(toggle())).toBe(true);
  expect(l.owner.submit(toggle(true))).toBe(false);
  const before = l.reads.shift()!;
  l.writes[0]!.resolve({ ok: true, value: { outcome: 'changed' } });
  await flush();
  expect([l.owner.write.peek(), l.reads]).toMatchObject([{ kind: 'awaiting', target: lead }, [{}]]);
  before.resolve({ ok: true, value: { rows: [row], next: undefined } });
  await flush();
  expect(l.owner.write.peek()).toEqual({ kind: 'awaiting', target: lead });
  await l.shown([{ ...row, enabled: false }]);
  expect([l.owner.write.peek(), l.owner.rows.peek()]).toEqual([{ kind: 'done' }, [{ ...row, enabled: false }]]);
  expect(l.owner.submit({ kind: 'remove', row: { ...row, registration: 'replacement' } })).toBe(false);
  expect(l.owner.submit(toggle(true))).toBe(true);
  l.writes[1]!.resolve({ ok: true, value: { outcome: 'changed' } });
  await flush();
  await l.answer({ ok: false, error: refusal });
  expect(l.owner.write.peek()).toEqual({ kind: 'unavailable', target: lead });
});

it('unchanged and refused receipts read nothing and leave the accepted rows', async () => {
  const l = layers();
  l.owner.observe({ hint: 1 });
  await l.shown();
  for (const [outcome, write] of [[{ ok: true, value: { outcome: 'unchanged' } }, { kind: 'done' }], [{ ok: false, error: refusal }, { kind: 'failed', target: lead, error: refusal }]] as const) {
    expect(l.owner.submit(toggle())).toBe(true);
    l.writes.at(-1)!.resolve(outcome);
    await flush();
    expect([l.reads, l.owner.write.peek(), l.facts()]).toEqual([[], write, [[row], true]]);
  }
});

it('starts another Thread on its own first read, and reads the same scope again on the next look (#678)', async () => {
  const l = layers();
  l.owner.observe({ thread: 'a', hint: 1 });
  await l.shown();
  l.owner.observe();
  l.owner.observe({ thread: 'a', hint: 1 });
  expect([l.reads.map(read => read.shown), l.owner.rows.peek()]).toEqual([[[row]], [row]]);
  await l.shown();
  l.owner.observe({ thread: 'b', hint: 1 });
  expect([l.reads.map(read => read.shown), l.owner.rows.peek()]).toEqual([[undefined], undefined]);
});

it('resolves a new publication by identity and registration, not object identity', () => {
  const accepted = [{ ...row, enabled: false }];
  expect(resolveInstruction(accepted, row)).toBe(accepted[0]);
  expect(resolveInstruction([{ ...row, registration: 'replacement' }], row)).toBeUndefined();
});
