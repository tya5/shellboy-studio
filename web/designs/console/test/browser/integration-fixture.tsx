import { ANALYTICS_NOW, analyticsPeriodFixture } from "../../../../ui-core/test/analytics-period-fixture";
import { pendingReply } from "../../../../data/test/harness";
import { effect, signal } from '@preact/signals-core';
import { loadPrefs, parseRoute, rollingPeriod, savePrefs, type Prefs } from '../../../../ui-core/src';
import { summary, details } from '../../../../data/test/harness';
import { fixtureModel, NOW, settle, usageItem, usagePage } from '../../../../ui-core/test/fixture';
import { mount } from '../..';
import { DESIGNS } from '../../../registry';

const params = new URLSearchParams(location.search);
const fixtureLang = params.get('lang') === 'ja' ? 'ja' as const : 'en' as const;
const holdAnalyticsPage = params.get('state') === 'analytics-loading';
const analyticsDrilldownFixture = params.get('view') === 'analytics-drilldown';
const ownSendFixture = params.get('view') === 'own-send';
const sidebarSelectionMock = params.get('view') === 'sidebar-selection-mock';
const selectionMockVariant = sidebarSelectionMock ? (['A','B','C'].includes(params.get('option') ?? '') ? params.get('option') as 'A'|'B'|'C' : 'A') : undefined;
const drawerCloseVariant = sidebarSelectionMock ? 'ghost' : params.get('view') === 'sidebar' && ['ghost','text'].includes(params.get('drawer') ?? '') ? params.get('drawer') as 'ghost'|'text' : undefined;
if (sidebarSelectionMock) {
  const style = document.createElement('style');
  style.textContent = `.sidebar-selection-mock .selbar{flex-wrap:nowrap;gap:var(--space-4);padding-inline:var(--space-8)}.sidebar-selection-mock .selbar-text{flex:1 1 auto}.sidebar-selection-mock .selbar-acts{flex-wrap:nowrap;gap:var(--space-4)}.sidebar-selection-mock-a{margin-inline:calc(-1 * var(--space-12))}.sidebar-selection-mock-a .selbar{padding:var(--space-4) var(--space-8);gap:var(--space-8);border:0;border-block-end:1px solid var(--line);border-radius:0;background:transparent}.sidebar-selection-mock-a .selbar-acts{gap:var(--space-8)}.sidebar-selection-mock-a .row-menu-trigger{--row-action-button-size:var(--size-control);--row-action-hit-inset:0}@container app (max-width:899px){.sidebar-selection-mock-a .row-menu-trigger{--row-action-button-size:var(--size-touch)}}.sidebar-selection-mock .selbar-text{white-space:nowrap;font:var(--type-caption)}.sidebar-selection-mock-b .selbar{flex-direction:column;align-items:stretch}.sidebar-selection-mock-b .selbar-text{flex:none}.sidebar-selection-mock-b .selbar-acts{justify-content:space-between}.sidebar-selection-mock-c{position:fixed;left:0;bottom:0;z-index:50;width:var(--size-sidebar);max-width:100vw;background:var(--panel);box-shadow:0 calc(-1 * var(--space-4)) var(--space-8) var(--shadow-popover)}dialog.side .sidebar-selection-mock-c{width:min(320px,85vw)}.sidebar-selection-mock-c .selbar{flex-wrap:nowrap}body:has(.sidebar-selection-mock-c) [role=menu]{translate:0 calc(-1 * var(--space-12))}`;
  document.head.append(style);
}

if (drawerCloseVariant) {
  const style = document.createElement('style');
  style.textContent = `.selection-drawer-close{margin-inline-start:auto}.selection-drawer-close-text{display:inline-flex;align-items:center;gap:var(--space-4)}`;
  document.head.append(style);
}

const simpleComposerFixture = params.get('view') === 'simple-composer';
const footerFixture = params.get('view') === 'footer-lifecycle';
const panelReview = params.get('view') === 'panel-review';
const panelTabsFixture = params.get('view') === 'panel-tabs';
const sectionGeometryFixture = params.get('view') === 'section-geometry';
const fixtureOptions = panelReview ? { capabilities: ['history.window', 'attachment.list.page', 'artifact.list.page', 'thread.settings'] } : analyticsDrilldownFixture ? { route: 'analytics' as const, section: 'overview' as const, lang: fixtureLang } : simpleComposerFixture ? { route: 'conversation' as const, threadId: 'lead' } : sectionGeometryFixture ? { route: 'inbox' as const, capabilities: ['history.window', 'thread.tags', 'thread.cwds'] } : footerFixture ? { route: 'conversation' as const, threadId: 'lead', ...(params.get('panel') === 'all-tabs' ? { capabilities: ['attachment.list.page'] } : {}) } : ownSendFixture ? { route: 'conversation' as const, threadId: 'lead', capabilities: ['history.window'] } : panelTabsFixture ? { route: 'conversation' as const, threadId: 'lead', lang: fixtureLang } : params.get('view') === 'memory' ? { route: 'analytics' as const, section: 'memory' as const, lang: fixtureLang } : (params.get('view') === 'sidebar' || sidebarSelectionMock) ? { lang: fixtureLang, ...(params.get('state') === 'running' ? { realPending: true } : {}), capabilities: ['thread.tags', 'thread.cwds', 'thread.reparent', 'history.window'] } : {};
if (params.get('view') === 'memory') document.documentElement.dataset.memoryFixture = fixtureLang;
const analyticsPeriodReview = params.get("view") === "analytics-period-review";
const initialRoute = parseRoute(location.hash);
const { model, t, db } = await fixtureModel({ ...fixtureOptions, ...(analyticsPeriodReview ? { lang: fixtureLang, nowMs: () => ANALYTICS_NOW, section: initialRoute.view === "analytics" ? initialRoute.section : undefined } : {}), ...(params.get('view') === 'recipient-wiring' ? { lang: fixtureLang, realPending: true } : {}), ...(holdAnalyticsPage ? { settle: false } : {}), ...(['analytics-24h','work-count-review','request-tabs-review'].includes(params.get('view') ?? '') ? { lang: fixtureLang } : {}), route: initialRoute.view, ...(initialRoute.view === 'conversation' && initialRoute.threadId ? { threadId: initialRoute.threadId } : {}), configure(db) {
  if (params.get('view') === 'recipient-wiring') {
    db.threads.child = summary('child', {title:'Check app loading'});
    db.details.child = details('child');
    db.replies = ['human', 'claude', 'mika'].flatMap(name => [
      pendingReply(`${name}-1`, 'lead', {kind:'name',name}, `Review the ${name} wording?`),
      pendingReply(`${name}-2`, 'child', {kind:'name',name}, `Check the ${name} layout?`),
    ]);
  }
  if (analyticsPeriodReview) analyticsPeriodFixture(db);
  if (params.get('view') === 'sidebar' && params.get('state') === 'running') {
    db.threads.lead = { ...db.threads.lead!, title: 'Running — verify indexes' };
    db.threads.broken = { ...db.threads.broken!, title: 'Error — check endpoint' };
    db.threads.hold = { ...db.threads.hold!, title: 'Waiting — next review window' };
    db.threads.done = { ...db.threads.done!, title: 'Completed — inspect storage' };
    db.replies = [pendingReply('mark-question', 'child', {kind:'name',name:'human'}, 'Review query path?')];
  }
  if (params.get('shot') === 'app') {
    const answer = db.answer;
    const title = 'Long app title that must fit beside the Reload button even on a very narrow screen';
    db.answer = call => call.command === 'apps.list' ? { ok: true, result: { apps: [{ name: 'board', title, thread: 'lead' }] } }
      : call.command === 'apps.open' ? { ok: true, result: { name: 'board', title, url: "data:text/html," + encodeURIComponent(`<style>body{margin:0}</style><button onclick="this.textContent='Tapped';parent.postMessage('fixture-app-tapped','*')">Tap page edge</button><script>parent.postMessage('fixture-app-ready','*')</script>`), thread: 'lead' } } : answer(call);
  }
  if (analyticsDrilldownFixture) {
    const answer = db.answer.bind(db);
    db.threads = { lead: summary('lead', {title:'Core worker | sol'}), other: summary('other', {title:'Studio worker | sol'}) };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
    const hour = rollingPeriod(NOW, 540).hours[8]!;
    const page = (items: unknown[]) => ({ ...usagePage(items), group_by: 'thread' });
    const modelPage = (items: unknown[]) => ({ ...usagePage(items), group_by: 'model' });
    db.answer = call => {
      const args = call.args as {group_by?:string;since?:string;thread_id?:string};
      if (call.command !== 'usage.get') return answer(call);
      if(args.group_by === 'hour') return {ok:true,result:{...usagePage([usageItem(hour.key,{count:68,input:54000,cached:31000,output:2600})]),group_by:'hour'}};
      if(args.group_by === 'thread') return {ok:true,result:page([usageItem('lead',{count:42,input:22000,cached:12000,output:1100}),usageItem('other',{count:26,input:32000,cached:19000,output:1500})])};
      if(args.group_by === 'model') return {ok:true,result:modelPage([usageItem('gpt-6.2-sol',{count:28,input:15000,cached:8500,output:700}),usageItem('gpt-5.1',{count:14,input:7000,cached:3500,output:400})])};
      return answer(call);
    };
    return;
  }
  if (params.get('view') === 'analytics-24h') {
    const answer = db.answer.bind(db);
    const bars = [6, 8, 4, 2, 4, 5, 18, 26, 44, 68, 49, 72, 34, 22, 37, 65, 85, 69, 51, 44, 24, 15, 11, 9, 4];
    db.answer = call => {
      const args = call.args as { group_by?: string; until?: string };
      if (call.command !== 'usage.get' || args.group_by !== 'hour') return answer(call);
      const until = Date.parse(args.until!);
      const prior = until !== NOW;
      const state = params.get('state');
      const hours = rollingPeriod(until, 540).hours;
      const items = state === 'empty' ? [] : hours.flatMap((hour, i) => {
        if (i === 4) return [];
        const count = prior ? (i === 0 ? 0 : Math.round(bars[(i + 2) % bars.length]! * 0.8)) : bars[i]!;
        return [usageItem(hour.key, { count, input: count * 5000, cached: count * (prior ? 2900 : 3100), output: count * 200 })];
      });
      return { ok: true, result: { ...usagePage(items), group_by: 'hour', scope_complete: !(prior && state === 'partial') } };
    };
    return;
  }
  if (simpleComposerFixture) {
    const state = params.get('state');
    const turnRunning = state === 'turn-running' || state === 'both';
    const shellWaiting = state === 'shell-waiting' || state === 'both';
    db.details.lead = details('lead', turnRunning ? { run_id: 'run-1', turn_id: 'turn-1' } : {});
    db.work.lead = shellWaiting ? [{ kind: 'shell', id: 'waiting-shell', thread_id: 'lead', run_id: 'run-shell', execution_id: 'waiting-shell', state: 'running', started_at: '2026-11-07T10:20:00Z' }] : [];
    db.shells.lead = shellWaiting ? [{ execution_id: 'waiting-shell', thread_id: 'lead', run_id: 'run-shell', state: 'running', started_at: '2026-11-07T10:20:00Z', command_excerpt: 'python worker.py' }] : [];
    return;
  }
  if (sectionGeometryFixture) {
    db.threads = {
      lead: summary('lead', { title: 'Geometry lead', cwd: '/fixture/geometry', activity: 'tools' }),
      child: summary('child', { title: 'Geometry child', cwd: '/fixture/geometry', parent_thread_id: 'lead', awaiting_human_count: 1 }),
      other: summary('other', { title: 'Geometry other', cwd: '/fixture/other', activity: 'failed' }),
    };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
    return;
  }
  if (ownSendFixture) { db.history.lead = []; return; }
  if (panelTabsFixture) {
    db.replies = [];
    const count = params.get('count');
    if (count === 'selected' || count === 'selected-high') {
      db.work.lead = Array.from({length: count === 'selected' ? 3 : 12}, (_, i) => `shell-${i}`).map(id => ({ kind: 'shell', id, execution_id: id, thread_id: 'lead', run_id: 'run-1', state: 'running', started_at: '2026-11-07T10:19:00Z' }));
    } else if (count === 'unselected' || count === 'adjacent') {
      db.details.lead!.pending_replies = { owed_by: { count: 12, exact: false }, asked_by: count === 'adjacent' ? { count: 12, exact: false } : { count: 0, exact: true } };
      db.replies = [pendingReply('panel-tab-duty', 'child', {kind:'thread',thread_id:'lead'}, 'Synthetic reply duty')];
    }
  }
  const answer = db.answer.bind(db);
  db.answer = call => call.command === 'context.list' || call.command === 'service.list' || call.command === 'schedule.list'
    ? { ok: true, result: { thread_id: (call.args as { thread_id: string }).thread_id, items: [], next_cursor: null } }
    : answer(call);
  if (params.get('view') === 'cap-alignment') {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === 'schedule.list'
      ? {ok:true,result:{thread_id:'lead',items:[{schedule_id:'fixture',enabled:true,cron:'0 9 * * *',next_at:NOW,cwd:'/fixture',command:'echo fixture',description:'Schedule fixture',latest:null}]}}
      : answer(call);
  }
  if (params.get('view') === 'sidebar') {
    db.threads = {
      lead: summary('lead', {title:'Leader',cwd:'/fixture/work',activity:'tools',tags:['pin']}),
      secretary: summary('secretary', {title:'Secretary',cwd:'/fixture/work',awaiting_named_count:1,tags:['pin','mail']}),
      parent: summary('parent', {title:'Core worker',cwd:'/fixture/work'}),
      child: summary('child', {title:'Child task',cwd:'/fixture/work',parent_thread_id:'parent',awaiting_named_count:1}),
      other: summary('other', {title:'Studio worker',cwd:'/fixture/work',activity:'tools'}),
      outside: summary('outside', {title:'Architect',cwd:'/fixture/other',activity:'failed'}),
    };
    for (const id of Object.keys(db.threads)) db.details[id] = details(id);
    return;
  }
  if (params.get('state') === 'memory-busy') {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === 'status' && (call.args as { memory?: boolean }).memory
      ? { ok: false, code: 'invalid_state', message: 'synthetic refusal', details: { phase: 'admission', request_may_have_been_applied: false } }
      : answer(call);
    return;
  }
  if (params.get('state') === 'memory-error') {
    const answer = db.answer.bind(db);
    db.answer = call => call.command === 'status' && (call.args as { memory?: boolean }).memory ? { ok: false, code: 'invalid_argument', message: 'unsupported memory field', details: { reason: 'unknown_field', name: 'memory', command: 'status', request_may_have_been_applied: false } } : answer(call);
    return;
  }
  if (panelReview || params.get('view') === 'request-tabs-review' || params.get('state') === 'awaiting') {
    Object.assign(db.details.lead!, { parent_thread_id: 'organization', shells_count: 1, pending_replies: { owed_by: { count: 1, exact: true }, asked_by: { count: 1, exact: true } } });
    db.replies = [pendingReply('human-5', 'lead', {kind:'name',name:'human'}, 'P5_HUMAN_QUESTION'),
      pendingReply('thread-5', 'child', {kind:'thread',thread_id:'lead'}, 'P5_THREAD_DUTY')];
  }
  if (params.get('state') === 'waiting') db.threads.lead = summary('lead', {state:'running',activity:'waiting'});
  if (params.get('state') === 'completed') db.threads.lead = summary('lead', {state:'completed',activity:'completed'});
  if (params.get('state') === 'recovery') {
    db.threads.lead = summary('lead', {state:'recovery_wait',activity:'recovery'});
    db.details.lead!.recovery_reason = JSON.stringify({ code: 'io_failed', message: 'provider: connection interrupted while streaming the response from the configured endpoint' });
  }
  if (panelReview) {
    const answer = db.answer.bind(db);
    db.answer = call => {
      if (['context.list', 'service.list', 'schedule.list'].includes(call.command)) {
        return { ok: true, result: { thread_id: (call.args as { thread_id: string }).thread_id, items: [], next_cursor: null } };
      }
      if (call.command === 'attachment.list') return { ok: true, result: { items: [
        { attachment_id: 'review-input', source_node_id: 'review-source', thread_id: 'lead', path: '/fixture/review-input.txt', kind: 'file', delivery_status: 'applied', selected: true, managed: false },
      ] } };
      if (call.command === 'artifact.list') {
        const at = '2026-11-21T00:00:00Z';
        return { ok: true, result: { items: [{ artifact_id: 'review-notes', thread_id: 'lead', created_at: at, updated_at: at,
          latest: { version: 1, title: 'Review notes', uri: '/fixture/review-notes.md', mime: 'text/markdown', created_at: at } }] } };
      }
      return answer(call);
    };
  }
  if (params.get('view') === 'action-review' && params.get('state') === 'formatted') {
    db.outputs['exec-1'] = '--- a/notes.txt\n+++ b/notes.txt\n@@ -1 +1 @@\n-pending\n+verified\n';
  }
  if (params.get('view') === 'action-review' && params.get('state') === 'foreground') {
    db.work.lead = [{ kind: 'shell', id: 'verify', thread_id: 'lead', run_id: 'run-1', execution_id: 'verify', state: 'running', started_at: '2026-11-07T10:19:00Z' }];
    db.shells.lead!.push({ execution_id: 'verify', state: 'running', foreground: true, description: 'Verify query ranking against the full regression corpus', command_excerpt: 'npm run check' });
    return;
  }
  if (params.get('view') === 'work-count-review') {
    const scene = params.get('review');
    db.history.lead = (db.history.lead ?? []).filter(node => ['user','event','context','tool_result'].includes(String(node.kind ?? '')));
    if (scene === 'interrupted' || scene === 'both') db.history.lead.push({node_id:'fixture-interrupted',kind:'interrupted_wait',excerpt:'The wait was interrupted.'});
    if (scene === 'unreadable' || scene === 'both') db.history.lead.push({node_id:'fixture-record-1',kind:'unknown'}, {node_id:'fixture-record-2',kind:'unknown'});
  }
  if (!panelReview && params.get('state') !== 'running') return;
  db.work.lead = ['verify', 'inspect'].map((id) => ({ kind: 'shell', id, thread_id: 'lead', run_id: 'run-1', execution_id: id, state: 'running', started_at: '2026-11-07T10:19:00Z' }));
  db.shells.lead = [
    { execution_id: 'verify', state: 'running', description: panelReview ? 'Verify query ranking' : params.has('long-run-description') ? 'Verify query ranking and compare the resulting search relevance across the entire regression corpus' : 'Verify query ranking against the full regression corpus', command_excerpt: 'npm run check' },
    { execution_id: 'inspect', state: 'running', ...(panelReview ? { description: 'Inspect diff' } : {}), command_excerpt: 'git diff --check' },
  ];
} });
if (holdAnalyticsPage) {
  let held: ReturnType<typeof t.calls>[number] | undefined;
  const onCall = t.onCall;
  t.onCall = call => {
    onCall?.(call);
    if (call.command === 'usage.get' && (call.args as { cursor?: string }).cursor) {
      held = call;
      db.answered.add(call.id);
    }
  };
  await settle(t, db);
  Object.assign(window, { async releaseAnalyticsPage() {
    if (!held) throw Error('No held Analytics page');
    const reply = db.answer(held);
    if (!reply?.ok) throw Error('Expected an Analytics usage page');
    t.ok(held.id, reply.result);
    await settle(t, db);
  } });
}
if (params.get('state') === 'empty') {
  db.history.lead = [];
  t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
  await settle(t, db);
}
const send = t.send.bind(t);
let footerHistoryHeld = false;
let pendingOperationId: string | undefined;
t.send = (frame) => {
  const ok = send(frame);
  if (ownSendFixture && frame.t === 'call' && frame.command === 'message.send') pendingOperationId = frame.operation_id;
  else if (footerHistoryHeld && frame.t === 'call' && frame.command === 'history.window') db.answered.add(frame.id);
  else if (frame.t === 'call') queueMicrotask(() => void settle(t, db));
  return ok;
};
if (ownSendFixture) (window as unknown as { publishSavedOwnMessage: (deferred: boolean) => Promise<void> }).publishSavedOwnMessage = async deferred => {
  if (!pendingOperationId) throw new Error('No pending message.send call');
  db.history.lead = [{ node_id: 'browser-saved-own', kind: 'user', selection: { ordinal: 0 },
    ...(deferred ? { items: null, items_unavailable_reason: 'response_budget' as const, excerpt: 'Saved message body deferred' }
      : { items: [{ kind: 'text' as const, item_identity: 'browser-saved-own-body', text: 'Browser own-send witness', text_complete: true }] }),
    provenance: { sender: { kind: 'human' }, client_operation_id: pendingOperationId } }];
  t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
  await settle(t, db);
};
const resizeStore = params.get('view') === 'splitters' ? {
  read: () => localStorage.getItem('splitter-fixture-prefs'),
  write: (value: string) => localStorage.setItem('splitter-fixture-prefs', value),
} : undefined;
const prefs = signal<Prefs>(resizeStore ? loadPrefs(resizeStore, DESIGNS) : { design: 'console', theme: params.get('theme') === 'light' ? 'light' : params.get('theme') === 'terminal' ? 'terminal' : params.get('theme') === 'auto' ? 'auto' : 'console', lang: fixtureLang, weights: { cached: 0.1, output: 5 } });
effect(() => { document.documentElement.dataset.ds = prefs.value.theme; });
if (params.get('view') === 'analytics-24h') effect(() => model.insights.rolling.setComparison(prefs.value.analyticsCompare === true));
mount(document.getElementById('app')!, { model, designs: DESIGNS, prefs, ...(selectionMockVariant ? { selectionMockVariant } : {}), ...(drawerCloseVariant ? { drawerCloseVariant } : {}), setPrefs: (change) => { prefs.value = { ...prefs.value, ...change }; if (resizeStore) savePrefs(resizeStore, prefs.value); }, submitToken: async () => true } as Parameters<typeof mount>[1]);
addEventListener('hashchange', () => model.applyRoute(parseRoute(location.hash)));
if (params.get('shot') === 'app') addEventListener('message', event => {
  if (![...document.querySelectorAll('iframe')].some(frame => frame.contentWindow === event.source)) return;
  if (event.data === 'fixture-app-ready') document.title = 'Ready inside app';
  if (event.data === 'fixture-app-tapped') document.title = 'Tapped inside app';
});
if (params.get('shot') === 'app') { model.applyRoute(initialRoute); await settle(t, db); }

// Synthetic-only theme control; production App preferences still use the existing settings surface.
(window as unknown as { setFixtureTheme: (theme: 'console' | 'light' | 'terminal' | 'auto') => void }).setFixtureTheme = theme => {
  prefs.value = { ...prefs.value, theme };
};

if (panelTabsFixture) Object.assign(window, {
  publishPanelTabsCount() {
    db.details.lead!.pending_replies = { owed_by: { count: 1, exact: true }, asked_by: { count: 0, exact: true } };
    db.replies = [pendingReply('panel-tab-duty', 'child', {kind:'thread',thread_id:'lead'}, 'Synthetic reply duty')];
    t.push({ t: 'changed', thread_ids: ['lead'], list: false, config_changed: false });
  },
});

if (footerFixture) Object.assign(window, {
  async publishFooterState(state: 'not_started' | 'running' | 'completed') {
    const activity = state === 'running' ? 'tools' : state;
    db.threads.lead = summary('lead', { state, activity });
    db.details.lead = details('lead', { state, activity });
    t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: true });
    await settle(t, db);
    return model.selectedRow.peek()?.summary.state;
  },
  loadUnknownFooterThread() {
    footerHistoryHeld = true;
    db.details['loading-fixture'] = details('loading-fixture');
    model.applyRoute({ view: 'conversation', threadId: 'loading-fixture' });
  },
  disconnectFooter() { t.drop(); },
});
