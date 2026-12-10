// @vitest-environment happy-dom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import type { HistoryItem, HistoryWindowResult } from '../../../data/src/protocol';
import { projectHistoryWindowItems } from '../../../ui-core/src/conversation-items';
import type { PendingOwnMessage } from '../../../ui-core/src/model';
import { ownSendPresentation } from '../../../ui-core/src/own-send-presentation';
import { ConversationItems } from '../screens/ConversationItems';

const pending: PendingOwnMessage = {
  scope: 'owner/thread', threadId: 'thread', operationId: 'local', receiptId: 'send',
  text: 'own', clientOrdinal: 1, plainMessageSend: true, phase: 'sending',
};
const node = (id: string, kind: 'user' | 'event', provenance?: HistoryItem['provenance']): HistoryItem => ({
  node_id: id, kind, provenance,
  items: [{ kind: 'text', item_identity: id, text: id, text_complete: true }],
});
const earlier = node('earlier', 'user');
const own = node('own', 'user', { client_operation_id: 'send' });
const run = node('run-start', 'event');
const notice = (operation: string) => node('turn-start', 'event', { notification: { kind: 'turn_started', input_operation_id: operation } });

function renderCut(host: HTMLElement, revision: number, rows: readonly HistoryItem[], send: PendingOwnMessage) {
  const cut: HistoryWindowResult = { thread_id: send.threadId, revision, total: rows.length,
    items: rows.map((row, ordinal) => ({ ...row, selection: { ordinal } })) };
  const { projection } = projectHistoryWindowItems({ nodes: cut.items, revision: cut.revision });
  const localRegion = ownSendPresentation(send.scope, [send], cut.items, [], projection);
  act(() => render(<ConversationItems {...projection}
    renderItem={item => <span data-saved={item.source.nodeId}>{item.source.nodeId}</span>}
    localRegion={{ kind: 'unqualified', tailRows: localRegion.tailRows,
      renderRow: row => 'text' in row ? <span data-pending>{row.text}</span> : null }} />, host));
  return [...host.querySelectorAll('[data-saved],[data-pending]')].map(el => el.textContent);
}

it.each(['matching', 'unrelated'] as const)('keeps %s saved Turn notices ahead of a deferred input through admission', relation => {
  const host = document.createElement('div');
  const send: PendingOwnMessage = { ...pending, phase: 'accepted', messageId: 'own' };
  const start = notice(relation === 'matching' ? 'send' : 'another-send');
  const order = ['earlier', 'run-start', 'turn-start', 'own'];
  try {
    expect(renderCut(host, 1, [earlier, run, start], send)).toEqual(order);
    expect(host.querySelector('[data-pending]')).not.toBeNull();
    expect(renderCut(host, 2, [earlier, run, start, own], send)).toEqual(order);
    expect(host.querySelector('[data-pending]')).toBeNull();
  } finally { act(() => render(null, host)); }
});

it('retires an unacknowledged send when the atomic cut contains its exact saved user row and both starts', () => {
  const host = document.createElement('div');
  try {
    expect(renderCut(host, 1, [earlier], pending)).toEqual(['earlier', 'own']);
    expect(renderCut(host, 2, [earlier, own, run, notice('send')], pending)).toEqual(['earlier', 'own', 'run-start', 'turn-start']);
    expect(host.querySelector('[data-pending]')).toBeNull();
  } finally { act(() => render(null, host)); }
});
