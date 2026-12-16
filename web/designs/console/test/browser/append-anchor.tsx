import { render } from 'preact';
import { useLayoutEffect } from 'preact/hooks';
import type { WindowAcceptedSnapshot } from '../../../../ui-core/src/window';
import type { HistoryItem } from '../../../../data/src/protocol';
import { respondAsOwner } from '../../../../data/test/harness';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { SavedWindowContent } from '../../screens/Conversation';
import { WindowedScroll } from '../../screens/WindowedScroll';
import '../../system/tokens/console.css';
import '../../system/components.css';
import '../../system/layout.css';

const params = new URLSearchParams(location.search);
const mode = params.get('mode');
const narrow = params.get('width') === '390';
const groupOrdinal = mode === 'above' ? (narrow ? 61 : 49) : (narrow ? 65 : 57);
const prose = (id: string, excerpt: string, kind: 'user' | 'assistant_response' = 'assistant_response'): HistoryItem =>
  ({ node_id: id, kind, excerpt });
const tool = (id: string, count: number): HistoryItem => ({
  kind: 'assistant_response', node_id: id,
  items: Array.from({ length: count }, (_, i) => ({ kind: 'tool_call', item_identity: `${id}-${i}`, execution_ids: [`${id}-${i}`] })),
  executions: Array.from({ length: count }, (_, i) => ({ execution_id: `${id}-${i}`, kind: 'shell', state: 'completed' })),
});
const nodes = Array.from({ length: 70 }, (_, i) => prose(`row-${i}`,
  `Row ${i} ` + 'A stable reading line. '.repeat(16 + i % 5 * 10), i % 2 ? 'assistant_response' : 'user'));
if (mode !== 'tail') nodes[groupOrdinal] = tool('group', 1);
const f = await fixtureModel({ route: 'conversation', threadId: 'lead', capabilities: ['history.window', 'history.window.placement'], configure(db) {
  db.history.lead = [...nodes];
  const answer = db.answer.bind(db);
  db.answer = call => {
    const reply = answer(call);
    return call.command === 'history.window' && reply.ok ? { ok: true, result: {
      ...reply.result as object, change_cursor: 'fixture-fence',
      placement: { instance_id: 'i1', read_sequence: call.id, outstanding_inputs: [] },
    } } : reply;
  };
} });
const win = f.model.longReader.peek()!;
respondAsOwner(f.t, f.db);
let waiting: { id: string; revision: number; committed: () => void } | undefined;
function viewportCommitted(snapshot: WindowAcceptedSnapshot) {
  const receipt = waiting;
  if (receipt && snapshot.revision === receipt.revision && snapshot.rows.some(row => row.node_id === receipt.id)) {
    waiting = undefined;
    receipt.committed();
  }
}
function HistoryFixture({ snapshot }: { snapshot: WindowAcceptedSnapshot }) {
  useLayoutEffect(() => {
    if (mode === 'keyed' && snapshot.revision === 2) {
      document.querySelector('.convo')!.setAttribute('data-fixture-gap', '');
    }
  }, [snapshot]);
  return <SavedWindowContent model={f.model} snapshot={snapshot} />;
}
// Remove canonical eligibility only for the keyed case. Insert the test-only
// gap after the cut has captured its anchor, before the enclosing viewport writes.
render(<main class="convo" style="height:100dvh" data-anchor-local={mode === 'keyed' ? '' : undefined}>
  <style>{`.convo[data-fixture-gap] [data-viewport-key][data-node="row-50"] { transform: translateY(16px); }`}</style>
  <WindowedScroll model={f.model} win={win} onViewportCommitted={viewportCommitted}
    renderAcceptedView={snapshot => <HistoryFixture snapshot={snapshot} />} />
</main>, document.body);
Object.assign(window, { appendAnchorFixture: async (index: number) => {
  if (!index && mode !== 'tail') nodes[groupOrdinal] = tool('group', 29);
  const id = `append-${index}`;
  nodes.push(index % 2 ? tool(id, 2) : prose(id, 'A new assistant row. '.repeat(24)));
  f.db.history.lead = [...nodes];
  const revision = f.db.historyRevisions.lead = index + 2;
  const request = f.t.request('history.window', call => {
    const args = call.args as { thread_id?: string; node_id?: string };
    return args.thread_id === 'lead' && args.node_id !== undefined;
  });
  win.changed();
  const call = await request;
  const reply = f.db.answer(call);
  if (!reply.ok) throw Error(`History append ${id} was refused`);
  const committed = new Promise<void>(resolve => { waiting = { id, revision, committed: resolve }; });
  f.db.answered.add(call.id);
  f.t.ok(call.id, reply.result);
  await committed;
} });
