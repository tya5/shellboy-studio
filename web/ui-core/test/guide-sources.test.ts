import { expect, it } from 'vitest';
import { signalArrival } from '../../test-support/signal-arrival';
import { fixtureModel } from './fixture';

it('keeps the registry display-only through loss and a refused same-instance return, then drops it on a directory move', async () => {
  const f = await fixtureModel({ ownerResponds: call => call.command !== 'docs.source.list' });
  const registry = f.model.guideSources;
  const row = { name: 'guide', path: '/guides/one', readOnly: false };
  const announced = (data_dir: string, instance_id: string) => f.t.push({ t: 'hello', data_dir, enrolled_owner: null,
    bridge_version: 'test', core_management: true, owner: { state: 'connected', info: { protocol_version: 87, instance_id, capabilities: [] } } });
  const read = (id: string) => f.t.request('docs.source.list', call => call.selected_instance === id);
  try {
    const initial = read('i1');
    announced('/one', 'i1');
    f.model.navigate({ view: 'settings', section: 'docs' });
    const accepted = signalArrival(() => registry.proof());
    f.t.ok((await initial).id, { items: [row] });
    await accepted.promise;
    expect(registry.pickerRows('i1')).toEqual([row]);
    const directory = registry.directory.value;

    f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } });
    expect(registry.value).toMatchObject({ rows: [row], error: undefined });
    expect(registry.pickerRows('i1')).toBeUndefined();
    const returning = read('i1');
    announced('/one', 'i1');
    const refusal = signalArrival(() => registry.value.error);
    f.t.ownerError((await returning).id, 'invalid_argument', 'Registry refused');
    await refusal.promise;
    expect(registry.directory.value).toBe(directory);
    expect(registry.value.rows).toEqual([row]);
    expect(registry.pickerRows('i1')).toBeUndefined();

    f.t.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } });
    registry.retry();
    expect(registry.value.error?.kind).toBe('owner');
    expect(f.t.calls('docs.source.list')).toHaveLength(2);
    const moved = read('i2');
    announced('/two', 'i2');
    await moved;
    expect(registry.directory.value).toBe(directory + 1);
    expect(registry.value).toMatchObject({ rows: undefined, error: undefined });
  } finally { f.model.dispose(); f.data.stop(); }
});
