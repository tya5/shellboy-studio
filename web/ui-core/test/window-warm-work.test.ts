import { expect, it } from 'vitest';
import { fixtureModel } from "./window-fixture";
import { settle } from "./fixture";

it('keeps a held end when a parked conversation reopens before Work arrives', async () => {
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', configure(db) {
    db.history.lead = [{node_id: 'answer', kind: 'assistant_response', provenance: {turn_id: 'ended'}}];
    db.historyEndedTurns.lead = ['ended'];
    db.work.lead = [{kind: 'turn', id: 'ended', turn_id: 'ended', thread_id: 'lead', state: 'running'}];
  } });
  try {
    const reader = () => f.model.longReader.peek()!;
    const working = () => reader().acceptedView.peek().displayPlan?.entries.some(({item}) =>
      item.classification?.id === 'liveActivity' && 'turnId' in item.source && item.source.turnId === 'ended');
    expect(working()).toBe(false);
    f.db.historyEndedTurns.lead = [];
    f.db.history.lead = [{node_id: 'parked', kind: 'user', excerpt: 'Park here'}];
    f.db.historyRevisions.lead = (reader().acceptedView.peek().revision ?? 0) + 1;
    const hint = () => f.t.push({t: 'changed', thread_ids: ['lead'], list: false, config_changed: false});
    hint();
    await settle(f.t, f.db);
    expect(working()).toBe(false);
    reader().view(0, 40, false);

    // A hint invalidates the old Work read. Keep the replacement in flight
    // while leaving the conversation, so reopening has a saved viewport but no Work page.
    const track = f.t.onCall;
    f.t.onCall = call => {
      track?.(call);
      if (call.command === 'status' && (call.args as {thread_id?: string}).thread_id === 'lead') f.db.answered.add(call.id);
    };
    hint();
    await settle(f.t, f.db);
    f.model.openThread('child');
    await settle(f.t, f.db);
    const mark = f.t.calls('status').length;
    f.model.openThread('lead');
    await settle(f.t, f.db);
    expect(reader().following.peek()).toBe(false);
    expect(reader().acceptedView.peek().rows.some(row => row.node_id === 'parked')).toBe(true);
    expect(f.model.handle.peek()?.work.peek().value).toBeUndefined();
    const [pending] = f.t.calls('status').slice(mark).filter(call => (call.args as {thread_id?: string}).thread_id === 'lead');
    expect(pending).toBeDefined();
    const page = f.db.answer(pending!);
    if (!page.ok) throw new Error('expected a Work page');
    f.t.onCall = track;
    f.t.ok(pending!.id, page.result);
    await settle(f.t, f.db);
    expect(f.model.handle.peek()?.work.peek().value?.items).toContainEqual(expect.objectContaining({turn_id: 'ended', state: 'running'}));
    expect(working()).toBe(false);
    const running = f.db.work.lead!;
    f.db.work.lead = [];
    hint();
    await settle(f.t, f.db);
    f.db.work.lead = running;
    hint();
    await settle(f.t, f.db);
    expect(working()).toBe(true);
  } finally { f.model.dispose(); f.data.stop(); }
});
