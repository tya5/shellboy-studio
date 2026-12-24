// @vitest-environment happy-dom
// A delegated (agent) Turn, tool steps first and then reply text (#529). The fake owner replays a
// real Core #670 run: each tool step is a saved row with a fresh revision; the grant-time reply
// ends as the first tool row; the text after the tools gets a fresh reply ID in the same attempt,
// announced by a Thread change and placed by `history.window`.
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { render } from '../../../test/mounted-render';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { summary, details, settle } from '../../../data/test/harness';
import { canonicalAttemptId } from '../../../data/test/work-fixture';
import type { HistoryItem, HistoryWindowArgs } from '../../../data/src/protocol';
import type { DesignContext } from '../../../ui-core/src';
import { loadPrefs } from '../../../ui-core/src/prefs';
import { DESIGNS } from '../../registry';
import { App } from '../screens/App';

type Position = { revision: number; ordinal: number };

it('shows a delegated Turn live: no read error, no Accepted, tools grow in place, the reply streams before the Turn ends', async () => {
  const thread = 'delegated', ask = 'ask-node', attempt = canonicalAttemptId(529);
  const granted = '00000000-0000-4000-8000-000000000529', reply = '00000000-0000-4000-8000-000000000530';
  const owner: { live?: { reply_id: string; position: Position }; saved: Map<string, Position> } = { saved: new Map() };
  let sequence = 0;
  const host = document.createElement('div'); document.body.append(host);
  const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement'], route: 'analytics', configure(db) {
    db.threads = { [thread]: summary(thread) };
    db.details[thread] = details(thread, { run_id: 'run', turn_id: 'turn' });
    db.work[thread] = [{ kind: 'turn', id: 'turn', thread_id: thread, run_id: 'run', state: 'running' },
      { kind: 'message', id: ask, message_id: ask, thread_id: thread, state: 'accepted' }];
    const answer = db.answer.bind(db);
    db.answer = call => {
      const result = answer(call);
      if (call.command !== 'history.window' || !result.ok) return result;
      const asked = (call.args as HistoryWindowArgs).terminal_reply_id, saved = asked ? owner.saved.get(asked) : undefined;
      return { ok: true, result: { ...result.result as object, placement: { instance_id: 'i1', read_sequence: ++sequence, outstanding_inputs: [],
        ...(owner.live ? { live: owner.live } : {}), ...(asked && saved ? { terminal: { reply_id: asked, state: 'saved', position: saved } } : {}) } } };
    };
  } });
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS)), updatePrefs: () => {}, designs: DESIGNS, submitToken: async () => false };
  const user: HistoryItem = { node_id: ask, kind: 'user', provenance: { sender: { kind: 'human' } },
    items: [{ kind: 'text', item_identity: 'ask', text: 'Do the task with tools.', text_complete: true }] };
  const tool = (node: string, call: string): HistoryItem[] => [
    { node_id: node, kind: 'assistant_response', provenance: { attempt_id: attempt }, items: [{ kind: 'tool_call', item_identity: call, execution_ids: [],
      descriptor: { call_id: call, call_id_state: 'available', name: 'fixture', name_state: 'available' }, detail_availability: 'unavailable' }] },
    { node_id: `${node}-result`, kind: 'tool_result', items: [{ kind: 'tool_result', item_identity: `${call}-result`, execution_ids: [],
      descriptor: { call_id: call, call_id_state: 'available', name_state: 'not_applicable' }, detail_availability: 'unavailable' }] },
  ];
  const saved = (revision: number, items: HistoryItem[]) => { f.db.history[thread] = items; f.db.historyRevisions[thread] = revision; };
  const changed = async () => { f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false }); await settle(f.t, f.db); };
  const live = async (replyId: string, offset: number, text: string) => {
    f.t.push({ t: 'live', thread_id: thread, attempt_id: attempt, reply_id: replyId, gap: false, deltas: text ? [{ offset, reasoning: false, text }] : [] });
    await settle(f.t, f.db);
  };
  const row = (id: string) => host.querySelector(`[data-node="${id}"]`);
  const group = () => host.querySelector<HTMLDetailsElement>('[data-work-group]');
  const shown = (what: string, ready: () => boolean) => expect(ready(), what).toBe(true);
  // Samples: never a read-error banner or an Accepted row; no shown row is ever removed.
  const removed: string[] = [];
  const watch = new MutationObserver(records => {
    for (const record of records) for (const node of record.removedNodes) {
      if (node instanceof Element) for (const element of [node, ...node.querySelectorAll('[data-node]')]) {
        const key = element.getAttribute('data-node'); if (key) removed.push(key);
      }
    }
  });
  const sample = () => {
    expect(host.querySelector('[data-window-diagnostic]')).toBeNull();
    expect(host.querySelector('[data-canonical-queued]')).toBeNull();
    expect(removed).toEqual([]);
  };
  try {
    // Grant: the input is on the path and a reply is reserved at this revision.
    saved(1, [user]); owner.live = { reply_id: granted, position: { revision: 1, ordinal: 1 } };
    await act(async () => { f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context} />, host); await settle(f.t, f.db); });
    shown('the input row', () => !!row(ask));
    watch.observe(host, { subtree: true, childList: true });
    await act(async () => { await live(granted, 0, ''); });
    sample();
    // First tool step: the unused grant reply becomes the tool row; the input is applied.
    owner.live = undefined; owner.saved.set(granted, { revision: 3, ordinal: 1 });
    f.db.work[thread] = [{ kind: 'turn', id: 'turn', thread_id: thread, run_id: 'run', state: 'running' }];
    saved(3, [user, ...tool(granted, 'call-1')]);
    await act(changed);
    shown('the tool group at the first tool step', () => !!group());
    const first = group()!;
    await act(async () => { first.open = true; first.dispatchEvent(new Event('toggle')); await settle(f.t, f.db); });
    shown('the first tool row', () => !!row(granted));
    sample();
    // Second tool step: the same group grows in place.
    saved(5, [user, ...tool(granted, 'call-1'), ...tool('step-2', 'call-2')]);
    await act(changed);
    shown('the second tool row', () => !!row('step-2'));
    expect(group()).toBe(first);
    sample();
    // Text after the tools: a fresh reply of the same attempt, announced and placed at this revision.
    owner.live = { reply_id: reply, position: { revision: 5, ordinal: 5 } };
    await act(changed);
    await act(async () => { await live(reply, 0, 'Final '); await live(reply, 6, 'answer'); });
    shown('the reply text while it streams', () => !!row(reply)?.textContent?.includes('Final answer'));
    const streaming = row(reply);
    expect(streaming?.querySelector('[data-live-overlay]')).not.toBeNull();
    sample();
    // Turn end: the saved reply replaces the streamed one in place.
    owner.live = undefined; owner.saved.set(reply, { revision: 6, ordinal: 5 }); f.db.work[thread] = [];
    saved(6, [user, ...tool(granted, 'call-1'), ...tool('step-2', 'call-2'),
      { node_id: reply, kind: 'assistant_response', provenance: { attempt_id: attempt }, items: [{ kind: 'text', item_identity: 'reply', text: 'Final answer after tools.', text_complete: true }] }]);
    await act(changed);
    shown('the saved reply', () => !!row(reply)?.textContent?.includes('after tools.') && !row(reply)?.querySelector('[data-live-overlay]'));
    expect(row(reply)).toBe(streaming);
    expect(group()).toBe(first);
    sample();
  } finally { watch.disconnect(); await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); }
});
