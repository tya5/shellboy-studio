// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureModel, settle } from '../../../ui-core/test/fixture';
import { details, pendingReply, summary, type FakeOwnerDb } from '../../../data/test/harness';
import type { Prefs } from '../../../ui-core/src';
import { DESIGNS } from '../../registry';
import { App } from '../screens/App';
import ownerRequestWindow from './fixtures/core-v0.23.0-request-window.json';

let host: HTMLElement | undefined, cleanup: (() => void) | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; cleanup?.(); cleanup = undefined; vi.restoreAllMocks(); });

// happy-dom does not lay out the scrollport. Model only the dimensions used by the
// production geometry; the real renderer still chooses which rows to mount.
function layoutConversation(rowCount: number, viewportHeight: number) {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('scroll') ? viewportHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('scroll') ? Math.max(viewportHeight, rowCount * 72) : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = this.classList.contains('vspace') ? -(this.closest('.scroll')?.scrollTop ?? 0) : 0;
    return new DOMRect(0, top, 400, this.matches('[data-viewport-key], .conversation-height-token') ? 72 : 0);
  });
}

async function mount(configure: (db: FakeOwnerDb) => void, threadId = 'lead', viewport?: { rows: number; height: number }) {
  layoutConversation(viewport?.rows ?? 0, viewport?.height ?? 600);
  const r = await fixtureModel({ route: 'conversation', threadId, configure });
  host = document.createElement('div'); document.body.append(host); cleanup = () => { r.model.dispose(); r.data.stop(); };
  const prefs = signal<Prefs>({ design: 'console', theme: 'console', lang: 'en', weights: { cached: .1, output: 5 } });
  await act(async () => { render(<App context={{ model: r.model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => true }} />, host!); await settle(r.t, r.db); });
  await act(async () => { await settle(r.t, r.db); });
  return { ...r, host: host! };
}

it('shows only Request for a state-less ask from the Core v0.23.0 owner window', async () => {
  // Captured with history.window items:true on a scratch owner with a loopback model.
  const threadId = ownerRequestWindow.thread_id;
  const request = ownerRequestWindow.items.find(row => row.kind === 'user')!;
  const r = await mount(db => {
    db.threads[threadId] = summary(threadId);
    db.details[threadId] = details(threadId);
    const answer = db.answer.bind(db);
    db.answer = call => call.command === 'history.window' && (call.args as { thread_id: string }).thread_id === threadId
      ? { ok: true, result: ownerRequestWindow }
      : answer(call);
  }, threadId);
  const message = r.host.querySelector(`[data-node="${request.node_id}"]`);
  expect(message?.textContent).toContain('Synthetic request caption witness.');
  expect(message?.querySelector('[data-message-relation="request"]')?.textContent).toBe(r.model.t.value('convo.relationRequest'));
  expect(r.t.calls('message.get').map(call => call.args)).toContainEqual({ message_id: request.node_id });
});

it.each(['pending', 'replied', 'ignored', 'cancelled', 'awaiting_own_ask'] as const)(
  'appends %s from the exact receipt to a state-less History request', async state => {
    const id = 'duty';
    const r = await mount(db => {
      db.history.lead = [{ node_id: id, kind: 'user', excerpt: 'Please review', provenance: { message: { expect_reply: true } } }];
      db.messages[id] = { message_id: id, thread_id: 'lead', delivery_status: 'applied', expect_reply: true,
        reply: { state, ...(state === 'replied' ? { node_id: 'reply' } : {}) } };
    });
    const t = r.model.t.value;
    const caption = r.host.querySelector('[data-message-relation="request"]');
    expect(caption?.firstChild?.textContent).toBe(t('convo.relationRequest'));
    expect(caption?.textContent).toContain(`: ${t(`convo.relation.${state}`)}`);
  },
);

it('reads a visible request but not a mounted request in overscan', async () => {
  const r = await mount(db => {
    db.history.lead = Array.from({ length: 32 }, (_, i) => ({ node_id: `duty-${i}`, kind: 'user', excerpt: `Request ${i}`,
      provenance: { message: { expect_reply: true } } }));
    for (const id of ['duty-27', 'duty-30']) db.messages[id] = {
      message_id: id, thread_id: 'lead', delivery_status: 'applied', expect_reply: true, reply: { state: 'pending' },
    };
  }, 'lead', { rows: 32, height: 216 });
  const caption = (id: string) => r.host.querySelector(`[data-node="${id}"] [data-message-relation="request"]`);
  const t = r.model.t.value;
  expect(caption('duty-30')?.textContent).toBe(`${t('convo.relationRequest')}: ${t('convo.relation.pending')}`);
  expect(caption('duty-27')?.textContent).toBe(t('convo.relationRequest'));
  const reads = r.t.calls('message.get').map(call => call.args);
  expect(reads).toContainEqual({ message_id: 'duty-30' });
  expect(reads).not.toContainEqual({ message_id: 'duty-27' });

  const box = r.host.querySelector<HTMLElement>('.scroll')!;
  await act(async () => {
    box.scrollTop -= 3 * 72;
    box.dispatchEvent(new Event('scroll'));
    await settle(r.t, r.db);
  });
  expect(r.t.calls('message.get').map(call => call.args)).toContainEqual({ message_id: 'duty-27' });
  expect(caption('duty-27')?.textContent).toBe(`${t('convo.relationRequest')}: ${t('convo.relation.pending')}`);
});

describe('Core protocol 43 awaiting_own_ask reply state', () => {
  it('shows a request awaiting its own ask with the Asked back relation caption', async () => {
    const r = await mount(db => {
      db.history.lead = [{ node_id: 'duty', kind: 'user', excerpt: 'Please review the release notes',
        provenance: { sender: { kind: 'model', thread_id: 'child' }, message: { expect_reply: true, reply_state: 'awaiting_own_ask' } } }];
    });
    const relation = r.host.querySelector('[data-message-relation="request"]');
    expect(relation?.textContent).toBe(`${r.model.t.value('convo.relationRequest')}: ${r.model.t.value('convo.relation.awaiting_own_ask')}`);
  });

  it('keeps a held receipt on the request as marker-only History changes', async () => {
    const receipt = { message_id: 'duty', thread_id: 'lead', delivery_status: 'applied', expect_reply: true };
    const r = await mount(db => {
      db.history.lead = [
        { node_id: 'duty', kind: 'user', excerpt: 'Please review the first draft', provenance: { message: { expect_reply: true } } },
        { node_id: 'ordinary', kind: 'user', excerpt: 'Ordinary text' },
        { node_id: 'withdrawn', kind: 'user', excerpt: 'Withdrawn ask', provenance: { message: { expect_reply: true, reply_state: 'cancelled' } } },
      ];
      db.messages.duty = { ...receipt, reply: { state: 'pending' } };
      const answer = db.answer.bind(db);
      db.answer = call => {
        const args = call.args as { message_id?: string; source_thread_id?: string };
        if (call.command === 'message.get' && args.message_id === 'duty' && args.source_thread_id !== undefined) {
          return { ok: true, result: { source: 'Please review' } };
        }
        return answer(call);
      };
      db.bodies['saved-reply'] = 'Exact saved reply body';
    });
    const requests = new Set(['duty', 'ordinary', 'withdrawn']);
    const receiptCalls = () => r.t.calls('message.get').filter(call => requests.has((call.args as { message_id: string }).message_id));
    const gets = () => receiptCalls().map(call => call.args);
    const hint = async (thread: string) => act(async () => {
      r.t.push({ t: 'changed', config_changed: false, thread_ids: [thread], list: false });
      await settle(r.t, r.db);
    });
    const exact = { message_id: 'duty' };
    expect(gets()).toEqual([exact]);
    expect(r.host.textContent).toContain(r.model.t.value('convo.relation.pending'));
    expect(r.host.textContent).toContain(r.model.t.value('convo.relation.cancelled'));
    expect(r.host.querySelector('[data-message-relation="request"] summary')).toBeNull();
    r.db.messages.duty = { ...receipt, reply: { state: 'replied', node_id: 'saved-reply' } };
    await hint('unrelated');
    expect(gets()).toEqual([exact]);
    const onCall = r.t.onCall;
    r.t.onCall = call => {
      onCall?.(call);
      if (call.command === 'message.get') r.db.answered.add(call.id);
    };
    await hint('lead');
    expect(gets()).toEqual([exact, exact]);
    expect(r.host.querySelector('[data-node="duty"] .message-markdown')?.textContent).toContain('Please review the first draft');
    r.db.history.lead = r.db.history.lead!.map(row => row.node_id === 'duty' ? { ...row, excerpt: 'Please review the revised draft', provenance: { message: { expect_reply: true } } } : row);
    r.db.historyRevisions.lead = (r.db.historyRevisions.lead ?? 1) + 1;
    await hint('lead');
    expect(r.host.querySelector('[data-node="duty"] .message-markdown')?.textContent).toContain('Please review the revised draft');
    expect(gets()).toEqual([exact, exact]);
    const t = r.model.t.value;
    expect(r.host.querySelector('[data-node="duty"] [data-message-relation="request"]')?.textContent)
      .toBe(`${t('convo.relationRequest')}: ${t('convo.relation.pending')}`);
    const held = receiptCalls()[1]!;
    r.t.onCall = onCall;
    await act(async () => { r.t.ok(held.id, r.db.messages.duty); await settle(r.t, r.db); });
    const relation = r.host.querySelector('[data-message-relation="request"]')!;
    expect(relation.textContent).toContain(r.model.t.value('convo.relation.replied'));
    const detail = relation.querySelector('details')!;
    expect(detail.querySelector('summary')?.textContent).toBe(r.model.t.value('convo.viewReply'));
    const readsReply = () => r.t.calls('history.read').some(c => (c.args as { node_id?: string }).node_id === 'saved-reply');
    expect(readsReply()).toBe(false);
    await act(async () => { detail.open = true; detail.dispatchEvent(new Event('toggle')); });
    expect(readsReply()).toBe(true);
    await act(async () => { await settle(r.t, r.db); });
    expect(r.host.querySelector('[data-message-relation="request"] details')?.textContent).toContain('Exact saved reply body');
    await hint('lead');
    expect(gets()).toEqual([exact, exact]);

    await act(async () => { r.model.showView('inbox'); await settle(r.t, r.db); });
    await act(async () => { r.model.openThread('lead'); await settle(r.t, r.db); });
    await act(async () => { await settle(r.t, r.db); });
    const reopened = r.host.querySelector('[data-message-relation="request"]');
    expect(reopened?.textContent).toContain(r.model.t.value('convo.relation.replied'));
    expect(reopened?.querySelector('summary')?.textContent).toBe(r.model.t.value('convo.viewReply'));
    expect(gets()).toEqual([exact, exact]);
  });

  it('finishes the receipt pass before consuming hints received while a read is held', async () => {
    const ids = ['first', 'second'];
    const r = await mount(db => {
      db.history.lead = ids.map(node_id => ({ node_id, kind: 'user', excerpt: node_id,
        provenance: { message: { expect_reply: true, reply_state: 'pending' } } }));
      for (const message_id of ids) db.messages[message_id] = {
        message_id, thread_id: 'lead', delivery_status: 'applied', expect_reply: true, reply: { state: 'pending' },
      };
    });
    const hint = async () => act(async () => {
      r.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
      await settle(r.t, r.db);
    });
    const relation = (id: string) => [...r.host.querySelectorAll('.msg')]
      .find(row => row.querySelector('.message-markdown')?.textContent?.replace(/\s+/g, ' ').trim() === id)
      ?.querySelector('[data-message-relation="request"]');
    const held: { callId: number; messageId: string }[] = [];
    const onCall = r.t.onCall;
    r.t.onCall = call => {
      onCall?.(call);
      if (call.command !== 'message.get') return;
      held.push({ callId: call.id, messageId: (call.args as { message_id: string }).message_id });
      r.db.answered.add(call.id);
    };
    try {
      await hint();
      expect(held).toHaveLength(1);
      const first = held[0]!.messageId;
      expect(ids).toContain(first);
      const other = ids.find(id => id !== first)!;
      r.db.messages[other] = { ...r.db.messages[other], reply: { state: 'replied', node_id: 'saved-reply' } };
      // Keep the hint stream active at each gate. The bound is only a test watchdog.
      for (let gate = 0; gate < 4 && !relation(other)?.querySelector('summary'); gate++) {
        await hint();
        expect(held).toHaveLength(1);
        const read = held.shift()!;
        expect(ids).toContain(read.messageId);
        await act(async () => { r.t.ok(read.callId, r.db.messages[read.messageId]); await settle(r.t, r.db); });
        expect(held.length).toBeLessThanOrEqual(1);
      }
      expect(relation(other)?.querySelector('summary')?.textContent).toBe(r.model.t.value('convo.viewReply'));
      expect(relation(first)?.textContent).toContain(r.model.t.value('convo.relation.pending'));
      expect(relation(first)?.querySelector('summary')).toBeNull();
    } finally {
      r.t.onCall = onCall;
    }
  });

  it('shows terminal History over a cached pending receipt and stops observing it', async () => {
    const pending = { node_id: 'duty', kind: 'user', excerpt: 'Review',
      provenance: { message: { expect_reply: true, reply_state: 'pending' } } };
    const r = await mount(db => {
      db.history.lead = [pending];
      db.messages.duty = { message_id: 'duty', thread_id: 'lead', delivery_status: 'applied',
        expect_reply: true, reply: { state: 'pending' } };
    });
    const relation = () => r.host.querySelector('[data-message-relation="request"]');
    expect(relation()?.textContent).toContain(r.model.t.value('convo.relation.pending'));
    r.db.history.lead = [{ ...pending,
      provenance: { message: { expect_reply: true, reply_state: 'replied', reply_node_id: 'saved-reply' } } }];
    await act(async () => {
      r.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
      await settle(r.t, r.db);
    });
    expect(relation()?.querySelector('summary')?.textContent).toBe(r.model.t.value('convo.viewReply'));
    const afterAccepted = r.t.calls('message.get').map(call => call.args);
    expect(afterAccepted).toContainEqual({ message_id: 'duty' });
    await act(async () => {
      r.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
      await settle(r.t, r.db);
    });
    expect(r.t.calls('message.get').map(call => call.args)).toEqual(afterAccepted);
  });

  it('counts an owed duty held by an own ask as open and captions only the duty Core lists', async () => {
    const r = await mount(db => {
      db.threads = { lead: summary('lead'), child: { ...summary('child'), title: 'Child Thread' } };
      db.details.lead = details('lead', { pending_replies: { owed_by: { count: 2, exact: true }, asked_by: { count: 0, exact: true },
        awaiting_own_ask: [{ message_id: 'held', blocking_message_id: 'question' }] } });
      db.replies = [pendingReply('held', 'child', { kind: 'thread', thread_id: 'lead' }, 'Held duty'),
        pendingReply('plain', 'child', { kind: 'thread', thread_id: 'lead' }, 'Plain duty')];
    });
    const tab = r.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!;
    expect(tab.querySelector('.panel-tab-count')?.textContent).toBe('2+'); // for-you is not yet confirmed complete
    await act(async () => { tab.click(); await settle(r.t, r.db); });
    const caption = r.model.t.value('convo.relation.awaiting_own_ask');
    expect(r.host.querySelector('[data-panel-row-id="held"]')?.textContent).toContain(caption);
    expect(r.host.querySelector('[data-panel-row-id="plain"]')?.textContent).not.toContain(caption);
  });
});
