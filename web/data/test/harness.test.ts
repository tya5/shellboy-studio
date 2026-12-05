import { expect, test } from 'vitest';
import { FakeTransport } from './harness';

const frame = (id: number, node_id: string, selected_instance: string) => ({
  t: 'call' as const, command: 'history.read', id, selected_instance, args: { node_id },
});

test('reserves one exact future request and serves other arrivals', async () => {
  const t = new FakeTransport();
  t.isOpen = true;
  const incidental: number[] = [];
  t.onOwnerCall = call => { incidental.push(call.id); };
  const held = t.request('history.read', call =>
    call.selected_instance === 'selected' && (call.args as { node_id: string }).node_id === 'target');
  t.send(frame(1, 'target', 'other'));
  t.send(frame(2, 'neighbor', 'selected'));
  const target = frame(3, 'target', 'selected');
  t.send(target);
  t.send(frame(4, 'target', 'selected'));
  expect(await held).toBe(target);
  expect(incidental).toEqual([1, 2, 4]);
});
