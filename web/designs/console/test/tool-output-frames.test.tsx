// @vitest-environment happy-dom
import { FixtureConversation } from "./mounted-conversation-fixture";
import { retainShellOutput, shellOutputKey } from "../../../ui-core/src/shell-activity";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { respondAsOwner, settle } from "../../../data/test/harness";
import { domPublication } from "../../../test-support/dom-publication";
import { loadPrefs, translator, type DesignContext } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { App } from "../screens/App";
import { StepView } from "../screens/Conversation";
import { signalArrival } from "../../../test-support/signal-arrival";
for (const saved of ["", "Synthetic saved body"]) it(`keeps validated ${saved === "" ? "empty" : "body"} output during held refreshes and unchanged results`, async () => {
  const { model, t, db } = await fixtureModel({ configure(db) { db.outputs["exec-1"] = saved; db.history.lead=[{node_id:"actual-tool",kind:"assistant_response",items:[{kind:"tool_call",item_identity:"call",execution_ids:["exec-1"]}],executions:[{execution_id:"exec-1",kind:"shell",state:"running",started_at:"2026-01-01T00:00:00Z"}]}]; db.shells.lead = [{ execution_id: "exec-1", state: "running", started_at: "2026-01-01T00:00:00Z" }]; } });
  const host = document.createElement("div"); document.body.append(host);
  act(() => render(<FixtureConversation model={model} />, host)); await act(async () => { await settle(t, db); });
  await act(async()=>{const work=host.querySelector<HTMLDetailsElement>("[data-work-group]")!;expect(work.open).toBe(false);work.open=true;work.dispatchEvent(new Event("toggle"));await settle(t,db);});
  await openTool(host.querySelector<HTMLDetailsElement>('[data-execution-id="exec-1"] details')!);
  expect(host.querySelector('[data-execution-id="exec-1"]')?.closest('[data-work-group]')).not.toBeNull();
  await act(async()=>{await settle(t,db);});
  const assertOutput = () => {
    const execution = host.querySelector('[data-execution-id="exec-1"]');
    expect(execution).not.toBeNull();
    expect(execution?.textContent).not.toContain(model.t.peek()("details.outputLoading"));
    if (saved) expect(execution?.querySelector(".shell-step-output")?.textContent).toContain(saved);
    else expect(execution?.querySelector(".shell-step-output")).toBeNull();
  };
  try {
    assertOutput();
    respondAsOwner(t, db);
    const refresh = t.request("shell.read", call => call.selected_instance === undefined &&
      (call.args as { execution_id?: string }).execution_id === "exec-1");
    act(() => t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }));
    const held = await refresh;
    assertOutput();
    await act(async () => { t.ok(held.id, { execution_id: "exec-1", text: saved }); });
    assertOutput();
  } finally { render(null, host); host.remove(); model.dispose(); }
});

function openTool(row: HTMLDetailsElement) {
  return act(async () => { row.open = true; row.dispatchEvent(new Event("toggle")); });
}

let cleanup: (() => void) | undefined;
afterEach(() => { cleanup?.(); cleanup = undefined; });
async function toolFixture(state?: string, abbreviated = false, phone = false, command = 'echo first\necho second') {
  const r = await fixtureModel({ configure(db) {
    db.shells.lead = state ? [{ execution_id: 'exec-1', state, started_at: '2026-01-01T00:00:00Z', ...(state === 'exited' ? { ended_at: '2026-01-01T00:00:02Z', exit_code: 7 } : {}) }] : [];
    db.outputs['exec-1'] = 'Retained fixture log';
    const answer = db.answer.bind(db);
    db.answer = call => call.command === 'shell.get' ? { ok: true, result: { execution_id: 'exec-1', thread_id: 'lead', command: 'echo first\necho second' } } : answer(call);
    db.history.lead = [{ node_id: 'tool', kind: 'assistant_response', items: [{ kind: 'tool_call', item_identity: 'call', execution_ids: ['exec-1'] }], executions: [{ execution_id: 'exec-1', kind: 'shell', cwd: '/fixture', command_excerpt: abbreviated ? 'echo first' : command, command_truncated: abbreviated, ...(state ? { state } : {}) }] }];
  } });
  const host = document.createElement('div'); document.body.append(host);
  cleanup = () => { render(null, host); host.remove(); r.model.dispose(); r.data.stop(); };
  const prefs = signal(loadPrefs({ read: () => null, write: () => {} }, DESIGNS));
  const context: DesignContext = { model: r.model, prefs, updatePrefs: update => { prefs.value = { ...prefs.value, ...update(prefs.value) }; }, designs: DESIGNS, submitToken: async () => false };
  if (phone) {
    const frame = document.head.appendChild(document.createElement("style"));
    frame.textContent = "[data-tool-test-phone] .shell { --thread-sidebar-mode: drawer; } [data-tool-test-phone] .conversation-inspector[data-conversation-panel=sheet-closed] > .details { display: none; }";
    host.dataset.toolTestPhone = "";
    const release = cleanup;
    cleanup = () => { release?.(); frame.remove(); };
  }
  await act(async () => { render(phone ? <App context={context} /> : <FixtureConversation model={r.model} />, host); await settle(r.t, r.db); });

  const group = host.querySelector<HTMLDetailsElement>('[data-work-group]')!;
  const expand = async () => {
    await act(async () => { group.open = true; group.dispatchEvent(new Event('toggle')); await settle(r.t, r.db); });
    const row = group.querySelector<HTMLDetailsElement>('details.work-element-row')!;
    await openTool(row);
    await act(async () => { r.model.openInPanel({ kind: 'step', id: 'exec-1' }); });
    await act(async () => { await settle(r.t, r.db); });
    return row;
  };
  return { ...r, host, group, expand };
}

it.each(['stopped', undefined] as const)('counts a tool with %s state without claiming completion', async state => {
  const { group } = await toolFixture(state);
  const heading = group.querySelector('summary')!;
  for (const output of [heading.textContent, heading.getAttribute('aria-label')]) {
    expect(output).toContain('1 tool');
    expect(output).not.toContain('Completed');
  }
});

it('keeps updating inline tool output after leaving its panel detail', async () => {
  const r = await toolFixture('running');
  const row = await r.expand();
  expect(row.textContent).toContain('Retained fixture log');
  expect(r.host.querySelector('[data-panel-detail]')).not.toBeNull();
  await act(async () => { r.model.closePanelDetail(); });
  expect(row.open).toBe(true);
  r.db.outputs['exec-1'] = 'Final fixture log';
  r.db.shells.lead = [{ execution_id: 'exec-1', state: 'exited', exit_code: 0 }];
  await act(async () => { r.t.push({ t: 'changed', thread_ids: ['lead'], config_changed: false, list: false }); await settle(r.t, r.db); });
  expect(row.textContent).toContain('Final fixture log');
});

it('keeps the last readable log alongside a refresh failure', async () => {
  const r = await toolFixture('running');
  const row = await r.expand();
  expect(row.textContent).toContain('Retained fixture log');
  respondAsOwner(r.t, r.db);
  const output = r.t.request('shell.read', call => (call.args as { execution_id?: string }).execution_id === 'exec-1');
  r.db.shells.lead = [{ execution_id: 'exec-1', state: 'exited', exit_code: 0 }];
  await act(async () => { r.t.push({ t: 'changed', thread_ids: ['lead'], config_changed: false, list: false }); });
  const call = await output;
  const words = translator("en")("refusal.read");
  const painted = domPublication(r.host, () => row.textContent?.includes(words) === true);
  try {
    await act(async () => { r.t.ownerError(call.id, 'io_failed', 'Fixture read failed'); });
    await painted.promise;
  } finally { painted.dispose(); }
  expect(row.textContent).toContain(words);
  expect(row.textContent).toContain('Retained fixture log');
});


it.each([false, true])('shows summary, full command once, output actions and execution facts (truncated command: %s)', async abbreviated => {
  const r = await toolFixture('exited', abbreviated);
  const row = await r.expand();
  expect(row.querySelector('summary')?.textContent).toContain('Shell execution');
  expect(row.querySelector('summary')?.textContent).not.toContain('echo first');
  expect(row.querySelector('.shell-step-command code')?.textContent).toBe('echo first\necho second');
  expect(r.t.calls('shell.get').length).toBe(abbreviated ? 1 : 0);
  expect(row.querySelector('.shell-step-facts [data-status="failed"]')).not.toBeNull();
  expect([...row.querySelectorAll('.shell-step-facts > .mono')].map(fact => fact.textContent)).toEqual(['Exit code 7', '2.0s', '/fixture']);
  expect(row.querySelector('.output-heading')?.textContent).toBe('Output · 1 line');
  await act(async () => { r.model.closePanelDetail(); });
  const button = row.querySelector<HTMLButtonElement>('button[aria-label="Open execution details"]')!;
  await act(async () => { button.click(); });
  expect(r.model.panelDetail.peek()?.id).toBe('exec-1');
});

it('tags Core stderr ranges across pages and keeps Raw as one exact text node', async () => {
  const r = await toolFixture('exited');
  const first = 'stdout stderr-looking text \u65e5\npre';
  const tail = '\u{1f4a5}suffix\nlast';
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const answer = r.db.answer.bind(r.db);
  r.db.answer = call => {
    if (call.command !== 'shell.read') return answer(call);
    if ((call.args as { cursor?: string }).cursor === 'next') return { ok: true, result: {
      execution_id: 'exec-1', text: tail, output_complete: true, segments: [
        { stream: 'stderr', start_byte: 0, end_byte: bytes('\u{1f4a5}') },
        { stream: 'stdout', start_byte: bytes('\u{1f4a5}'), end_byte: bytes(tail) },
      ],
    } };
    return { ok: true, result: { execution_id: 'exec-1', text: first, cursor: 'next',
      segments: [{ stream: 'stdout', start_byte: 0, end_byte: bytes(first) }] } };
  };
  const row = await r.expand();
  expect(r.t.calls('shell.read').map(call => call.args)).toEqual([
    { execution_id: 'exec-1', segments: true }, { execution_id: 'exec-1', segments: true, cursor: 'next' },
  ]);
  expect(row.querySelector('.output-heading')?.textContent).toBe('Output · 3 lines (stderr: 1)');
  const panel = r.host.querySelector('[data-panel-detail]')!;
  expect(panel.querySelector('.output-log pre')?.textContent).toBe(first + tail);
  expect(panel.querySelector('[data-stream]')).toBeNull();
  expect([...panel.querySelectorAll('.output-actions button')].map(button => button.getAttribute('aria-label'))).toEqual(['Wrap lines', 'Copy output']);
  expect(panel.querySelector<HTMLButtonElement>('button[aria-label="Wrap lines"]')?.getAttribute('aria-pressed')).toBe(row.querySelector<HTMLButtonElement>('button[aria-label="Wrap lines"]')?.getAttribute('aria-pressed'));
  const marked = row.querySelectorAll('[data-stream="stderr"]');
  expect(marked).toHaveLength(1);
  expect(marked[0]?.textContent).toBe('stderrpre\u{1f4a5}suffix\n');
  const formatted = row.querySelector<HTMLButtonElement>('button[aria-label="Formatted"]')!;
  await act(async () => formatted.click());
  const raw = row.querySelector('.output-log pre')!;
  expect(raw.childNodes).toHaveLength(1);
  expect(raw.firstChild?.nodeType).toBe(Node.TEXT_NODE);
  expect(raw.textContent).toBe(first + tail);
});

it('preserves the formatted JSON tree when stderr only supplied whitespace', async () => {
  const r = await toolFixture('exited', false, false, 'shellboy thread get');
  const text = '{"outer":{"answer":42}}\n ';
  const answer = r.db.answer.bind(r.db);
  r.db.answer = call => call.command === 'shell.read' ? { ok: true, result: {
    execution_id: 'exec-1', text, segments: [{ stream: 'stderr', start_byte: text.length - 1, end_byte: text.length }],
  } } : answer(call);
  const row = await r.expand();
  expect(row.querySelector('.output-key')?.textContent).toContain('"outer":');
  expect(row.querySelector('.output-value')?.textContent).toContain('"answer": 42');
  expect(row.querySelector('[data-stream]')).toBeNull();
  expect(row.querySelector('.output-heading')?.textContent).toBe('Output · 2 lines (stderr: 1)');
  await act(async () => row.querySelector<HTMLButtonElement>('button[aria-label="Formatted"]')!.click());
  expect(row.querySelector('.output-log pre')?.textContent).toBe(text);
});

it('counts stderr source lines beyond the mounted Output window', async () => {
  const r = await toolFixture('exited');
  const prefix = 'out\n'.repeat(200);
  const text = prefix + 'one\ntwo\n';
  const answer = r.db.answer.bind(r.db);
  r.db.answer = call => call.command === 'shell.read' ? { ok: true, result: {
    execution_id: 'exec-1', text, segments: [{ stream: 'stderr', start_byte: prefix.length, end_byte: text.length }],
  } } : answer(call);
  const row = await r.expand();
  expect(row.querySelector('.output-heading')?.textContent).toBe('Output · 202 lines (stderr: 2)');
  expect(row.querySelector('[data-stream]')).toBeNull();
  expect(row.querySelectorAll('.output-window > span').length).toBeLessThan(200);
});

it('does not guess stderr when the owner omits segments', async () => {
  const r = await toolFixture('exited');
  r.db.outputs['exec-1'] = 'stderr: this is only text';
  const row = await r.expand();
  expect(row.querySelector('.output-log')?.textContent).toBe('stderr: this is only text');
  expect(row.querySelector('[data-stream]')).toBeNull();
});

it('keeps execution facts and details when Core reports reclaimed output', async () => {
  const r = await toolFixture('running');
  const initial = r.db.answer.bind(r.db);
  r.db.answer = call => call.command === 'shell.read' ? { ok: true, result: {
    execution_id: 'exec-1', text: 'Retained fixture log', segments: [{ stream: 'stderr', start_byte: 0, end_byte: 20 }],
  } } : initial(call);
  const row = await r.expand();
  expect(row.querySelector('[data-stream="stderr"]')).not.toBeNull();
  r.db.answer = call => call.command === 'shell.read' ? { ok: false, code: 'output_expired' } : initial(call);
  await act(async () => { r.t.push({ t: 'changed', thread_ids: ['lead'], config_changed: false, list: false }); await settle(r.t, r.db); });
  expect(row.querySelector('[role="note"]')?.textContent).toContain('no longer retained');
  expect(row.textContent).not.toContain('Retained fixture log');
  expect(row.querySelector('[data-stream]')).toBeNull();
  expect(r.model.binding.peek()?.shellActivity.outputs.peek().get('exec-1')?.stderr).toBeUndefined();
  expect(row.querySelector('.shell-step-facts [data-status="running"]')).not.toBeNull();
  const duration = row.querySelector('.shell-step-facts [aria-label^="Duration:"]');
  expect(duration?.textContent).toMatch(/ so far$/);
  expect(duration?.getAttribute("aria-label")).toBe(`Duration: ${duration?.textContent}`);
  const copy = row.querySelector<HTMLButtonElement>('button[aria-label="Copy output"]')!;
  expect(copy.getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(copy.getAttribute("aria-describedby")!)?.textContent).toBe(r.model.t.value("output.noActionText"));
  copy.focus();
  expect(document.activeElement).toBe(copy);
  const write = vi.spyOn(navigator.clipboard, "writeText");
  try {
    await act(async () => copy.click());
    expect(write).not.toHaveBeenCalled();
  } finally { write.mockRestore(); }
  expect(row.querySelector<HTMLButtonElement>('button[aria-label="Open execution details"]')?.disabled).toBe(false);
});

it('counts the retained lines without tagging unknown streams', async () => {
  const r = await toolFixture('running');
  const row = await r.expand();
  await act(async () => { retainShellOutput(r.model.retainedShellOutputs, shellOutputKey('lead', 'exec-1'), { text: 'one\n\ntwo\n', loading: false, error: undefined }); });
  expect(row.querySelector('.output-heading')?.textContent).toBe('Output · 3 lines');
  expect(row.querySelector('.output-log')?.textContent).toBe('one\n\ntwo\n');
  expect(row.querySelector('[data-stream]')).toBeNull();
});


it('opens the visible phone sheet from the inline action without changing panel output controls', async () => {
  const r = await toolFixture('exited', false, true);
  const row = await r.expand();
  await act(async () => { r.model.closePanelDetail(); });
  expect(getComputedStyle(r.host.querySelector('[data-panel-root]')!).display).toBe('none');
  expect(r.host.querySelector('dialog[open]')).toBeNull();
  await act(async () => {
    row.querySelector<HTMLButtonElement>('button[aria-label="Open execution details"]')!.click();
    await settle(r.t, r.db);
  });
  const detail = r.host.querySelector('dialog[open] [data-phone-panel] [data-panel-detail]')!;
  expect(detail).not.toBeNull();
  expect(detail.textContent).toContain('Retained fixture log');
  expect(detail.querySelector('.output-header, .output-format')).toBeNull();
  expect([...detail.querySelectorAll('.output-actions button')].map(button => button.getAttribute('aria-label'))).toEqual(['Wrap lines', 'Copy output']);
  expect(detail.querySelector<HTMLButtonElement>('button[aria-label="Wrap lines"]')?.getAttribute('aria-pressed')).toBe(row.querySelector<HTMLButtonElement>('button[aria-label="Wrap lines"]')?.getAttribute('aria-pressed'));
});

it('toggles completed inline shell output between formatted and raw text', async () => {
  const r = await toolFixture('exited');
  const raw = '--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-before\n+after\n';
  r.db.outputs['exec-1'] = raw;
  const row = await r.expand();
  const detail = r.host.querySelector('[data-panel-detail]')!;
  const button = () => row.querySelector<HTMLButtonElement>('.output-header button[aria-label="Formatted"]')!;
  const detailButton = () => detail.querySelector<HTMLButtonElement>('.output-actions button[aria-label="Formatted"]')!;
  const log = () => row.querySelector('.output-log pre')!;
  expect(button().getAttribute('aria-pressed')).toBe('true');
  expect(detailButton().getAttribute('aria-pressed')).toBe(button().getAttribute('aria-pressed'));
  expect(log().querySelector('.output-add')?.textContent).toContain('+after');
  expect(log().textContent).not.toBe(raw);

  await act(async () => { detailButton().click(); });
  expect(detailButton().getAttribute('aria-pressed')).toBe('false');
  expect(detail.querySelector('.output-log pre')?.textContent).toBe(raw);
  await act(async () => { button().click(); });
  expect(button().getAttribute('aria-pressed')).toBe('false');
  expect(log().querySelector('.output-add')).toBeNull();
  expect(log().textContent).toBe(raw);

  await act(async () => { button().click(); });
  expect(button().getAttribute('aria-pressed')).toBe('true');
  expect(log().querySelector('.output-add')?.textContent).toContain('+after');
  expect(log().textContent).not.toBe(raw);
});

it('does not reread saved shell facts for live frames or a History hint with unchanged executions', async () => {
  const publishes: (() => void)[] = [];
  const { model, t, db } = await fixtureModel({
    capabilities: ['history.window', 'live.text'],
    schedule: publish => publishes.push(publish),
    configure(db) {
      // shell.list is renewed only when the accepted execution cut changes, never by the conversation's
      // length, so two saved messages before the tool hold the guarantee. 1200 only multiplied the render
      // work per frame, so the test's time followed machine load up to the 15 s limit (Studio #574).
      db.history.lead = Array.from({ length: 2 }, (_, i) => ({
        node_id: `saved-${i}`, kind: 'user', items: [{ kind: 'text', item_identity: `message-${i}`, text: `Saved ${i}`, text_complete: true }],
      }));
      db.history.lead.push({ node_id: 'tool', kind: 'assistant_response', items: [{ kind: 'tool_call', item_identity: 'call', execution_ids: ['exec-1'] }], executions: [{ execution_id: 'exec-1', kind: 'shell', state: 'running' }] });
      db.shells.lead = [{ execution_id: 'exec-1', state: 'running' }];
    },
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => { render(<FixtureConversation model={model} />, host); await settle(t, db); });
    const reader = model.binding.peek()?.longReader.peek()!;
    expect(reader.total).toBe(3);
    const reads = t.calls('shell.list').length;
    expect(reads).toBeGreaterThan(0);
    for (let offset = 0; offset < 20; offset++) {
      await act(async () => {
        t.push({ t: 'live', thread_id: 'lead', attempt_id: 'fixture-stream', gap: false, deltas: [{ offset, reasoning: false, text: 'x' }] });
        publishes.splice(0).forEach(publish => publish());
        await settle(t, db);
      });
    }
    expect(model.binding.peek()?.handle!.handoff.peek()[0]?.text).toBe('x'.repeat(20));
    expect(t.calls('shell.list')).toHaveLength(reads);
    await act(async () => { t.push({ t: 'changed', thread_ids: ['lead'], list: false, config_changed: false }); await settle(t, db); });
    expect(t.calls('shell.list')).toHaveLength(reads);
  } finally {
    render(null, host);
    host.remove();
    model.dispose();
  }
});


it("acquires a new output lease when the mounted binding changes under the same execution row", async () => {
  const id = "shared-execution";
  const { model, data, t } = await fixtureModel({ route: "conversation", threadId: "lead", ownerResponds: call => call.command !== "shell.read", configure(db) {
    for (const thread of ["lead", "broken"]) db.history[thread] = [{ node_id: `${thread}-call`, kind: "assistant_response",
      items: [{ kind:"tool_call", item_identity:"call", execution_ids:[id] }], executions: [{ execution_id:id, kind:"shell", state:"exited" }] }];
  } });
  const host = document.body.appendChild(document.createElement("div"));
  const step = { executionId:id, command:"printf output", commandTruncated:false, state:"exited", status:"completed" as const,
    exitCode:0, startedAt:undefined, endedAt:undefined, durationMs:undefined, cwd:undefined };
  const View = () => <StepView model={model} binding={model.binding.value} step={step} openPolicy="open"
    display={{ iconRole:"work.tool", typeAccessibleLabel:"Shell", contentLabel:{text:"Shell",context:[]}, state:null, detailPolicy:"existing-shell-output" }} />;
  const request = () => t.request("shell.read", call => (call.args as { execution_id?: string }).execution_id === id);
  const history = (thread: string) => signalArrival(() => {
    const binding = model.binding.value;
    return binding?.threadId === thread && binding.longReader.value?.acceptedView.current.rows.some(row => row.node_id === `${thread}-call`) ? binding : undefined;
  });
  try {
    const lead = history("lead");
    await lead.promise.finally(lead.dispose);
    const fromLead = request();
    await act(async () => render(<View />, host));
    const first = await fromLead;
    const fromBroken = request();
    const admitted = history("broken");
    try { await act(async () => { model.openThread("broken"); await admitted.promise; }); }
    finally { admitted.dispose(); }
    const second = await fromBroken;
    expect(t.sent).toContainEqual({ t:"cancel", id:first.id });
    const published = domPublication(host, () => host.querySelector(".output-log")?.textContent?.includes("Replacement output") === true);
    try {
      await act(async () => { t.ok(second.id, { execution_id:id, text:"Replacement output", output_complete:true }); });
      await published.promise;
    } finally { published.dispose(); }
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

const bubbleDescription = "Roster reconciliation for the spring workshop participants";
const bubbleExcerpt = "python roster.py";
const bubbleCommand = "python roster.py --include staff\npython verify.py";

function bubbleNode(i: number, ownerCut: boolean, description = bubbleDescription) {
  return { node_id: `bubble-${i}`, kind: "assistant_response", items: [{ kind: "tool_call", item_identity: `call-${i}`, execution_ids: [`bubble-${i}`] }], executions: [{ execution_id: `bubble-${i}`, kind: "shell", state: "exited", description, command_excerpt: bubbleExcerpt, command_truncated: ownerCut }] };
}

async function bubbleFixture(ownerCut: boolean, titleCut: boolean, commandCut: boolean, count = 1) {
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) {
    return selector === ":popover-open" ? this.hasAttribute("data-open") : selector === ":focus-visible" ? this === document.activeElement : matches.call(this, selector);
  });
  cleanup = () => { vi.restoreAllMocks(); vi.useRealTimers(); };
  const r = await fixtureModel({ ownerResponds: call => call.command !== "shell.get", configure(db) {
    db.history.lead = Array.from({ length: count }, (_, i) => bubbleNode(i, ownerCut));
  } });
  const host = document.body.appendChild(document.createElement("div"));
  cleanup = () => { render(null, host); host.remove(); r.model.dispose(); r.data.stop(); vi.restoreAllMocks(); vi.useRealTimers(); };
  const heading = domPublication(host, () => !!host.querySelector("[data-work-group] > summary"));
  act(() => render(<FixtureConversation model={r.model} />, host));
  await heading.promise;
  const rowsReady = domPublication(host, () => !!host.querySelector("[data-tool-bubble] > summary"));
  await act(async () => { host.querySelector<HTMLElement>("[data-work-group] > summary")!.click(); });
  await rowsReady.promise;
  const summaries = [...host.querySelectorAll<HTMLElement>("[data-tool-bubble] > summary")];
  for (const row of summaries) for (const [selector, cut] of [["[data-row-title]", titleCut], ["code", commandCut]] as const) {
    const line = row.querySelector(selector)!;
    Object.defineProperties(line, { scrollWidth: { value: cut ? 200 : 100 }, clientWidth: { value: 100 } });
  }
  // happy-dom does not implement popovers; shim only the tool bubbles in this mount.
  for (const tip of host.querySelectorAll<HTMLElement>("[data-tool-bubble] .tooltip-bubble")) {
    tip.showPopover = () => tip.setAttribute("data-open", "");
    tip.hidePopover = () => tip.removeAttribute("data-open");
  }
  const row = summaries[0]!;
  const bubble = () => row.parentElement!.querySelector<HTMLElement>(".tooltip-bubble[data-open]");
  const commandRead = () => r.t.request("shell.get", call => (call.args as { execution_id?: string }).execution_id === "bubble-0");
  const answer = (id: number) => r.t.ok(id, { execution_id: "bubble-0", thread_id: "lead", command: bubbleCommand });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  return { ...r, host, summaries, row, bubble, commandRead, answer };
}

function pointAtTool(row: HTMLElement, event = "pointerenter") {
  act(() => { row.dispatchEvent(new PointerEvent(event, { pointerType: "mouse" })); });
}
function restOnTool() { act(() => { vi.advanceTimersByTime(300); }); }

it.each([[true, false], [false, true], [true, true], [false, false]])("shows only cut tool lines (description %s, command %s)", async (title, code) => {
  const r = await bubbleFixture(false, title, code);
  pointAtTool(r.row);
  expect(r.bubble()).toBeNull();
  restOnTool();
  expect(r.bubble()?.querySelector(".tooltip-bubble__title")?.textContent).toBe(title ? bubbleDescription : undefined);
  expect(r.bubble()?.querySelector("code")?.textContent).toBe(code ? bubbleExcerpt : undefined);
  expect(!!r.bubble()).toBe(title || code);
  expect(r.t.sent.some(call => call.t === "call" && call.command === "shell.get")).toBe(false);
});

it("does not open after leaving a pending tool read; focus can show the whole cached command, Escape closes it", async () => {
  const r = await bubbleFixture(true, true, false);
  const requested = r.commandRead();
  expect(r.row.querySelector("code")?.textContent).toBe(`${bubbleExcerpt}…`);
  pointAtTool(r.row); restOnTool();
  const read = await requested;
  expect(r.bubble()).toBeNull();
  pointAtTool(r.row, "pointerleave");
  await act(async () => { r.answer(read.id); });
  expect(r.bubble()).toBeNull();
  const published = domPublication(r.host, () => r.bubble()?.querySelector("code")?.textContent === bubbleCommand);
  await act(async () => { r.row.focus(); });
  await published.promise;
  expect(r.bubble()?.querySelector(".tooltip-bubble__title")?.textContent).toBe(bubbleDescription);
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(r.bubble()).toBeNull();
  expect(document.activeElement).toBe(r.row);
  expect(r.row.querySelector(".tooltip-bubble")?.textContent).toBe("");
});

it("opens with only the cut description after a refused rest, then reads again on opening", async () => {
  const r = await bubbleFixture(true, true, false);
  const requested = r.commandRead();
  pointAtTool(r.row); restOnTool();
  const read = await requested;
  const description = domPublication(r.host, () => r.bubble()?.textContent === bubbleDescription);
  await act(async () => { r.t.ownerError(read.id, "io_failed", "fixture refusal"); });
  await description.promise;
  const retry = r.t.request("shell.get", call => call.id !== read.id && (call.args as { execution_id?: string }).execution_id === "bubble-0");
  await act(async () => { r.row.click(); });
  const opened = await retry;
  const command = domPublication(r.host, () => r.row.parentElement?.querySelector(".shell-step-command code")?.textContent === bubbleCommand);
  await act(async () => { r.answer(opened.id); });
  await command.promise;
});

it("passes over ten cut tool rows without a bubble or a command read", async () => {
  const r = await bubbleFixture(true, true, false, 10);
  expect(r.summaries).toHaveLength(10);
  for (const row of r.summaries) {
    pointAtTool(row);
    expect(r.host.querySelector(".tooltip-bubble[data-open]")).toBeNull();
    pointAtTool(row, "pointerleave");
  }
  restOnTool();
  expect(r.host.querySelector(".tooltip-bubble[data-open]")).toBeNull();
  expect(r.t.sent.some(call => call.t === "call" && call.command === "shell.get")).toBe(false);
});

it("shares the pending command with a tool opened before the rest read answers", async () => {
  const r = await bubbleFixture(true, false, false);
  const requested = r.commandRead();
  pointAtTool(r.row); restOnTool();
  const read = await requested;
  await act(async () => { r.row.click(); });
  const command = domPublication(r.host, () => r.row.parentElement?.querySelector(".shell-step-command code")?.textContent === bubbleCommand);
  await act(async () => { r.answer(read.id); });
  await command.promise;
  expect(r.t.sent.some(call => call.t === "call" && call.command === "shell.get" && call.id !== read.id &&
    (call.args as { execution_id?: string }).execution_id === "bubble-0")).toBe(false);
  expect(r.row.querySelector("code")).toBeNull();
  expect(r.bubble()).toBeNull();
});

it("discards old tooltip words when the description changes during the command read", async () => {
  const r = await bubbleFixture(true, true, false);
  const requested = r.commandRead();
  pointAtTool(r.row); restOnTool();
  const read = await requested;
  const replacement = "Updated workshop roster and attendance reconciliation";
  r.db.history.lead = [bubbleNode(0, true, replacement)];
  r.db.historyRevisions.lead = 2;
  const title = () => r.row.querySelector("[data-row-title]")?.textContent;
  const updated = domPublication(r.host, () => title() === replacement);
  await act(async () => { r.t.push({ t: "changed", thread_ids: ["lead"], list: false, config_changed: false }); });
  await updated.promise;
  await act(async () => { r.answer(read.id); });
  expect(r.bubble()).toBeNull();
  const current = domPublication(r.host, () => r.bubble()?.querySelector("code")?.textContent === bubbleCommand);
  restOnTool();
  await current.promise;
  expect(r.bubble()?.querySelector(".tooltip-bubble__title")?.textContent).toBe(replacement);
  pointAtTool(r.row, "pointerleave");
  expect(r.bubble()).toBeNull();
  expect(r.row.querySelector(".tooltip-bubble")?.textContent).toBe("");
});

it("reads the open command from the replacement owner without waiting for the old answer", async () => {
  const r = await bubbleFixture(true, false, false);
  const requested = r.commandRead();
  pointAtTool(r.row); restOnTool();
  const read = await requested;
  await act(async () => { r.row.click(); });
  const slot = r.row.parentElement!.querySelector(".shell-step-command")!;
  expect(slot.textContent).toBe(r.model.t.peek()("details.commandLoading"));
  const replacement = r.t.request("shell.get", call => call.id !== read.id &&
    (call.args as { execution_id?: string }).execution_id === "bubble-0");
  await act(async () => {
    replaceCommandOwner(r.t);
  });
  const reread = await replacement;
  const published = domPublication(r.host, () => slot.querySelector("code")?.textContent === bubbleCommand);
  try {
    await act(async () => { r.answer(reread.id); });
    await published.promise;
    await act(async () => { r.t.ok(read.id, { execution_id: "bubble-0", thread_id: "lead", command: "old owner command" }); });
    expect(slot.querySelector("code")?.textContent).toBe(bubbleCommand);
  } finally { published.dispose(); }
});

function replaceCommandOwner(t: Awaited<ReturnType<typeof bubbleFixture>>["t"]) {
  t.push({ t: "hello", data_dir: "/temp/owner-a", enrolled_owner: null, bridge_version: "test", owner: { state: "connected", info: { instance_id: "i2", protocol_version: 5, operation_epoch: "epoch-2", capabilities: ["history.window"] } } });
}

it("replaces a visible command bubble when the owner changes without moving the pointer", async () => {
  const r = await bubbleFixture(true, false, false);
  const requested = r.commandRead();
  pointAtTool(r.row); restOnTool();
  const read = await requested;
  const first = domPublication(r.host, () => r.bubble()?.querySelector("code")?.textContent === bubbleCommand);
  try {
    await act(async () => { r.answer(read.id); });
    await first.promise;
  } finally { first.dispose(); }
  const replacement = r.t.request("shell.get", call => call.id !== read.id &&
    (call.args as { execution_id?: string }).execution_id === "bubble-0");
  await act(async () => { replaceCommandOwner(r.t); });
  expect(r.bubble()).toBeNull();
  expect(r.row.querySelector(".tooltip-bubble")?.textContent).toBe("");
  restOnTool();
  const reread = await replacement;
  const command = "python roster.py --staff-only";
  const published = domPublication(r.host, () => r.bubble()?.querySelector("code")?.textContent === command);
  try {
    await act(async () => { r.t.ok(reread.id, { execution_id: "bubble-0", thread_id: "lead", command }); });
    await published.promise;
  } finally { published.dispose(); }
});
