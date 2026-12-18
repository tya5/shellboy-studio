// Studio issue 571 mock: a delegated (claude-code) Thread with three tool steps, each with a tool_result.
// before = the product as is on the real history.window item shape (descriptor only, no execution link).
// after  = runner-only: the same delegated facts (arguments' description / main argument, tool_result output)
//          placed into the slots the native shell row already reads, so the existing row and detail render them.
import { signal } from '@preact/signals-core';
import '@preact/signals';
import { mount } from '/designs/console';
import { DESIGNS } from '/designs/registry';
import { loadPrefs } from '/ui-core/src';
import { fixtureModel } from '/ui-core/test/fixture';
import { summary, details, respondAsOwner } from '/data/test/harness';
const q = new URLSearchParams(location.search);
const lang = 'ja';
const scene = q.get('scene') ?? 'rows';
const phase = q.get('phase') ?? 'before';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const text = (t: string, i: string) => ({ kind: 'text', item_identity: i, text: t, text_complete: true });

// The saved payloads, as #571 describes them (assistant_response output[] function_call; tool_result output).
const steps = [
  { call: 'toolu_01', name: 'Bash', args: { command: 'grep -n "detailPolicy" web/ui-core/src/work-element-display.ts', description: 'Find detail policy uses' },
    output: '9:  readonly detailPolicy: "none" | "unavailable" | "actual-safe-typed" | "existing-shell-output";\n51:  let state: WorkElementDisplay["state"] = facts.publicState ? { source: "wire", value: facts.publicState } : null, detail: WorkElementDisplay["detailPolicy"] = "unavailable";\n69:        detail = "existing-shell-output";' },
  { call: 'toolu_02', name: 'Bash', args: { command: 'git log --oneline -3' },
    output: '036f25dec1 Bound test waits only by one shared hang guard; drop wall-clock claims (#565)\n9b1c2d3e4f Keep the Thread list order stable under filters\n5a6b7c8d9e Show child questions in place' },
  { call: 'toolu_03', name: 'Read', args: { file_path: '/work/shellboy-studio/web/ui-core/src/status.ts' },
    output: '     1\timport type { ActivityStatus } from "../../data/src/protocol";\n     2\t\n     3\texport type ShellStatusKey = "running" | "completed" | "failed" | "stopped";' },
];
const main = (a: Record<string, string>) => a.command ?? a.file_path ?? a.pattern ?? a.url;
const nodes: any[] = [
  { node_id: 'u1', kind: 'user', provenance: { sender: { kind: 'human' } }, items: [text('work-element-display の detailPolicy の使われ方を調べて', 'u1-0')] },
];
for (const s of steps) {
  const linked = phase === 'after';
  // after: the projection's delegated slot, filled from arguments (description, else main argument); no exit code.
  const execution = linked ? [{ execution_id: s.call, ...(s.args.description ? { description: s.args.description } : {}), command_excerpt: main(s.args), state: 'exited', exit_code: 0 }] : undefined;
  const item = (kind: 'tool_call' | 'tool_result') => ({ kind, item_identity: `${s.call}-${kind}`, execution_ids: linked ? [s.call] : [],
    descriptor: kind === 'tool_call' ? { call_id: s.call, call_id_state: 'available', name: s.name, name_state: 'available' } : { call_id: s.call, call_id_state: 'available', name_state: 'not_applicable' },
    detail_availability: linked ? 'execution_linked' : 'unavailable' });
  nodes.push({ node_id: `a-${s.call}`, kind: 'assistant_response', items: [item('tool_call')], ...(execution ? { executions: execution, execution_count: 1 } : {}) });
  nodes.push({ node_id: `r-${s.call}`, kind: 'tool_result', items: [item('tool_result')], ...(execution ? { executions: execution, execution_count: 1 } : {}) });
}
nodes.push({ node_id: 'a-end', kind: 'assistant_response', items: [text('detailPolicy は 3 か所で使われています。', 'a-end-0')] });

const f: any = await fixtureModel({ route: 'conversation', threadId: 'agent', capabilities: ['history.window'], lang, realPending: true, configure(db: any) {
  db.history.agent = nodes;
  db.work.agent = []; db.historyRevisions.agent = 1;
  db.threads = { agent: summary('agent', { title: 'claude-code 調査' }) };
  for (const id of Object.keys(db.threads)) db.details[id] = details(id);
  // after: the detail body is the saved tool_result output for the same call_id (the mock serves it on the existing output read).
  if (phase === 'after') for (const s of steps) db.outputs[s.call] = s.output;
} });
const { model, t } = f;
respondAsOwner(t, f.db, (call: any) => call.command !== 'message.send');
const prefs = signal({ ...loadPrefs({ read: () => null, write: () => {} }, DESIGNS), lang, ...(q.get('mode') ? { theme: q.get('mode') } : {}) });
const setPrefs = (change: any) => { prefs.value = { ...prefs.value, ...change }; };
const rows = () => [...document.querySelectorAll('.work-element-row')] as HTMLElement[];
(window as any).witness = {
  ready() { return !!document.body.textContent?.includes('3 か所'); },
  async setup() {
    // Open the Work group so the rows show.
    for (const d of document.querySelectorAll('details.step-group')) if (!(d as HTMLDetailsElement).open) (d.querySelector('summary') as HTMLElement)?.click();
    await sleep(500);
    if (scene === 'detail') {
      const first = rows()[0];
      const summaryEl = first?.matches('details') ? first.querySelector('summary') as HTMLElement : null;
      summaryEl?.click();
      await sleep(1200);
      first?.scrollIntoView({ block: 'start' });
    }
    await sleep(600);
    if (phase === 'after') (window as any).witness.relabel();
    (document.activeElement as HTMLElement | null)?.blur?.();
    return `rows=${rows().length} policies=${rows().map(r => r.getAttribute('data-detail-policy')).join(',')}`;
  },
  measure() { return null; },
  // Runner-only: the native fallback word (shell summary) stands where the delegated row shows its tool name.
  relabel() { const word = model.t.value('output.shellSummary'); let n = 0;
    rows().forEach((r, i) => { const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT); for (let x; (x = w.nextNode());) if (x.nodeValue === word) { x.nodeValue = steps[i]?.name ?? word; n++; } });
    return n; },
  facts() { return rows().map(r => (r.querySelector('summary') ?? r).textContent?.replace(/\s+/g, ' ').trim()); },
};
document.documentElement.dataset.ds = q.get('mode') ?? 'console';
mount(document.querySelector('#app')!, { model, designs: DESIGNS, prefs, setPrefs, submitToken: async () => false } as any);
