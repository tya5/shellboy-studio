import { render } from 'preact';
import type { WindowAcceptedSnapshot } from '../../../../ui-core/src/window';
import type { HistoryItem } from '../../../../data/src/protocol';
import { respondAsOwner } from '../../../../data/test/harness';
import { fixtureModel } from '../../../../ui-core/test/fixture';
import { SavedWindowContent } from '../../screens/Conversation';
import { WindowedScroll } from '../../screens/WindowedScroll';
import { SchedulerContext } from '../../system/scheduler-context';
import { browserScheduler } from '../../../../ui-core/browser-scheduler';
import '../../system/tokens/console.css';
import '../../system/components.css';
import '../../system/layout.css';

const params = new URLSearchParams(location.search);
const mode = params.get('mode');
const narrow = params.get('width') === '390';
const groupOrdinal = mode === 'keyed' ? 49 : mode === 'above' ? (narrow ? 61 : 49) : (narrow ? 65 : 57);
const prose = (id: string, excerpt: string, kind: 'user' | 'assistant_response' = 'assistant_response'): HistoryItem =>
  ({ node_id: id, kind, excerpt });
const tool = (id: string, count: number): HistoryItem => ({
  kind: 'assistant_response', node_id: id,
  items: Array.from({ length: count }, (_, i) => ({ kind: 'tool_call', item_identity: `${id}-${i}`, execution_ids: [`${id}-${i}`] })),
  executions: Array.from({ length: count }, (_, i) => ({ execution_id: `${id}-${i}`, kind: 'shell', state: 'completed' })),
});
const nodes = Array.from({ length: mode === 'keyed' ? 62 : 70 }, (_, i) => prose(`row-${i}`,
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
const win = f.model.binding.peek()?.longReader.peek()!;
respondAsOwner(f.t, f.db);
let waiting: { id: string; revision: number; committed: () => void } | undefined;
function viewportCommitted(snapshot: WindowAcceptedSnapshot) {
  const receipt = waiting;
  if (receipt && snapshot.revision === receipt.revision && snapshot.rows.some(row => row.node_id === receipt.id)) {
    waiting = undefined;
    receipt.committed();
  }
}
// Every frame the scroller schedules, counted for the idle check (Studio 592); the browser still runs them.
// `outstanding` is the frames scheduled and neither run nor cancelled yet.
const scrollerFrames = { scheduled: 0, outstanding: 0 };
const countingScheduler = { ...browserScheduler, frame: (callback: (timestamp: number) => void) => {
  let open = true;
  const close = () => { if (open) { open = false; scrollerFrames.outstanding--; } };
  scrollerFrames.scheduled++;
  scrollerFrames.outstanding++;
  const cancel = browserScheduler.frame(timestamp => { close(); callback(timestamp); });
  return () => { close(); cancel(); };
} };
render(<main class="convo" style="height:100dvh"><SchedulerContext.Provider value={countingScheduler}>
  <WindowedScroll model={f.model} win={win} onViewportCommitted={viewportCommitted}
    renderAcceptedView={snapshot => <SavedWindowContent model={f.model} binding={f.model.binding.value} snapshot={snapshot} />} />
</SchedulerContext.Provider></main>, document.body);
Object.assign(window, { scrollerFrames });
Object.assign(window, { appendAnchorFixture: async (index: number) => {
  if (!index && mode !== 'tail') {
    const group = tool('group', mode === 'keyed' ? 1 : 29);
    // History expands the reasoning preceding the existing tool in the same Work group.
    nodes[groupOrdinal] = mode === 'keyed' ? { ...group, items: [
      ...Array.from({length: 80}, (_, i) => ({kind: 'reasoning_unavailable' as const, item_identity: `reasoning-${i}`})),
      ...group.items!,
    ] } : group;
  }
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
