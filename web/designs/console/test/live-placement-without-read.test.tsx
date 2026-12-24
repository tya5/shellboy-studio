// @vitest-environment happy-dom
// Live reply placement from the declaration frame (#538, pairs Core #723). At the reservation
// commit Core publishes the reply's placement on the `live` declaration frame (reply_id and
// position at the selected-path revision) and a Thread change. That change carries no History
// image and no `history_revision`, because no saved node changed (Core omits the revision when it
// did not move), so the bridge reports the Thread in `history_unchanged`. The window owner places
// the live reply from the frame: no history.window read between the reservation and the first
// text. The fake owner replays the facts of a native Turn and of a delegated tool-then-text Turn
// (Core #670 984d1f4: the text after the tools gets a fresh reply in the same attempt).
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { act } from 'preact/test-utils';
import { expect, it } from 'vitest';
import { render } from '../../../test/mounted-render';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { summary, details, settle, flush } from '../../../data/test/harness';
import { canonicalAttemptId } from '../../../data/test/work-fixture';
import type { AttemptId, HistoryItem, HistoryWindowArgs } from '../../../data/src/protocol';
import type { DesignContext } from '../../../ui-core/src';
import { loadPrefs } from '../../../ui-core/src/prefs';
import { DESIGNS } from '../../registry';
import { App } from '../screens/App';

type Position = { revision: number; ordinal: number };

async function mountThread(thread: string, ask: string) {
  const owner: { live?: { reply_id: string; position: Position }; saved: Map<string, Position> } = { saved: new Map() };
  let sequence = 0;
  const host = document.createElement('div'); document.body.append(host);
  const f = await fixtureModel({ capabilities: ['history.window', 'history.window.placement', 'events.history_image'], route: 'analytics', configure(db) {
    db.threads = { [thread]: summary(thread) };
    db.details[thread] = details(thread, { run_id: 'run', turn_id: 'turn' });
    db.work[thread] = [{ kind: 'turn', id: 'turn', thread_id: thread, run_id: 'run', state: 'running' },
      { kind: 'message', id: ask, message_id: ask, thread_id: thread, state: 'accepted' }];
    const answer = db.answer.bind(db);
    db.answer = call => {
      const result = answer(call);
      if (call.command !== 'history.window' || !result.ok) return result;
      const asked = (call.args as HistoryWindowArgs).terminal_reply_id, saved = asked ? owner.saved.get(asked) : undefined;
      return { ok: true, result: { ...result.result as object, change_cursor: `fence-${++sequence}`, placement: { instance_id: 'i1', read_sequence: sequence, outstanding_inputs: [],
        ...(owner.live ? { live: owner.live } : {}), ...(asked && saved ? { terminal: { reply_id: asked, state: 'saved', position: saved } } : {}) } } };
    };
  } });
  const context: DesignContext = { model: f.model, prefs: signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS)), updatePrefs: () => {}, designs: DESIGNS, submitToken: async () => false };
  const removed: string[] = [];
  const watch = new MutationObserver(records => {
    for (const record of records) for (const node of record.removedNodes) {
      if (node instanceof Element) for (const element of [node, ...node.querySelectorAll('[data-node]')]) {
        const key = element.getAttribute('data-node'); if (key) removed.push(key);
      }
    }
  });
  const row = (id: string) => host.querySelector(`[data-node="${id}"]`);
  const reads = () => f.t.calls('history.window').length;
  const saved = (revision: number, items: HistoryItem[]) => { f.db.history[thread] = items; f.db.historyRevisions[thread] = revision; };
  const live = async (attempt: string, replyId: string, position: Position, offset: number, text: string) => {
    f.t.push({ t: 'live', thread_id: thread, attempt_id: attempt, reply_id: replyId, position, gap: false, deltas: text ? [{ offset, reasoning: false, text }] : [] });
    await settle(f.t, f.db);
  };
  /** The reservation commit: a Thread change with no saved node changed, then the declaration. */
  const reserve = async (attempt: string, replyId: string, position: Position) => {
    owner.live = { reply_id: replyId, position };
    f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false, history_unchanged: [thread] });
    await live(attempt, replyId, position, 0, '');
  };
  /** A saved node: a History revision the tab has not seen, announced without an image. */
  const changed = async () => { f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false }); await settle(f.t, f.db); };
  const sample = () => {
    expect(host.querySelector('[data-window-diagnostic]')).toBeNull();
    expect(host.querySelector('[data-canonical-queued]')).toBeNull();
    expect(removed).toEqual([]);
  };
  const start = async () => {
    await act(async () => { f.model.applyRoute({ view: 'conversation', threadId: thread }); render(<App context={context} />, host); await settle(f.t, f.db); });
    expect(row(ask), 'the input row').not.toBeNull();
    watch.observe(host, { subtree: true, childList: true });
  };
  const stop = async () => { watch.disconnect(); await act(async () => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); };
  return { f, owner, host, row, reads, saved, live, reserve, changed, sample, start, stop };
}

const userInput = (ask: string, text: string): HistoryItem => ({ node_id: ask, kind: 'user', provenance: { sender: { kind: 'human' } },
  items: [{ kind: 'text', item_identity: 'ask', text, text_complete: true }] });
const answer = (node: string, attempt: AttemptId, text: string): HistoryItem => ({ node_id: node, kind: 'assistant_response', provenance: { attempt_id: attempt },
  items: [{ kind: 'text', item_identity: 'reply', text, text_complete: true }] });

it('places a native Turn reply from its declaration frame with no history.window read before the first text', async () => {
  const thread = 'native', ask = 'ask-node', attempt = canonicalAttemptId(538), reply = '00000000-0000-4000-8000-000000000538';
  const m = await mountThread(thread, ask);
  try {
    m.saved(1, [userInput(ask, 'Say hello.')]);
    await m.start();
    const before = m.reads();
    await act(async () => { await m.reserve(attempt, reply, { revision: 1, ordinal: 1 }); });
    await act(async () => { await m.live(attempt, reply, { revision: 1, ordinal: 1 }, 0, 'Hello '); });
    expect(m.row(reply)?.textContent, 'the first text in place').toContain('Hello');
    expect(m.reads(), 'history.window reads between the reservation and the first text').toBe(before);
    await act(async () => { await m.live(attempt, reply, { revision: 1, ordinal: 1 }, 6, 'world'); });
    const streaming = m.row(reply);
    expect(streaming?.textContent).toContain('Hello world');
    expect(streaming?.querySelector('[data-live-overlay]')).not.toBeNull();
    m.sample();
    // Turn end: the saved reply replaces the streamed one in place.
    m.owner.live = undefined; m.owner.saved.set(reply, { revision: 2, ordinal: 1 }); m.f.db.work[thread] = [];
    m.saved(2, [userInput(ask, 'Say hello.'), answer(reply, attempt, 'Hello world.')]);
    m.f.t.push({ t: 'attempt_end', thread_id: thread, attempt_id: attempt, reply_id: reply, outcome: 'adopted', seq: 40 });
    await act(m.changed);
    expect(m.row(reply)?.textContent).toContain('Hello world.');
    expect(m.row(reply)?.querySelector('[data-live-overlay]')).toBeNull();
    expect(m.row(reply)).toBe(streaming);
    m.sample();
  } finally { await m.stop(); }
});

it('places a delegated reply after tool steps from its declaration frame with no history.window read before the first text', async () => {
  const thread = 'delegated', ask = 'ask-node', attempt = canonicalAttemptId(539);
  const granted = '00000000-0000-4000-8000-000000000539', reply = '00000000-0000-4000-8000-000000000540';
  const tool = (node: string, call: string): HistoryItem[] => [
    { node_id: node, kind: 'assistant_response', provenance: { attempt_id: attempt }, items: [{ kind: 'tool_call', item_identity: call, execution_ids: [],
      descriptor: { call_id: call, call_id_state: 'available', name: 'fixture', name_state: 'available' }, detail_availability: 'unavailable' }] },
    { node_id: `${node}-result`, kind: 'tool_result', items: [{ kind: 'tool_result', item_identity: `${call}-result`, execution_ids: [],
      descriptor: { call_id: call, call_id_state: 'available', name_state: 'not_applicable' }, detail_availability: 'unavailable' }] },
  ];
  const user = userInput(ask, 'Do the task with tools.');
  const m = await mountThread(thread, ask);
  const group = () => m.host.querySelector<HTMLDetailsElement>('[data-work-group]');
  try {
    m.saved(1, [user]);
    await m.start();
    // Grant: a reply is reserved at the input's revision.
    await act(async () => { await m.reserve(attempt, granted, { revision: 1, ordinal: 1 }); });
    m.sample();
    // Tool steps: the unused grant reply becomes the first tool row; each step is a saved revision.
    m.owner.live = undefined; m.owner.saved.set(granted, { revision: 3, ordinal: 1 });
    m.f.db.work[thread] = [{ kind: 'turn', id: 'turn', thread_id: thread, run_id: 'run', state: 'running' }];
    m.saved(3, [user, ...tool(granted, 'call-1')]);
    await act(m.changed);
    expect(group(), 'the tool group at the first tool step').not.toBeNull();
    const first = group()!;
    m.saved(5, [user, ...tool(granted, 'call-1'), ...tool('step-2', 'call-2')]);
    await act(m.changed);
    expect(group()).toBe(first);
    m.sample();
    // Text after the tools: a fresh reply of the same attempt, declared at this revision.
    const before = m.reads();
    await act(async () => { await m.reserve(attempt, reply, { revision: 5, ordinal: 5 }); });
    await act(async () => { await m.live(attempt, reply, { revision: 5, ordinal: 5 }, 0, 'Final '); });
    expect(m.row(reply)?.textContent, 'the first text in place').toContain('Final');
    expect(m.reads(), 'history.window reads between the reservation and the first text').toBe(before);
    await act(async () => { await m.live(attempt, reply, { revision: 5, ordinal: 5 }, 6, 'answer'); });
    const streaming = m.row(reply);
    expect(streaming?.textContent).toContain('Final answer');
    expect(streaming?.querySelector('[data-live-overlay]')).not.toBeNull();
    m.sample();
    // Turn end: the saved reply replaces the streamed one in place.
    m.owner.live = undefined; m.owner.saved.set(reply, { revision: 6, ordinal: 5 }); m.f.db.work[thread] = [];
    m.saved(6, [user, ...tool(granted, 'call-1'), ...tool('step-2', 'call-2'), answer(reply, attempt, 'Final answer after tools.')]);
    m.f.t.push({ t: 'attempt_end', thread_id: thread, attempt_id: attempt, reply_id: reply, outcome: 'adopted', seq: 60 });
    await act(m.changed);
    expect(m.row(reply)?.textContent).toContain('after tools.');
    expect(m.row(reply)?.querySelector('[data-live-overlay]')).toBeNull();
    expect(m.row(reply)).toBe(streaming);
    expect(group()).toBe(first);
    m.sample();
  } finally { await m.stop(); }
});

it('presents a cut received at the declared revision when the declaration frame carries history_unchanged (#554)', async () => {
  // Frames of the hung tail run: a rev-46 cut is in flight while the reservation change
  // (history_unchanged) and the declaration arrive, the deltas follow, then the cut lands.
  // No later frame re-wakes the window, so adopting that cut must present it.
  const thread = 'hung', ask = 'ask-node', own = 'own-node', attempt = canonicalAttemptId(554), reply = '00000000-0000-4000-8000-000000000554';
  const m = await mountThread(thread, ask);
  /** Answer every call except the held History reads, until no other call is left. */
  const answerAllBut = async (held: (call: { command: string }) => boolean) => {
    for (let open = true; open;) {
      open = false;
      for (const call of m.f.t.calls()) {
        if (m.f.db.answered.has(call.id) || held(call)) continue;
        open = true;
        m.f.db.answered.add(call.id);
        const r = m.f.db.answer(call);
        if (r.ok) m.f.t.ok(call.id, r.result); else m.f.t.ownerError(call.id, r.code, r.message ?? r.code, r.details);
      }
      await act(flush);
    }
  };
  const history = (call: { command: string }) => call.command === 'history.window';
  try {
    const earlier = [userInput(ask, 'Earlier ask.'), answer('earlier-answer', canonicalAttemptId(553), 'e2e scroll answer')];
    m.saved(43, earlier);
    await m.start();
    // The accepted input saves the own row at rev 46; its change wakes the window, whose read goes out.
    m.saved(46, [...earlier, userInput(own, 'e2e stream send')]);
    const before = m.reads();
    await act(async () => { m.f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false }); });
    await answerAllBut(history);
    expect(m.reads(), 'the rev-46 read is in flight').toBe(before + 1);
    // The reservation change with history_unchanged and the declaration, then the first delta.
    const position = { revision: 46, ordinal: 3 };
    m.owner.live = { reply_id: reply, position };
    await act(async () => {
      m.f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false, history_unchanged: [thread] });
      m.f.t.push({ t: 'live', thread_id: thread, attempt_id: attempt, reply_id: reply, position, gap: false, deltas: [] });
      m.f.t.push({ t: 'live', thread_id: thread, attempt_id: attempt, reply_id: reply, position, gap: false, deltas: [{ offset: 0, reasoning: false, text: 'e2e stream' }] });
    });
    await answerAllBut(history);
    // The held rev-46 cut (with placement.live) lands; nothing re-wakes the window after it.
    await act(async () => { await settle(m.f.t, m.f.db); });
    expect(m.row(own)?.textContent, 'the own row').toContain('e2e stream send');
    expect(m.row(reply)?.textContent, 'the Writing reply').toContain('e2e stream');
    m.sample();
  } finally { await m.stop(); }
});

// Fallbacks (#562): a case the declaration frame does not settle keeps exactly one bounded re-read,
// and the reply the tab already shows stays in place through it.
async function declared(m: Awaited<ReturnType<typeof mountThread>>, attempt: string, reply: string) {
  await act(async () => { await m.reserve(attempt, reply, { revision: 1, ordinal: 1 }); });
  await act(async () => { await m.live(attempt, reply, { revision: 1, ordinal: 1 }, 0, 'Hello '); });
  const shown = m.row(reply);
  expect(shown?.textContent, 'the reply placed from the declaration').toContain('Hello');
  return shown;
}

it('keeps exactly one re-read when the placement is superseded', async () => {
  const thread = 'superseded', ask = 'ask-node', attempt = canonicalAttemptId(562), reply = '00000000-0000-4000-8000-000000000562';
  const m = await mountThread(thread, ask);
  try {
    m.saved(1, [userInput(ask, 'Say hello.')]);
    await m.start();
    const shown = await declared(m, attempt, reply);
    const before = m.reads();
    m.f.t.push({ t: 'live', thread_id: thread, attempt_id: attempt, reply_id: reply, position_superseded: true, gap: false, deltas: [] });
    await act(async () => { await settle(m.f.t, m.f.db); });
    expect(m.reads() - before, 'history.window reads after position_superseded').toBe(1);
    expect(m.row(reply)).toBe(shown);
    m.sample();
  } finally { await m.stop(); }
});

it('keeps exactly one re-read when a saved node moves the revision after the declaration', async () => {
  const thread = 'moved', ask = 'ask-node', attempt = canonicalAttemptId(563), reply = '00000000-0000-4000-8000-000000000563';
  const m = await mountThread(thread, ask);
  try {
    m.saved(1, [userInput(ask, 'Say hello.')]);
    await m.start();
    const shown = await declared(m, attempt, reply);
    const before = m.reads();
    // A saved node: the Changed carries a revision the cut does not have, so it is not history_unchanged.
    m.owner.live = { reply_id: reply, position: { revision: 2, ordinal: 2 } };
    m.saved(2, [userInput(ask, 'Say hello.'), userInput('side-node', 'A second ask.')]);
    await act(m.changed);
    expect(m.reads() - before, 'history.window reads for the moved revision').toBe(1);
    expect(m.row(reply)).toBe(shown);
    m.sample();
  } finally { await m.stop(); }
});

it('keeps exactly one re-read when text arrives after a gap with no declared position', async () => {
  const thread = 'gap', ask = 'ask-node', attempt = canonicalAttemptId(564), reply = '00000000-0000-4000-8000-000000000564';
  const m = await mountThread(thread, ask);
  try {
    m.saved(1, [userInput(ask, 'Say hello.')]);
    await m.start();
    const before = m.reads();
    // The declaration was lost (a gap): the change is not history_unchanged and the frame has no position.
    m.owner.live = { reply_id: reply, position: { revision: 1, ordinal: 1 } };
    m.f.t.push({ t: 'changed', thread_ids: [thread], config_changed: false, list: false });
    m.f.t.push({ t: 'live', thread_id: thread, attempt_id: attempt, reply_id: reply, gap: true, deltas: [{ offset: 40, reasoning: false, text: 'tail' }] });
    await act(async () => { await settle(m.f.t, m.f.db); });
    expect(m.reads() - before, 'history.window reads after the gap').toBe(1);
    expect(m.row(reply)?.textContent, 'the reply placed by that read').toContain('tail');
    m.sample();
  } finally { await m.stop(); }
});
