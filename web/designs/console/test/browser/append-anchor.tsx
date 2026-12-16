import { render } from 'preact';
import type { HistoryItem } from '../../../../data/src/protocol';
import { flush, respondAsOwner } from '../../../../data/test/harness';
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
render(<main class="convo" style="height:100dvh"><WindowedScroll model={f.model} win={win}
  renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot} />} /></main>, document.body);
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
  f.db.answered.add(call.id);
  f.t.ok(call.id, reply.result);
  await flush();
  const accepted = win.acceptedView.peek();
  if (accepted.revision !== revision || !accepted.rows.some(row => row.node_id === id))
    throw Error(`History append ${id} was not accepted`);
  return true;
} });
