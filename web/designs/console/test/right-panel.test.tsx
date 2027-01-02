import { CONNECTION_STATUS_ID } from '../screens/AppConnection';
import { altChord } from "../../../test/native-key-modifiers";
import { Section } from "../system/section/Section";
import { domPublication } from "../../../test-support/dom-publication";
import { accessibleDescription, buttonAccessibleName, visibleText } from "./fixtures/accessible-name";
import { ConversationUsageSection, UsageSummarySection, PendingDetail } from "../screens/Conversation";
import { useRef } from "preact/hooks";
import { panelFocusReturn, SidePanelBack, SidePanelBinding } from "../screens/SidePanelBinding";
import { ShellboyData } from "../../../data/src/store";
import { RetainedBudget } from "../../../data/src/retained-budget";
import { WebSocketTransport } from "../../../data/src/transport";
import { admitPanelIntent, AppModel } from "../../../ui-core/src/model";
import { noPending } from "../../../ui-core/src/pending";
import { translator } from "../../../ui-core/src/i18n";
import { usageFacts, type UsageFacts } from "../../../ui-core/src/usage";
import { idleScheduler } from "../../../test-support/manual-scheduler";

import { signalArrival } from "../../../test-support/signal-arrival";
import { pendingReply } from "../../../data/test/harness";
// @vitest-environment happy-dom
import { expectSectionAnatomy } from "./fixtures/section-invariant";
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { details, settle, summary, type CallFrame, type FakeOwnerDb } from '../../../data/test/harness';
import type { ServerFrame } from '../../../data/src/protocol';
import type { DesignContext, Prefs } from '../../../ui-core/src';
import { DESIGNS } from '../../registry';
import { loadPrefs, Preferences, type PrefStore } from '../../../ui-core/src/prefs';
import { App } from '../screens/App';

/** layout.css as a browser applies it in a container of `width`; happy-dom does not evaluate container queries. */
const automationHeadings = (host: HTMLElement) => [...host.querySelectorAll('#panel-page-thread :is(h2,h3), #panel-page-thread summary')] as HTMLElement[];
const groupLabel = (heading: HTMLElement) => heading.textContent?.trim().replace(/\s*\d+\+?$/, '') ?? '';
const activityGroup = (host: HTMLElement, heading: string) => {
 const group = automationHeadings(host).find(node => groupLabel(node) === heading)?.closest('[role=region], section');
 if (!group) throw new Error(`Missing Activity group: ${heading}`);
 return group;
};

// Happy DOM does not expose the accessibility tree; named native sections have the implicit region role.
const namedRegion = (root: Element, name: string) => [...root.querySelectorAll('[aria-label]')].find(node => {
 const label = node.getAttribute('aria-label');
 const role = node.getAttribute('role') ?? (node.localName === 'section' && label ? 'region' : undefined);
 return role === 'region' && label === name;
});

function observePublication(root: Element, accepted: () => boolean): Promise<void> {
 if (accepted()) return Promise.resolve();
 return new Promise(resolve => {
  const observer = new MutationObserver(() => { if (accepted()) { observer.disconnect(); resolve(); } });
  observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
 });
}

function threadRead(f: Awaited<ReturnType<typeof setup>>, command: string, cursor?: string) {
 return f.t.request(command, ({args}) => {
  const scoped = args as {thread_id?: string; cursor?: string};
  return (command === 'apps.list' ? (args as {thread?:string}).thread : scoped.thread_id) === 'lead' && scoped.cursor === cursor;
 });
}

function replyFromFixture(f: Awaited<ReturnType<typeof setup>>, call: CallFrame) {
 const result = f.db.answer(call);
 if (result.ok) f.t.ok(call.id, result.result);
 else f.t.ownerError(call.id, result.code, result.message);
}

const interact = (action: () => void) => act(async () => action());

let host: HTMLElement | undefined;
let frameStyle: HTMLStyleElement | undefined;
afterEach(() => { if (host) render(null, host); host?.remove(); host = undefined; frameStyle?.remove(); frameStyle = undefined; });

async function setup(capabilities?: string[], configure?: Parameters<typeof fixtureModel>[0], placement: "dock" | "header" | "band" = "dock") {
 const f=await fixtureModel({route:'conversation',threadId:'lead',lang:'ja',capabilities,realPending:configure?.realPending,pending:configure?.pending,revealPlatform:configure?.revealPlatform,pathBrowse:configure?.pathBrowse,ownerResponds:configure?.ownerResponds ?? (() => true),configure(db){
  db.threads={lead:summary('lead',{cwd:'/fixture/panel'})};
  // History cases supply the selected path they assert; do not render the demo transcript in every mount.
  db.history.lead=[];
  db.details.child=details("child",{title:"Child review Thread"});
  db.details.remote=details("remote",{title:"Remote review Thread"});
  db.details.lead=details('lead',{detail_revision:1,run_id:'run-1',model:'model-a',effort:'high',connection:'test-connection',cwd:'/fixture/panel',pending_replies:{owed_by:{count:1,exact:true},asked_by:{count:1,exact:true}}});
  db.replies = [pendingReply("owed-human", "lead", {kind:"name",name:"human"}, "Need an answer from this conversation"),
    pendingReply("asked-child", "child", {kind:"thread",thread_id:"lead"}, "Waiting for the child Thread"),
    pendingReply("asked-remote", "lead", {kind:"thread",thread_id:"remote"}, "Waiting for the remote Thread")];

  db.replies[0]!.created_at = "2026-11-07T10:19:57.600Z";
  db.work.lead=[{kind:'turn',id:'turn-1',thread_id:'lead',run_id:'run-1',state:'running'},{kind:'shell',id:'shell-running',thread_id:'lead',run_id:'run-1',execution_id:'shell-running',description:'Current verification',command_excerpt:'npm test',state:'running',started_at:'2026-11-21T00:00:00Z'}];
  db.shells.lead=[{execution_id:'shell-running',state:'running',description:'Current verification',command_excerpt:'npm test'}];
  configure?.configure?.(db);
 }});
 const stored:{value:string|null}={value:null};
 const store:PrefStore={read:()=>stored.value,write:value=>{stored.value=value;}};
 const preferences=new Preferences(store,DESIGNS);
 preferences.update(()=>({lang:'ja'}));
 const prefs=preferences.value;
 const context:DesignContext={model:f.model,prefs,updatePrefs:change=>{preferences.update(change);f.model.lang.value=prefs.value.lang;},designs:DESIGNS,submitToken:async()=>false};
 host=document.createElement('div');document.body.append(host);
 if (placement !== "dock") {
  host.dataset.panelTestFrame = placement;
  frameStyle = document.head.appendChild(document.createElement("style"));
  frameStyle.textContent = `[data-panel-test-frame] .shell { --conversation-panel-mode: compact; ${placement === "header" ? "--thread-sidebar-mode: drawer;" : ""} }`;
 }
 Object.defineProperty(host,'clientWidth',{configurable:true,value:1280});
 await act(async()=>{render(<App context={context}/>,host!);});
 Object.defineProperty(host.querySelector(".app"), "clientWidth", { configurable:true, value:1280 });
 return {...f,host,context,prefs,store,stored};
}

async function setupExposedPanelWithCapabilities(capabilities?: string[], configure?: Parameters<typeof fixtureModel>[0]) {
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
   constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
   override observe(node: Element) {
    if (node.matches('[data-panel-root]')) this.callback([], this);
   }
  });
  return setup(capabilities, configure).finally(() => vi.unstubAllGlobals());
}

const setupExposedPanel = (configure?: Parameters<typeof fixtureModel>[0]) => setupExposedPanelWithCapabilities(undefined, configure);


it('renders compact and exact Conversation and Summary token rows from accepted usage', () => {
 const t = translator('en');
 const host = document.createElement('div');
 const counters = (known: number, unknown = 0) => ({ known, unknown, overflow: false });
 const usage: UsageFacts = {
  conversation: { input: counters(12_345), cached: counters(100), output: counters(10) },
  scopeIncomplete: false, attempts: 2, cacheExcluded: 0, cachedPercent: 1,
  summary: { parts: { input: counters(1_239_567, 1), cached: counters(100), output: counters(10) }, incomplete: false, requests: 2 },
 };
 const display = { t, language: 'en' as const, usageUnavailable: t('common.notReadable') };
 const input = (title: string) => {
  const section = host.querySelector(`section[aria-label="${title}"]`)!;
  const term = [...section.querySelectorAll('dt')].find(node => node.textContent === t('usage.input'));
  return term?.nextElementSibling;
 };
 try {
  act(() => render(<><ConversationUsageSection {...display} usage={usage} /><UsageSummarySection {...display} summary={usage.summary} /></>, host));
  for (const [section, compact, exact] of [
   [t('usage.conversation'), '12.3k', '12,345'],
   [t('usage.summary'), 'At least 1.23M', 'At least 1,239,567'],
  ] as const) {
   const row = input(section);
   const visual = row?.querySelector('[aria-hidden="true"]');
   expect(visual?.textContent).toBe(compact);
   expect(visual?.getAttribute('title')).toBe(exact);
   const spoken = [...row?.childNodes ?? []].filter(node => !(node instanceof Element && node.getAttribute('aria-hidden') === 'true'));
   expect(spoken.map(node => node.textContent).join('')).toBe(exact);
   expect(spoken[0]).not.toHaveProperty('hidden', true);
  }
 } finally { act(() => render(null, host)); }
});

it('shows the Summary refresh notice with retained accepted facts', () => {
 const t = translator('en');
 const host = document.createElement('div');
 const summary = usageFacts({ compaction: { requests: 42 } })!.summary;
 try {
  act(() => render(<UsageSummarySection t={t} summary={summary} language="en" usageUnavailable={t('common.notReadable')} refreshFailed />, host));
  expect(host.textContent).toContain('42');
  expect(host.querySelector('[role="alert"] [data-section-slot="status"]')?.textContent).toBe(t('activity.refreshFailed'));
 } finally { act(() => render(null, host)); }
});

it('refuses a stale Pending cancel without admitting a command and shows one plain reason', () => {
 const t = translator('en');
 const host = document.createElement('div');
 const intent = { kind: 'cancel', target: 'pending' } as const;
 const decision = admitPanelIntent('retired-message', intent, 'pending', { items: [] }, false);
 expect(decision.kind).toBe('refused');
 if (decision.kind !== 'refused') throw new Error('stale cancel was admitted for dispatch');
 try {
  act(() => render(<PendingDetail t={t} operation={decision.failure} />, host));
  expect([...host.querySelectorAll('[role="alert"]')].map(node => node.textContent)).toEqual([t('activity.actionRefused')]);
 } finally { act(() => render(null, host)); }
});

it('keeps the held-at-acceptance diagnostic of an own send with its Work pending detail (#539)', () => {
 const t = translator('en');
 const host = document.createElement('div');
 try {
  act(() => render(<PendingDetail t={t} row={{ id: 'own', state: 'held', label: 'Own held send' }} heldAtAcceptance={{ hint: 'Wait for the Turn to end', operationId: 'owner-receipt' }} />, host));
  const fact = host.querySelector('[data-held-at-acceptance] [data-owner-diagnostic]')!;
  expect(fact.textContent).toContain('held');
  expect(fact.textContent).toContain(t('diagnostic.heldAtAcceptance'));
  expect(fact.textContent).toContain('Wait for the Turn to end');
  expect(fact.textContent).toContain('owner-receipt');
  act(() => render(<PendingDetail t={t} row={{ id: 'other', state: 'held', label: 'Not ours' }} />, host));
  expect(host.querySelector('[data-held-at-acceptance]')).toBeNull();
 } finally { act(() => render(null, host)); }
});

it('keeps an archived direct child question in Decisions', async () => {
 const question = pendingReply('archived-question', 'archived-child', { kind: 'name', name: 'human' }, 'Question from the archived child');
 const f = await setupExposedPanel({ realPending: true, configure(db) {
  db.threads.lead = summary('lead', { has_children: false });
  db.threads['archived-child'] = summary('archived-child', {
   parent_thread_id: 'lead', archived_at: '2026-11-21T00:00:00Z',
  });
  db.replies = [question];
 } });
 try {
  const t = f.model.t.value;
  const tab = [...f.host.querySelectorAll<HTMLButtonElement>('[role=tab]')]
   .find(button => button.getAttribute('aria-label')?.startsWith(t('panel.tab.decisions')))!;
  const forYou = () => namedRegion(f.host, t('panel.forYou'));
  await act(async () => tab.click());
  await observePublication(f.host, () => !!forYou()?.textContent?.includes(question.excerpt));
  expect(forYou()?.textContent).toContain(question.excerpt);
  expect(tab.getAttribute('aria-label')).toContain('1');
 } finally { f.model.dispose(); f.data.stop(); }
});

it('keeps an emptied For you card unchanged while the human list re-reads (#530)', async () => {
 const own = pendingReply('own-question', 'lead', { kind: 'name', name: 'human' }, 'Question from this Thread');
 const far = Array.from({ length: 30 }, (_, i) => pendingReply(`far-${i}`, 'far', { kind: 'name', name: 'human' }, `Far question ${i}`));
 const f = await setupExposedPanel({ realPending: true, configure(db) {
  db.threads.lead = summary('lead', { has_children: false });
  db.threads.far = summary('far');
  db.replies = [own, ...far];
 } });
 try {
  const t = f.model.t.value;
  const tab = [...f.host.querySelectorAll<HTMLButtonElement>('[role=tab]')]
   .find(button => button.getAttribute('aria-label')?.startsWith(t('panel.tab.decisions')))!;
  const forYou = () => namedRegion(f.host, t('panel.forYou'));
  // Retry reads the human list again; a list hint no longer does (Studio issue 620).
  const reread = () => f.model.pending.retry?.();
  await act(async () => tab.click());
  await observePublication(f.host, () => !!forYou()?.textContent?.includes(own.excerpt));
  expect(f.model.pending.complete?.value).toBe(false);
  f.db.replies = f.db.replies.filter(row => row.message_id !== own.message_id);
  await interact(reread);
  await observePublication(f.host, () => !!forYou() && !forYou()!.textContent?.includes(own.excerpt) && f.model.pending.loading?.value === false);
  const accepted = forYou()!.outerHTML;
  const held = f.t.request('message.list', call => (call.args as { to?: string }).to === 'human');
  act(reread);
  const read = await held;
  await act(async () => {});
  expect(f.model.pending.loading?.value).toBe(true);
  expect(forYou()!.outerHTML).toBe(accepted);
  await act(async () => replyFromFixture(f, read));
 } finally { f.model.dispose(); f.data.stop(); }
});

it.each(['replied', 'cancelled', 'deleted'] as const)('keeps the scoped answer open on a terminal owner event (%s)', async disposition => {
 const question = pendingReply('child-question', 'child', { kind: 'name', name: 'human' }, 'Choose the lunch count');
 const f = await setupExposedPanel({ realPending: true, ownerResponds: call => call.command !== 'message.reply', configure(db) {
  db.threads.lead = summary('lead', { has_children: true });
  db.threads.child = summary('child', { parent_thread_id: 'lead', title: 'Lunch orders' });
  db.threads.far = summary('far');
  db.replies = [question, pendingReply('out-of-scope', 'far', { kind: 'name', name: 'human' }, 'Other question')];
 } });
 const t = f.model.t.value;
 const row = () => f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="child-question"] [data-panel-row-trigger]');
 const detail = () => f.host.querySelector('[data-panel-detail]');
 const textarea = () => detail()?.querySelector('textarea');
 const answer = () => [...detail()?.querySelectorAll('button') ?? []].find(b => buttonAccessibleName(b) === t('inbox.answerResume'));
 const back = () => detail()?.querySelector<HTMLButtonElement>('.panel-detail-head button');
 const publish = async (outcome: () => boolean, change: () => void) => {
  const seen = domPublication(f.host, outcome);
  try { await act(async () => change()); await seen.promise; } finally { seen.dispose(); }
 };
 const open = () => publish(() => textarea()?.value === 'Seven' && answer()?.getAttribute('aria-disabled') !== 'true', () => row()!.click());
 try {
  await publish(() => !!row(), () => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
  expect(f.host.querySelector('[data-panel-row-id="out-of-scope"]')).toBeNull();
  await act(() => { f.model.pending.editDraft?.(question.message_id, { text: 'Seven' }); });
  await open();
  expect(f.model.route.value).toMatchObject({ view: 'conversation', threadId: 'lead' });
  expect(detail()?.textContent).toContain('Lunch orders');
  await publish(() => !detail() && document.activeElement === row(), () => back()!.click());
  await open();
  const status = t(disposition === 'replied' ? 'convo.relation.replied' : disposition === 'cancelled' ? 'convo.relation.cancelled' : 'common.notReadable');
  await publish(() => detail()?.textContent?.includes(status) === true && !textarea(), () => {
   if (disposition === 'deleted') {
    delete f.db.threads.child;
    delete f.db.details.child;
    f.db.threads.lead = summary('lead', { has_children: false });
    // Keep the exact question pending: only the accepted children cut may block it.
    f.t.push({ t: 'changed', list: true, config_changed: false, thread_ids: ['lead', 'child'] });
   } else {
    const page = f.t.calls('message.list').filter(call => (call.args as { include_change_cursor?: boolean }).include_change_cursor).at(-1)!;
    const unit = 'question-terminal';
    f.db.replies = f.db.replies.filter(reply => reply.message_id !== question.message_id);
    f.t.push({ t: 'named_requests', offer: { reset: false, unit_cursor: unit, changes: { gap: false, facts: [{ recipient: 'human', message_id: question.message_id, disposition }] } } });
    f.t.push({ t: 'named_requests', offer: { request: { page_cursor: `fence-${page.id}`, unit_cursor: unit }, fence: { position: 'before', coverage: 'apply_unit' }, reset: false } });
   }
  });
  expect(textarea()).toBeNull();
  expect(detail()?.textContent).toContain(question.excerpt);
  const heading = () => namedRegion(f.host, t('panel.forYou'))?.querySelector('h2,h3');
  await publish(() => !detail() && document.activeElement === heading(), () => back()!.click());
  expect(row()).toBeNull();
 } finally { f.model.dispose(); f.data.stop(); }
});

it('shows the saved Markdown body in the Decisions detail without changing its list excerpt', async () => {
 const question = pendingReply('saved-question', 'lead', { kind: 'name', name: 'human' }, 'Confirm the route');
 const f = await setupExposedPanel({ realPending: true, configure(db) {
  db.replies = [question];
  db.bodies[question.message_id] = 'Confirm the route\n\nRead the [route plan](https://example.test/route) and [departure file](departure.md).\n\n- Check the departure';
 } });
 try {
  act(() => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
  const row = () => f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="saved-question"] [data-panel-row-trigger]');
  await observePublication(f.host, () => !!row()?.textContent?.includes(question.excerpt));
  expect(row()?.textContent).not.toContain('route plan');
  act(() => row()!.click());
  const body = () => f.host.querySelector('[data-panel-detail] .question-card-text');
  await observePublication(f.host, () => body()?.querySelector('a')?.textContent === 'route plan');
  expect(body()?.querySelector('a')?.getAttribute('href')).toBe('https://example.test/route');
  expect(body()?.querySelector('li')?.textContent).toBe('Check the departure');
  expect(body()?.querySelector('button[title="/fixture/panel/departure.md"]')?.textContent).toBe('departure file');
 } finally { f.model.dispose(); f.data.stop(); }
});

it.each(['busy', 'delivery_unconfirmed'] as const)('shows the Inbox send outcome in the panel (%s)', async code => {
 const question = pendingReply('answer-outcome', 'lead', { kind: 'name', name: 'human' }, 'Confirm the order');
 const f = await setupExposedPanel({ realPending: true, ownerResponds: call => call.command !== 'message.reply', configure(db) { db.replies = [question]; } });
 const t = f.model.t.value;
 const detail = () => f.host.querySelector('[data-panel-detail]');
 const field = () => detail()?.querySelector('textarea');
 const answer = () => [...detail()?.querySelectorAll('button') ?? []].find(button => buttonAccessibleName(button) === t('inbox.answerResume'));
 const ready = () => !!answer() && answer()?.getAttribute('aria-disabled') !== 'true';
 try {
  await act(() => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
  const row = () => f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="answer-outcome"] [data-panel-row-trigger]');
  await observePublication(f.host, () => !!row());
  await act(() => row()!.click());
  await observePublication(f.host, () => !!field());
  await act(() => {
   field()!.value = 'Seven';
   field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await observePublication(f.host, ready);
  const sent = f.t.request('message.reply', ({ args }) => (args as { message_id?: string }).message_id === question.message_id);
  await act(() => answer()!.click());
  const call = await sent;
  await observePublication(f.host, () => answer()?.getAttribute('aria-disabled') === 'true');
  const reread = code === 'delivery_unconfirmed' ? f.t.request('message.list', ({ args }) => (args as { reply_state?: string }).reply_state === 'awaiting') : undefined;
  await act(() => {
   if (reread) f.t.announce(call.id, 'owner-a:reply');
   f.t.ownerError(call.id, code, undefined, reread ? { request_may_have_been_applied: true } : undefined);
  });
  if (reread) {
   const read = await reread;
   await observePublication(f.host, () => answer()?.getAttribute('aria-disabled') === 'true');
   expect(field()?.value).toBe('Seven');
   await act(() => replyFromFixture(f, read));
  }
  await observePublication(f.host, () => ready() && detail()?.textContent?.includes(t('inbox.answerNotAccepted')) === true);
  expect(field()?.value).toBe('Seven');
 } finally { f.model.dispose(); f.data.stop(); }
});

it('keeps focus as an accepted owner page clears the operation-limit reason at Answer', async () => {
 const id = 'lunch-request';
 const queue = Array.from({ length: 80 }, (_, i) => `queued-${i}`);
 const f = await setupExposedPanel({ ownerResponds: call => call.command !== 'message.cancel', configure(db) {
  db.replies = [pendingReply(id, 'child', { kind: 'thread', thread_id: 'lead' }, 'Confirm the order')];
  db.work.lead = queue.map(message_id => ({ kind: 'message', id: message_id, thread_id: 'lead', message_id, state: 'accepted', excerpt: 'Queued message' }));
 } });
 const t = f.model.t.value;
 const card = () => f.host.querySelector('[data-panel-detail] section.q');
 const answer = () => [...card()?.querySelectorAll('button') ?? []].find(button => buttonAccessibleName(button) === t('inbox.answerResume'));
 const describes = (words: string) => !!answer() && accessibleDescription(answer()!) === words;
 const passing = t('inbox.answerEmpty');
 const standing = t('activity.actionLimit');
 try {
  act(() => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
  const row = () => f.host.querySelector<HTMLButtonElement>(`[data-panel-row-id="${id}"] [data-panel-row-trigger]`);
  await observePublication(f.host, () => !!row());
  act(() => row()!.click());
  await observePublication(f.host, () => describes(passing));
  const acceptedQueue = signalArrival(() => f.model.binding.value?.handle?.work.value.value?.items.some(item => item.id === queue[0]) ? true : undefined);
  try { await acceptedQueue.promise; } finally { acceptedQueue.dispose(); }
  act(() => answer()!.focus());
  expect(document.activeElement).toBe(answer());

  for (const messageId of queue) {
   const request = f.t.request('message.cancel', ({ args }) => (args as { message_ids: string[] }).message_ids[0] === messageId);
   let operation!: Promise<void>;
   act(() => { operation = f.model.runPanelOperation(messageId, { kind: 'cancel', target: 'pending' }); });
   const call = await request;
   await act(async () => {
    f.t.ok(call.id, { items: [{ message_id: messageId, outcome: 'cancelled' }] });
    await operation;
   });
   if (describes(standing)) break;
  }
  expect(describes(standing)).toBe(true);
  expect(document.activeElement).toBe(answer());
  expect(visibleText(card()!)).toContain(standing);

  f.db.work.lead = f.db.work.lead!.filter(item => item.id !== queue[0]);
  const read = threadRead(f, 'status');
  act(() => f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false }));
  const call = await read;
  expect(describes(standing)).toBe(true);
  expect(document.activeElement).toBe(answer());
  act(() => replyFromFixture(f, call));
  await observePublication(f.host, () => describes(passing));
  expect(document.activeElement).toBe(answer());
  expect(visibleText(card()!)).not.toContain(standing);
  expect(answer()?.getAttribute('aria-disabled')).toBe('true');
 } finally { f.model.dispose(); f.data.stop(); }
});

it('keeps an archived child question editable but blocks submission when the connection is lost', async () => {
 const question = pendingReply('archived-question', 'child', { kind: 'name', name: 'human' }, 'Confirm the order');
 const f = await setupExposedPanel({ realPending: true, configure(db) {
  db.threads.lead = summary('lead', { has_children: false });
  db.threads.child = summary('child', { parent_thread_id: 'lead', archived_at: '2026-11-07T10:00:00Z' });
  db.replies = [question];
 } });
 const row = () => f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="archived-question"] [data-panel-row-trigger]');
 const detail = () => f.host.querySelector('[data-panel-detail]');
 const field = () => detail()?.querySelector('textarea');
 const send = () => [...detail()?.querySelectorAll('button') ?? []].find(button => button.textContent === f.model.t.value('inbox.answerResume'));
 try {
  await act(() => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
  await observePublication(f.host, () => !!row());
  await act(() => row()!.click());
  await observePublication(f.host, () => !!field());
  await act(() => {
   field()!.value = 'Six';
   field()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(send()?.getAttribute('aria-disabled')).not.toBe('true');
  await act(() => f.t.drop());
  await observePublication(f.host, () => send()?.getAttribute('aria-disabled') === 'true');
  expect(field()?.value).toBe('Six');
  expect(field()?.disabled).toBe(false);
  expect(f.t.calls('message.reply')).toHaveLength(0);
 } finally { f.model.dispose(); f.data.stop(); }
});

it('shares the edited answer with Inbox and does not carry the detail to another Thread', async () => {
 const question = pendingReply('question-to-share', 'lead', { kind: 'name', name: 'human' }, 'Confirm your choice');
 const f = await setupExposedPanel({ realPending: true, configure(db) {
  db.threads.far = summary('far', { title: 'Another conversation' });
  db.details.far = details('far', { title: 'Another conversation' });
  db.replies = [question];
 } });
 const decisions = () => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]');
 const row = () => f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="question-to-share"] [data-panel-row-trigger]');
 const field = () => f.host.querySelector<HTMLTextAreaElement>('[data-panel-detail] textarea');
 const open = async () => {
  await act(() => decisions()!.click());
  await observePublication(f.host, () => !!row());
  await act(() => row()!.click());
  await observePublication(f.host, () => !!field());
 };
 try {
  await open();
  await act(() => {
   field()!.value = 'My choice';
   field()!.dispatchEvent(new Event('input', { bubbles: true }));
   f.model.openInboxQuestion(question.message_id);
  });
  await observePublication(f.host, () => f.host.querySelector<HTMLTextAreaElement>('.inbox textarea')?.value === 'My choice');
  await act(() => f.model.navigate({ view: 'conversation', threadId: 'lead' }));
  await observePublication(f.host, () => !!decisions());
  await open();
  expect(field()?.value).toBe('My choice');
  await act(() => f.model.navigate({ view: 'conversation', threadId: 'far' }));
  await observePublication(f.host, () => f.model.binding.value?.handle?.threadId === 'far' && !f.host.querySelector('[data-panel-detail]'));
  expect(f.host.textContent).not.toContain(question.excerpt);
  expect(f.t.calls('message.reply')).toHaveLength(0);
 } finally { f.model.dispose(); f.data.stop(); }
});

it.each(['pending', 'replied', 'different-recipient', 'retired', 'later-complete'] as const)('qualifies a Decisions request outside the loaded human Inbox page (%s)', async outcome => {
 const target = pendingReply('outside-human', 'lead', { kind: 'name', name: 'human' }, 'The exact older question');
 const newer = Array.from({ length: 16 }, (_, i) => pendingReply(`new-${i}`, 'other', { kind: 'name', name: 'human' }, `Newer question ${i}`));
 const f = await setupExposedPanel({ realPending: true, ownerResponds: () => true, configure(db) { db.replies = [...newer, target]; } });
 const match = (call: {args?: unknown}) => (call.args as {message_id?: string} | undefined)?.message_id === target.message_id;
 try {
  const panelRow = () => f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="outside-human"] button');
  const appeared = domPublication(f.host, () => panelRow()?.textContent?.includes(target.excerpt) === true);
  try {
   await act(() => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
   await appeared.promise;
  } finally { appeared.dispose(); }
  await act(() => panelRow()!.click());
  const button = [...f.host.querySelectorAll<HTMLButtonElement>('[data-panel-detail] button')].find(b => b.textContent?.trim() === f.model.t.value('panel.openInbox'))!;
  const exact = f.t.request('message.get', match);
  await act(() => button.click());
  const receipt = await exact;
  expect(receipt.args).toEqual({ message_id: target.message_id });
  const prefix = domPublication(f.host, () => f.host.querySelector('.qlist')?.textContent?.includes('Newer question 15') === true);
  try { await prefix.promise; } finally { prefix.dispose(); }
  expect(f.host.querySelector('.qlist')?.textContent).not.toContain(target.excerpt);
  expect(f.host.querySelector('.inbox textarea')).toBeNull();
  if (outcome === 'retired') {
   await act(() => f.model.navigate({ view: 'inbox' }));
   await act(async () => f.t.ok(receipt.id, { message_id: target.message_id, thread_id: 'lead', delivery_status: 'applied', named_recipient: 'human', expect_reply: true, reply: { state: 'pending' } }));
   await act(() => f.model.applyRoute({ view: 'inbox', messageId: target.message_id }));
   expect(f.host.querySelector('.qdetail [role="status"]')?.textContent).toBe(f.model.t.value('panel.partial'));
   expect(f.host.querySelector('.inbox textarea')).toBeNull();
   return;
  }
  const questionShown = () => f.host.querySelector('.inbox .question-card-text')?.textContent?.includes(target.excerpt) === true;
  const unavailable = () => f.host.querySelector('.qdetail [role="status"]')?.textContent === f.model.t.value('panel.requestUnavailable');
  const pendingOutcome = outcome === 'pending' || outcome === 'later-complete';
  const admitted = domPublication(f.host, pendingOutcome ? questionShown : unavailable);
  try {
   await act(async () => f.t.ok(receipt.id, { message_id: target.message_id, thread_id: 'lead', delivery_status: 'applied',
    named_recipient: outcome === 'different-recipient' ? 'someone-else' : 'human', expect_reply: true,
    reply: outcome === 'replied' ? { state: 'replied', node_id: 'earlier-answer' } : { state: 'pending' } }));
   await admitted.promise;
  } finally { admitted.dispose(); }
  if (!pendingOutcome) {
   expect(f.host.querySelector('.inbox textarea')).toBeNull();
   return;
  }
  if (outcome === 'later-complete') {
   const refresh = () => {
    const next = f.t.request('message.list', call => (call.args as { to?: string } | undefined)?.to === 'human');
    // Retry reads the human list again; a list hint no longer does (Studio issue 620).
    f.model.pending.retry?.();
    return next;
   };
   const partial = await refresh();
   expect(questionShown()).toBe(true);
   const changed = pendingReply('updated', 'other', { kind: 'name', name: 'human' }, 'Refreshed partial question');
   const partialShown = domPublication(f.host, () => f.host.querySelector('.qlist')?.textContent?.includes(changed.excerpt) === true);
   try {
    await act(async () => f.t.ok(partial.id, { items: [changed], next_cursor: 'partial' }));
    await partialShown.promise;
   } finally { partialShown.dispose(); }
   expect(questionShown()).toBe(true);
   const refused = await refresh();
   const failed = domPublication(f.host, () => f.host.querySelector('.qlist [role="alert"]') !== null);
   try {
    await act(async () => f.t.ownerError(refused.id, 'busy'));
    await failed.promise;
   } finally { failed.dispose(); }
   expect(questionShown()).toBe(true);
   const complete = await refresh();
   const retired = domPublication(f.host, unavailable);
   try {
    await act(async () => f.t.ok(complete.id, { items: [changed] }));
    await retired.promise;
   } finally { retired.dispose(); }
   expect(f.host.querySelector('.inbox textarea')).toBeNull();
   return;
  }

  const answer = f.t.request('message.reply', match);
  await act(() => {
   const field = f.host.querySelector<HTMLTextAreaElement>('.inbox textarea')!;
   field.value = 'Exact answer';
   field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(() => [...f.host.querySelectorAll<HTMLButtonElement>('.inbox button')].find(b => b.textContent?.trim() === f.model.t.value('inbox.answerResume'))!.click());
  const reply = await answer;
  // The owner holds the answer; the question waits for the read the reply starts, and its own read closes it (Studio
  // issue 602).
  f.db.replies = f.db.replies.filter(row => row.message_id !== target.message_id);
  f.db.messages[target.message_id] = { message_id: target.message_id, thread_id: 'lead', delivery_status: 'applied', named_recipient: 'human', expect_reply: true, reply: { state: 'replied', node_id: 'settled-answer' } };
  const settled = domPublication(f.host, () => !f.host.querySelector('.inbox textarea'));
  try {
   await act(async () => f.t.ok(reply.id, { message_id: 'settled-answer', reply_to: target.message_id }));
   await settled.promise;
  } finally { settled.dispose(); }
  expect(f.host.querySelector('.inbox textarea')).toBeNull();
  expect(f.host.querySelector('.qlist')?.textContent).toContain('Newer question 15');

  await act(() => {
   f.model.applyRoute({ view: 'conversation', threadId: 'lead' });
   f.model.applyRoute({ view: 'inbox', messageId: target.message_id });
  });
  expect(f.host.querySelector('.inbox textarea')).toBeNull();
  // Its own read proved it closed, as a definite answer to the handed-off read does.
  expect(f.host.querySelector('.qdetail [role="status"]')?.textContent).toBe(f.model.t.value('panel.requestUnavailable'));
 } finally { f.model.dispose(); }
});

describe('right panel purpose',()=>{
 it('does not refresh hidden Work labels on a clock tick and catches up when opened', async () => {
  const f = await setupExposedPanel();
  // The Decisions badge publishes with the owed read; settle it before watching for clock mutations.
  await observePublication(f.host, () => !!f.host.querySelector('[data-panel-tab="decisions"] .panel-tab-count'));
  const work = f.host.querySelector('#panel-page-work')!;
  const at = Date.parse('2026-11-21T00:00:00Z');
  const row = work.querySelector('[data-panel-row-id="shell-running"]')!;
  const root = work.closest('[data-panel-root]')!;
  const delivered: MutationRecord[] = [];
  const observer = new MutationObserver(records => delivered.push(...records));
  observer.observe(root, { childList: true, characterData: true, attributes: true, subtree: true });
  const mutations = () => [...delivered.splice(0), ...observer.takeRecords()];
  try {
   await act(() => { f.model.now.value = at + 5_000; });
   const before = row.textContent;
   mutations();
   await act(() => { f.model.now.value = at + 15_000; });
   expect(mutations().length).toBeGreaterThan(0);
   expect(row.textContent).not.toBe(before);
   const visible = row.textContent;
   await act(() => { f.context.updatePrefs(() => ({ panelCollapsed: true })); });
   expect(f.host.querySelector('[data-panel-root]')).toBe(root);
   mutations();
   await act(() => { f.model.now.value = at + 65_000; });
   expect(mutations()).toHaveLength(0);
   await act(() => { f.context.updatePrefs(() => ({ panelCollapsed: false })); });
   const reopened = root.querySelector('#panel-page-work [data-panel-row-id="shell-running"]');
   expect(reopened?.textContent).toBeTruthy();
   expect(reopened?.textContent).not.toBe(visible);
  } finally { observer.disconnect(); f.model.dispose(); }
 });

 it('shows saved definition facts without treating missing facts as Off or a skipped run as an execution', async () => {
  const at = '2026-11-21T00:00:00Z';
  const base = { enabled: false, cwd: '/fixture', description: null, latest: null };
  const schedule = { ...base, schedule_id: 'sched', command: 'echo schedule', cron: '0 9 * * *', at: null, next_at: null };
  let scheduleFacts: Record<string, unknown> = { last_skipped_at: at, notify: ['skipped'] };
  const latest = { execution_id: 'exec', state: 'stopped', exit_code: null, end_reason: 'explicit_stop', started_at: at, ended_at: at, output_tail: '' };
  const f = await setupExposedPanel({ configure(db) {
   const fallback = db.answer.bind(db);
   db.answer = call => {
    if (call.command === 'schedule.list') return { ok: true, result: { thread_id: 'lead', items: [{ ...schedule, ...scheduleFacts }] } };
    if (call.command === 'service.list') return { ok: true, result: { thread_id: 'lead', items: [
     { ...base, service_id: 'svc', name: 'tracker', command: 'echo service', description: 'Tracks issues', latest },
     { ...base, service_id: 'unnamed', name: null, command: 'echo unnamed', latest: { ...latest, end_reason: null } },
    ] } };
    return fallback(call);
   };
  } });
  const t = f.model.t.value;
  const hint = () => f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
  const detail = () => f.host.querySelector('[data-panel-detail]')!;
  const fact = (label: string) => [...detail().querySelectorAll('dt')].find(dt => dt.textContent === label)?.nextElementSibling?.textContent;
  const open = async (id: string) => {
   const button = f.host.querySelector<HTMLButtonElement>(`[data-panel-row-id="${id}"] .panel-list-main`)!;
   await interact(() => button.click());
  };
  const back = () => interact(() => detail().querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
  try {
   await interact(() => f.model.setPanelTab('thread'));
   await interact(hint);
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=svc]'));
   const services = activityGroup(f.host, t('service.heading'));
   expect(services.textContent).toContain('tracker');
   expect(services.textContent).toContain('echo service');
   expect(services.textContent).toContain('echo unnamed');
   await open('svc');
   expect([...detail().querySelectorAll('h2,h3')].map(node => node.textContent)).toContain('tracker');
   expect(fact(t('schedule.description'))).toBe('Tracks issues');
   expect(fact(t('schedule.command'))).toBe('echo service');
   expect(fact(t('schedule.endReason'))).toBe('explicit_stop');
   await back();
   await open('unnamed');
   expect(fact(t('schedule.endReason'))).toBeUndefined();
   await back();
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=sched]'));
   await open('sched');
   expect(fact(t('schedule.lastSkipped'))).toBe(new Date(at).toLocaleString('ja', { dateStyle: 'medium', timeStyle: 'short' }));
   expect(fact(t('schedule.notifySkipped'))).toBe(t('schedule.on'));
   expect(fact(t('schedule.result'))).toBe(t('schedule.none'));
   scheduleFacts = { last_skipped_at: null, notify: [] };
   await interact(hint);
   await observePublication(f.host, () => fact(t('schedule.notifySkipped')) === t('schedule.off'));
   expect(fact(t('schedule.lastSkipped'))).toBeUndefined();
   expect(fact(t('schedule.notifySkipped'))).toBe(t('schedule.off'));
   scheduleFacts = {};
   await interact(hint);
   await observePublication(f.host, () => fact(t('schedule.notifySkipped')) === undefined);
   expect(fact(t('schedule.notifySkipped'))).toBeUndefined();
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it.each([1280,390])('reads definitions on hints and uses exact Activity commands at %i', async width => {
  const original = ResizeObserver;
  let reveal: (() => void) | undefined;
  vi.stubGlobal('ResizeObserver', class extends original {
    constructor(cb: ResizeObserverCallback) { super(cb); reveal = () => cb([], this); }
    override observe(node: Element) { if (node.matches('[data-panel-root]') && width === 1280) reveal?.(); }
  });
  const f=await setup(undefined, undefined, width === 390 ? "header" : "dock");
  const at='2026-11-21T00:00:00Z';
  let schedules=[{schedule_id:'sched',enabled:true,cron:'0 9 * * *',next_at:at,cwd:'/fixture',command:'echo test',description:'Schedule fixture',latest:{state:'running',started_at:at,output_tail:'sample output'}}];
  let service={service_id:'svc',enabled:false,cwd:'/fixture',command:'echo service',description:'Service fixture',latest:null};
  const answer=f.db.answer.bind(f.db);
  f.db.answer=call=>{
   if(call.command==='schedule.list') return {ok:true,result:{thread_id:'lead',items:schedules}};
   if(call.command==='service.list') return {ok:true,result:{thread_id:'lead',items:[service]}};
   if(/^(schedule|service)\./.test(call.command)) return {ok:true,result:{}};
   return answer(call);
  };
  const hint=()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
  const click=(selector:string)=>f.host.querySelector<HTMLButtonElement>(selector)!.click();
  const schedule='[data-panel-row-id="sched"]';
  const serviceRow='[data-panel-row-id="svc"]';
  try {
   if(width===390) await interact(()=>click('[data-conversation-header] .shell-toggle-panel'));
   else await interact(hint);
   const shown = width === 390 ? f.host.querySelector('[data-phone-panel]')! : f.host;
   await observePublication(f.host, () => !!shown.querySelector('#panel-page-work [data-panel-row-id=shell-running]'));
   expect(shown.querySelector('#panel-page-work [data-panel-row-id="shell-running"]')).not.toBeNull();
   await interact(() => f.model.setPanelTab('thread'));
   const list=shown.querySelector('#panel-page-thread')!;
   await observePublication(f.host, () => !!list.querySelector(schedule) && !!list.querySelector(serviceRow));
   const opener=list.querySelector<HTMLButtonElement>(`${schedule} .panel-list-main`)!;
   const nextSchedule = threadRead(f, 'schedule.list');
   act(hint);
   const held = await nextSchedule;
   expect(list.querySelector(`${schedule} .panel-list-main`)).toBe(opener);
   expect(namedRegion(list, f.model.t.value('schedule.heading'))?.textContent).not.toContain(f.model.t.value('common.loading'));
   const menuButton=list.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"][aria-label="Schedule fixture の操作"]')!;
   const choose=async (label:string)=>{
    await interact(()=>menuButton.click());
    const menu=document.getElementById(menuButton.getAttribute('aria-controls')!);
    expect(menu?.getAttribute('role')).toBe('menu');
    await interact(()=>[...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item=>item.textContent?.trim()===label)!.click());
   };
   await act(async()=>menuButton.click());
   await act(async()=>{
    const menu=document.getElementById(menuButton.getAttribute('aria-controls')!);
    const off=[...menu!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item=>item.textContent?.trim()==='オフにする')!;
    // A held read is not a state: the action decides from the accepted schedule (#530).
    expect(off.getAttribute('aria-disabled')).not.toBe('true');
    expect(menu!.textContent).not.toContain(f.model.t.value('activity.actionRefused'));
   });
   await act(async () => replyFromFixture(f, held));
   await act(async () => menuButton.click());
   await interact(()=>opener.click());
   await observePublication(f.host, () => f.host.querySelector('[data-panel-detail] pre.log.boxed')?.textContent === 'sample output');
   const log=f.host.querySelector<HTMLPreElement>('[data-panel-detail] pre.log.boxed');
   expect(log?.textContent).toBe('sample output');
   expect(log?.tabIndex).toBe(0);
   await interact(()=>click('[data-panel-back]'));
   expect(document.activeElement).toBe(opener);
   expect(opener.textContent).toContain('オン');
   const disable = f.t.request('schedule.disable', call => (call.args as {schedule_id:string}).schedule_id === 'sched');
   await choose('オフにする');
   await act(async () => f.t.ok((await disable).id, {}));
   expect(opener.textContent).toContain('オン');
   schedules=[{...schedules[0]!,enabled:false}]; await interact(hint);
   await observePublication(f.host, () => !!opener.textContent?.includes('オフ'));
   expect(opener.textContent).toContain('オフ');
   const enable = f.t.request('schedule.enable', call => (call.args as {schedule_id:string}).schedule_id === 'sched');
   await choose('オンにする');
   await act(async () => f.t.ok((await enable).id, {}));
   const start = f.t.request('service.start', call => (call.args as {service_id:string}).service_id === 'svc');
   await interact(()=>click(`${serviceRow} button[aria-label="Service fixture を開始"]`));
   await act(async () => f.t.ok((await start).id, {}));
   service={...service,enabled:true}; await interact(hint);
   await observePublication(f.host, () => !!f.host.querySelector(`${serviceRow} button[aria-label="Service fixture を停止"]`));
   const stop = f.t.request('service.stop', call => (call.args as {service_id:string}).service_id === 'svc');
   await interact(()=>click(`${serviceRow} button[aria-label="Service fixture を停止"]`));
   await act(async () => f.t.ok((await stop).id, {}));
   await choose('スケジュールを削除');
   const dialog=f.host.querySelector('[role="alertdialog"]')!;
   expect(dialog.textContent).toContain('実行中ならシェルを停止');
   schedules=[{...schedules[0]!,description:'Refreshed schedule'}];
   await interact(hint);
   await observePublication(f.host, () => !!dialog.textContent?.includes('Refreshed schedule'));
   expect(dialog.textContent).toContain('Refreshed schedule');
   const remove=[...dialog.querySelectorAll('button')].find(button=>(button.getAttribute('aria-label') ?? button.textContent?.trim())==='スケジュールを削除');
   expect(remove).toBeDefined();
   const removal = f.t.request('schedule.remove', call => (call.args as {schedule_id:string}).schedule_id === 'sched');
   await interact(()=>remove!.click());
   await act(async () => f.t.ok((await removal).id, {}));
   await interact(()=>opener.click());
   schedules=[]; await interact(hint);
   await observePublication(f.host, () => !list.querySelector(schedule));
   expect(list.querySelector(schedule)).toBeNull();
   expect(f.host.querySelector('[data-panel-detail] [data-section-slot=empty]')?.textContent).toBe(f.model.t.value('panel.emptyList'));
   await interact(()=>click('[data-panel-back]'));
   expect(f.host.querySelector('[data-panel-detail]')).toBeNull();
  } finally {f.model.dispose();f.data.stop();vi.unstubAllGlobals();}
 });

 it.each([1280,390])('lists read-only Context commands, pages and follows Thread hints at %i', async width => {
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
   constructor(private readonly reveal: ResizeObserverCallback) { super(reveal); }
   override observe(node: Element) { if (width === 1280 && node.matches('[data-panel-root]')) this.reveal([], this); }
  });
  let definitions = [
   {name:'Workspace summary',command:'./scripts/workspace-summary',timeout_ms:250},
   {name:'Project notes',command:'./scripts/project-notes',timeout_ms:500},
  ];
  const f=await setup(undefined,{configure(db){
   const answer=db.answer.bind(db);
   db.answer=call=>{
    if (call.command!=='context.list') return answer(call);
    const {thread_id,cursor}=call.args as {thread_id:string;cursor?:string};
    const offset=cursor==='later'?1:0;
    return {ok:true,result:{thread_id,items:definitions.slice(offset,offset+1),next_cursor:definitions.length>offset+1?'later':null}};
   };
  }}, width === 390 ? "header" : "dock");
  const t=f.model.t.value;
  const panel=()=>width===390 ? f.host.querySelector<HTMLElement>('[data-phone-panel]')! : f.host;
  const group=()=>activityGroup(panel(),t('contextCommands.heading'));
  const detail=()=>panel().querySelector('[data-panel-detail]');
  try {
   if(width===390) {
    await interact(()=>f.host.querySelector<HTMLButtonElement>('[data-conversation-header] .shell-toggle-panel')!.click());
   }
   await interact(() => f.model.setPanelTab('thread'));
   await observePublication(f.host, () => !!namedRegion(panel(), t('contextCommands.heading'))?.textContent?.includes('Workspace summary'));
   expect(group().textContent).toContain('Workspace summary');
   expect(group().querySelector('[data-section-slot=show-all]')).toBeNull();
   const more=[...group().querySelectorAll('button')].find(button=>buttonAccessibleName(button) === t('section.showMore'))!;
   await interact(()=>more.click());
   await observePublication(f.host, () => group().textContent!.includes('Project notes'));
   const opener=[...group().querySelectorAll('button')].find(button=>button.textContent?.trim()==='Project notes')!;
   await interact(()=>opener.click());
   expect(detail()?.textContent).toContain('./scripts/project-notes');
   expect(detail()?.textContent).toContain('500 ms');
   if(width===390) expect(detail()?.closest('[data-phone-panel]')).not.toBeNull();
   const hint=()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
   const nextContext = threadRead(f, 'context.list');
   act(hint);
   const held = await nextContext;
   const status=()=>detail()?.querySelector('[role="status"]')?.textContent;
   expect(status()).toBeUndefined();
   expect(detail()?.textContent).toContain('./scripts/project-notes');
   expect(detail()?.textContent).toContain('500 ms');
   await interact(()=>f.t.okRaw(held.id, {thread_id:'child',items:[{name:'Wrong Thread command',command:'wrong',timeout_ms:500}],next_cursor:null}));
   await observePublication(f.host, () => status() === t('activity.refreshFailed'));
   expect(status()).toBe(t('activity.refreshFailed'));
   expect(detail()?.textContent).toContain('./scripts/project-notes');
   expect(detail()?.textContent).toContain('500 ms');
   await interact(()=>panel().querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(group().textContent).toContain(t('activity.refreshFailed'));
   expect(group().textContent).not.toContain('different Thread');
   expect(group().textContent).not.toContain('Wrong Thread command');
   expect(group().textContent).not.toContain(t('panel.emptyList'));
   await interact(()=>opener.click());
   definitions=[definitions[0]!,{name:'Project notes',command:'./scripts/updated-notes',timeout_ms:750}];
   await interact(()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   await observePublication(f.host, () => !!detail()?.textContent?.includes('./scripts/updated-notes'));
   expect(detail()?.textContent).toContain('./scripts/updated-notes');
   expect(detail()?.textContent).toContain('750 ms');
   expect(status()).toBeUndefined();
   await interact(()=>panel().querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(document.activeElement).toBe(opener);
   await interact(()=>opener.click());
   definitions=[];
   await interact(()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   await observePublication(f.host, () => !!detail()?.textContent?.includes(t('contextCommands.unavailable')));
   expect(detail()?.textContent).toContain(t('contextCommands.unavailable'));
   await interact(()=>panel().querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(namedRegion(panel(), t("contextCommands.heading"))?.textContent).toContain(t("panel.emptyList"));
  } finally { f.model.dispose();f.data.stop();vi.unstubAllGlobals(); }
 });

 it.each([['automation', false], ['automation', true], ['apps', false], ['apps', true]] as const)('keeps %s identical across a held hint (rows=%s)', async (surface, populated) => {
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
   constructor(private readonly reveal: ResizeObserverCallback) { super(reveal); }
   override observe(node: Element) { if (node.matches('[data-panel-root]')) this.reveal([], this); }
  });
  const f = await setup(undefined, {configure(db) {
   const answer = db.answer.bind(db);
   db.work.lead = populated ? [...(db.work.lead ?? []), {kind:'message',id:'pending',message_id:'pending',thread_id:'lead',state:'accepted',excerpt:'Review this'}] : [];
   const definitions = { enabled: false, cwd: '/fixture', command: 'echo fixture', latest: null };
   const pages = {
    'context.list': [{name:'Notes',command:'echo notes',timeout_ms:500}],
    'service.list': [{...definitions,service_id:'service',description:'Fixture service'}],
    'schedule.list': [{...definitions,schedule_id:'schedule',description:'Fixture schedule',cron:'0 9 * * *'}],
   };
   db.answer = call => call.command === 'apps.list' ? {ok:true,result:{apps:populated ? [{name:'board',title:'Fixture board',thread:'lead'}] : []}}
    : Object.hasOwn(pages, call.command)
    ? {ok:true,result:{thread_id:'lead',items:populated ? pages[call.command as keyof typeof pages] : [],next_cursor:populated && call.command === 'context.list' ? 'context-next' : null}}
    : answer(call);
  }});
  const automationSections = [
   ['service.heading', 'service.list'], ['schedule.heading', 'schedule.list'], ['contextCommands.heading', 'context.list'],
  ] as const;
  const sections = surface === 'apps' ? [['view.apps', 'apps.list']] as const : automationSections;
  try {
   await interact(() => { if (surface === 'apps') f.model.applyRoute({view:'apps',threadId:'lead'}); else f.model.setPanelTab('thread'); });
   const work = f.host.querySelector('#panel-page-thread')!;
   const namedFacts = (failed = false) => {
    if (surface === 'apps') {
     if (populated) expect(f.host.textContent).toContain('Fixture board');
     else for (const key of ['apps.empty', 'apps.emptyBody', 'apps.templates'] as const) {
      const text = f.model.t.value(key);
      if (!failed) expect(f.host.textContent).toContain(text);
      else expect(f.host.textContent).not.toContain(text);
     }
     return;
    }
    for (const [key, fact, empty] of [['service.heading', 'Fixture service', 'panel.emptyList'], ['schedule.heading', 'Fixture schedule', 'panel.emptyList'], ['contextCommands.heading', 'Notes', 'panel.emptyList']] as const) {
     const card = namedRegion(work, f.model.t.value(key));
     if (populated) expect(card?.textContent).toContain(fact);
     else expect(card?.textContent).toContain(f.model.t.value(empty));

    }
   };
   const acceptedFacts = () => surface === 'apps'
    ? !!f.host.textContent?.includes(populated ? 'Fixture board' : f.model.t.value('apps.empty'))
    : ([['service.heading', 'Fixture service', 'panel.emptyList'], ['schedule.heading', 'Fixture schedule', 'panel.emptyList'], ['contextCommands.heading', 'Notes', 'panel.emptyList']] as const).every(([heading, title, empty]) =>
     namedRegion(work, f.model.t.value(heading))?.textContent?.includes(populated ? title : f.model.t.value(empty)));
   await observePublication(f.host, acceptedFacts);
   namedFacts();
   const hint = () => f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
   const reads = () => Promise.all(sections.map(([,command]) => threadRead(f, command)));
   const pending = reads();
   act(hint);
   const held = await pending;
   namedFacts();
   await interact(() => held.forEach(call => replyFromFixture(f, call)));
   await observePublication(f.host, acceptedFacts);
   namedFacts();
   if (surface === 'apps' && !populated) {
    const nextApps = threadRead(f, 'apps.list');
    await interact(() => [...f.host.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === f.model.t.value('common.refresh'))!.click());
    const refresh = await nextApps;
    namedFacts();
    await interact(() => f.t.ownerError(refresh.id, 'io_failed'));
   await observePublication(f.host, () => !!f.host.textContent?.includes(f.model.t.value('section.namedStale', { subject: f.model.t.value('view.apps') })));
    expect(f.host.textContent).toContain(f.model.t.value('section.namedStale', { subject: f.model.t.value('view.apps') }));
    namedFacts(true);
   }
   if (surface === 'automation' && populated) {
    const refreshRead = threadRead(f, 'context.list');
    act(hint);
    const refresh = await refreshRead;
    const start = [...work.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === f.model.t.value('service.startNamed', { name: 'Fixture service' }))!;
    // A held read is not a state: Start decides from the accepted service list (#530).
    expect(start.getAttribute('aria-disabled')).not.toBe('true');
    expect(work.textContent).not.toContain(f.model.t.value('activity.actionRefused'));
    const context = activityGroup(f.host, f.model.t.value('contextCommands.heading'));
    expect(context.querySelector('[data-section-slot=show-all]')).toBeNull();
    const more = [...context.querySelectorAll('button')].find(button => buttonAccessibleName(button) === f.model.t.value('section.showMore'))!;
    expect(more.disabled).toBe(false);
    await interact(() => more.click());
    const nextPage = threadRead(f, 'context.list', 'settled-next');
    await interact(() => f.t.ok(refresh.id, {thread_id:'lead',items:[{name:'Notes',command:'echo notes',timeout_ms:500}],next_cursor:'settled-next'}));
    const continuation = await nextPage;
    await interact(() => f.t.ok(continuation.id, {thread_id:'lead',items:[{name:'More notes',command:'echo more',timeout_ms:500}],next_cursor:null}));
   await observePublication(f.host, () => !!work.textContent?.includes('More notes'));
    expect(work.querySelector('[data-panel-row-id="More notes"]')).not.toBeNull();
   }
  } finally { f.model.dispose(); f.data.stop(); vi.unstubAllGlobals(); }
 });

 it.each(['refresh', 'continuation'] as const)('shows saved Context list status during a held %s', async mode => {
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
   constructor(private readonly reveal: ResizeObserverCallback) { super(reveal); }
   override observe(node: Element) { if (node.matches('[data-panel-root]')) this.reveal([], this); }
  });
  const f = await setup();
  const t = f.model.t.value;
  const group = () => namedRegion(f.host, t('contextCommands.heading'))!;
  const opened = group;
  const status = () => opened()?.querySelector('[data-section-slot="status"]')?.textContent;
  const hint = () => f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
  const button = (name: string) => [...opened()!.querySelectorAll('button')].find(node => buttonAccessibleName(node) === name)!;
  try {
   const first = threadRead(f, 'context.list');
   act(() => f.model.setPanelTab('thread'));
   const initial = await first;
   await observePublication(f.host, () => !!group());
   act(() => f.t.ok(initial.id, {thread_id:'lead', items:mode === 'refresh' ? [{name:'Saved notes',command:'echo notes',timeout_ms:500}] : [],next_cursor:mode === 'refresh' ? null : 'next'}));
   if (mode === 'refresh') await observePublication(f.host, () => !!opened()?.textContent?.includes('Saved notes'));
   else {
    await observePublication(f.host, () => !!button(t('section.showMore')));
    expect(group().querySelector('[data-section-slot=show-all]')).toBeNull();
   }
   const cursor = mode === 'continuation' ? 'next' : undefined;
   const action = mode === 'continuation' ? () => button(t('section.showMore')).click() : hint;
   const failed = threadRead(f, 'context.list', cursor);
   act(action);
   const failure = await failed;
   if (mode === 'continuation') await observePublication(f.host, () => status() === t('common.loading'));
   act(() => f.t.ownerError(failure.id, 'internal', 'List failed'));
   await observePublication(f.host, () => status() === t('activity.refreshFailed'));
   const next = threadRead(f, 'context.list', cursor);
   act(action);
   const accepted = await next;
   expect(opened()?.textContent).not.toContain(t('panel.emptyList'));
   if (mode === 'refresh') {
    expect(status()).toBe(t('activity.refreshFailed'));
    expect(opened()?.textContent).toContain('Saved notes');
   }
   act(() => f.t.ok(accepted.id, {thread_id:'lead',items:[],next_cursor:null}));
   await observePublication(f.host, () => !!opened()?.textContent?.includes(t('panel.emptyList')));
  } finally { f.model.dispose(); f.data.stop(); vi.unstubAllGlobals(); }
 });

 it.each([
  ['service.list', 'service.heading', 'panel.emptyList'],
  ['schedule.list', 'schedule.heading', 'panel.emptyList'],
 ] as const)('shows the accepted empty %s in its named section', async (command, heading, empty) => {
  const f = await setupExposedPanel();
  const t = f.model.t.value;
  const group = () => namedRegion(f.host, t(heading));
  const first = f.t.request(command, call => (call.args as {thread_id:string}).thread_id === 'lead');
  try {
   act(() => f.model.setPanelTab('thread'));
   const call = await first;
   await observePublication(f.host, () => !!group());
   const opened = group;
   expect(opened()?.textContent).not.toContain(t(empty));
   act(() => f.t.ok(call.id, {thread_id:'lead',items:[],next_cursor:null}));
   await observePublication(f.host, () => !!opened()?.textContent?.includes(t(empty)));
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('publishes loading, accepted rows, and accepted empty in the named Context commands section', async () => {
  const f = await setupExposedPanelWithCapabilities();
  const owner = f.data.owner.peek();
  expect(owner.state).toBe('connected');
  const t = f.model.t.value;
  const subject = () => namedRegion(f.host, t('contextCommands.heading'));
  const card = subject;
  const first = f.t.request('context.list', call => (call.args as { thread_id: string }).thread_id === 'lead');
  try {
   act(() => f.model.setPanelTab('thread'));
   const call = await first;
   await observePublication(f.host, () => card()?.querySelector('[role="status"]')?.textContent === t('common.loading'));
   expect(card()?.textContent).not.toContain(t('panel.emptyList'));
   act(() => f.t.ok(call.id, {thread_id:'lead', items:[{name:'Accepted command',command:'echo notes',timeout_ms:500}]}));
   await observePublication(f.host, () => !!card()?.textContent?.includes('Accepted command'));
   const removal = f.t.request('context.list', next => (next.args as {thread_id:string}).thread_id === 'lead');
   act(() => f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   const empty = await removal;
   expect(card()?.textContent).toContain('Accepted command');
   act(() => f.t.ok(empty.id, {thread_id:'lead',items:[],next_cursor:null}));
   await observePublication(f.host, () => !!card()?.textContent?.includes(t('panel.emptyList')));
   const peer = namedRegion(f.host, t('service.heading'));
   expect(peer?.parentElement).toBe(subject()?.parentElement);
   expect(subject()?.parentElement?.closest('.sect, .sect-group')).toBeNull();
  } finally { f.model.dispose(); f.data.stop(); }
 });


 it('uses the selected execution for Inspector Stop and falls back when another tab takes it', async () => {
  const f = await setupExposedPanelWithCapabilities(['history.window', 'events.thread_execution']);
  const text = f.model.t.value;
  const menu = () => f.host.querySelector<HTMLButtonElement>(`#panel-page-work [aria-label="${text('activity.runningActions')}"]`);
  const publish = (selection: number, runId: string | null) => f.t.push({t:'execution',selection,execution:{
    thread_id:'lead',run_id:runId,turn_id:runId ? 'live-turn' : null,recovering:false,
  }});
  try {
   const select = f.t.sent.find(frame => frame.t === 'execution_select' && frame.thread_id === 'lead');
   if (!select || select.t !== 'execution_select') throw new Error('missing selected demand');
   await signalArrival(() => f.model.details.value?.run_id === 'run-1' ? true : undefined).promise;
   expect(menu()).toBeNull();
   const detailReads = f.t.calls('thread.get').length;
   act(() => publish(select.selection, 'wait-run'));
   await observePublication(f.host, () => menu() !== null);
   expect(f.model.controls.value?.interruptTurn).toEqual({ turnId: 'live-turn' });
   expect(f.t.calls('thread.get')).toHaveLength(detailReads);
   await interact(() => menu()!.click());
   await interact(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find(item => item.textContent === text('action.stopEverythingConfirm'))!.click());
   const stop = f.t.request('run.stop', request => (request.args as {run_id:string}).run_id === 'wait-run');
   await interact(() => [...f.host.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')]
      .find(button => button.textContent === text('action.stopEverything'))!.click());
   act(() => f.t.ownerError((f.t.calls('run.stop').at(-1))!.id,'run_not_running','Settled'));
   expect((await stop).args).toMatchObject({run_id:'wait-run'});
   act(() => publish(select.selection, null));
   await observePublication(f.host, () => menu() === null);
   expect(f.model.controls.value?.interruptTurn).toEqual({ reason: 'action.stopRefused' });
   act(() => f.t.push({t:'execution_selection', selection:select.selection, owned:false}));
   await observePublication(f.host, () => menu() !== null);
   expect(f.model.details.value?.run_id).toBe('run-1');
   act(() => f.model.openThread('lead'));
   const renewed = f.t.sent.filter(frame => frame.t === 'execution_select').at(-1);
   expect(renewed).toMatchObject({thread_id:'lead',selection:select.selection + 1});
   act(() => publish(select.selection, 'retired-run'));
   expect(f.model.controls.value?.interruptTurn).toEqual({ reason: 'recovery.retryChecking' });
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('captures the Run ID and opener through Activity confirmation when thread details change', async () => {
  const f=await setup();
  const hint=()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
  const text=f.model.t.value;
  try {
   f.db.threads.lead=summary('lead',{state:'completed'});
   await act(async()=>{hint();});
   await observePublication(f.host, () => !!f.host.querySelector(`[aria-label="${text('activity.runningActions')}"]`));
   const trigger=[...f.host.querySelectorAll<HTMLButtonElement>('#panel-page-work button')].find(button=>button.getAttribute('aria-label')===text('activity.runningActions'));
   expect(trigger).toBeDefined();
   await act(async()=>trigger!.click());
   const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent === text('action.stopEverythingConfirm'));
   expect(item).toBeDefined();
   await act(async()=>item!.click());
   expect(f.host.querySelector('[role="alertdialog"]')?.textContent).toContain(text('action.stopEverythingDescription'));
   f.db.details.lead={...f.db.details.lead!,run_id:'replacement-run'};
   await act(async()=>{hint();});
   const dialog = f.host.querySelector('[role="alertdialog"]')!;
   const confirm = [...dialog.querySelectorAll('button')].find(button => button.textContent === text('action.stopEverything'));
   expect(confirm).toBeDefined();
   const stopping = f.t.request('run.stop', call => (call.args as {run_id:string}).run_id === 'run-1');
   act(() => confirm!.click());
   const stop = await stopping;
   act(() => f.t.ownerError(stop.id,'run_not_running','Run is no longer live'));
   await observePublication(f.host, () => !!f.host.querySelector('footer.status [data-band-notice="error"]')?.textContent?.includes(text("refusal.action.run.stop")));
   expect(f.host.querySelector('footer.status [data-band-notice="error"]')?.textContent).toContain(text("refusal.action.run.stop"));
   expect(trigger?.isConnected).toBe(true);
   expect(document.activeElement).toBe(trigger);
  } finally {f.model.dispose();f.data.stop();}
 });


 it.each(['thread', 'work'] as const)('publishes Decisions count before the tab is opened from %s', async first => {
  const items = signal<import('../../../ui-core/src/pending').PendingItem[]>([]);
  const f = await setupExposedPanel({ pending: { ...noPending, items, complete: signal(true), loaded: signal(true) } });
  const tab = () => f.host.querySelector('[data-panel-tab="decisions"] .panel-tab-count')?.textContent;
  const panel = () => f.host.querySelector('#panel-page-decisions:not([hidden])');
  try {
   act(() => f.model.setPanelTab(first));
   expect(panel()).toBeNull();
   act(() => { items.value = [{ id: 'accepted-duty', threadId: 'lead', question: 'An accepted duty', askedAt: undefined }]; });
   // One accepted duty for you plus the fixture's one owed request.
   await observePublication(f.host, () => tab() === '2');
   const before = tab();
   act(() => f.model.setPanelTab('decisions'));
   await observePublication(f.host, () => panel()?.textContent?.includes('An accepted duty') === true);
   expect(panel()?.querySelector('.sect-count')?.textContent).toBe('1');
   expect(tab()).toBe(before);
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('keeps accepted shell membership while Thread detail advances and admits the replacement status cut', async () => {
  const f=await setup(undefined, undefined, "header");
  const work=()=>f.host.querySelector('#panel-page-work:not([hidden])');
  const row=()=>work()?.querySelector('[data-panel-row-id="shell-running"]');
  try {
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-conversation-header] .shell-toggle-panel')!.click());
   await observePublication(f.host,()=>!!row());
   const read=threadRead(f,'status');
   f.db.details.lead={...f.db.details.lead!,run_id:'replacement-run'};
   f.db.work.lead=[];
   act(()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   const refresh=await read;
   await observePublication(f.host,()=>f.model.details.value?.run_id==='replacement-run');
   expect(row()).not.toBeNull();
   expect(row()?.closest('section')?.querySelector('.sect-count')?.textContent).toBe('1');
   expect(work()?.querySelector('[role=status], [data-section-slot=continuation]')).toBeNull();
   await act(async()=>f.t.ok(refresh.id,{items:[]}));
   await observePublication(f.host,()=>!!work()?.textContent?.includes(f.model.t.value('panel.emptyList')));
   expect(row()).toBeNull();
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it.each(['connected', 'reconnect'] as const)('keeps a background shell through another Run until its committed end (%s)', async end => {
  const f = await setup(undefined, { configure(db) { db.work.lead = []; db.shells.lead = []; } }, "header");
  const section = () => f.host.querySelector('#panel-page-work:not([hidden]) section[aria-label="' + f.model.t.value('panel.liveWork') + '"]');
  const row = () => section()?.querySelector('[data-panel-row-id="background-shell"]');
  const hint = () => f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false });
  const shell = { kind: 'shell', id: 'background-shell', thread_id: 'lead', run_id: 'run-1', execution_id: 'background-shell', state: 'running', started_at: '2026-11-21T00:00:00Z' };
  const firstTurn = { kind: 'turn', id: 'turn-1', thread_id: 'lead', run_id: 'run-1', state: 'running' };
  const cut = async (items: typeof f.db.work[string], visible: () => boolean, whilePending?: () => void) => {
   const workRead = threadRead(f, 'status');
   act(hint);
   const call = await workRead;
   whilePending?.();
   await act(() => f.t.ok(call.id, { items }));
   await observePublication(f.host, visible);
  };
  const pending = (id: string) => ({ kind: 'message', id, message_id: id, thread_id: 'lead', state: 'accepted', excerpt: id });
  const pendingVisible = (id: string) => () => f.host.querySelector(`#panel-page-work:not([hidden]) [data-panel-row-id="${id}"]`)?.textContent?.includes(id) === true;
  const shown = (count = '1') => {
   expect(row()).not.toBeNull();
   expect(section()?.querySelector('.sect-count')?.textContent).toBe(count);
   expect(section()?.textContent).not.toContain(f.model.t.value('panel.partial'));
  };
  try {
   await act(async () => f.host.querySelector<HTMLButtonElement>('[data-conversation-header] .shell-toggle-panel')!.click());
   await observePublication(f.host, () => section()?.textContent?.includes(f.model.t.value('panel.emptyList')) === true);
   expect(row()).toBeNull();
   if (end === 'reconnect') {
    await cut([shell], () => !!row()); shown();
    const owner = f.data.owner.peek();
    if (owner.state !== 'connected') throw new Error('Expected the fixture owner to be connected');
    await interact(() => f.t.drop()); expect(row()).not.toBeNull();
    const reopened = threadRead(f, 'status');
    await interact(() => { f.t.open(); f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', data_dir: '/temp/owner-a', owner }); });
    const resumed = await reopened;
    expect(row()).not.toBeNull();
    await act(() => f.t.ok(resumed.id, { items: [] }));
    await observePublication(f.host, () => !row() && section()?.querySelector('.sect-count')?.textContent === '0');
    return;
   }
   f.db.shells.lead = Array.from({ length: 200 }, (_, index) => ({ execution_id: `newer-${index}`, state: 'completed' }));
   const placement = f.t.request('shell.get', call => (call.args as { execution_id: string }).execution_id === shell.id);
   await cut([firstTurn, shell], () => !!row());
   shown();
   const exact = await placement;
   await act(async () => f.t.ok(exact.id, { execution_id: shell.id, thread_id: 'lead', state: 'running', foreground: false }));
   await cut([shell, pending('after-first-turn')], pendingVisible('after-first-turn'), shown); shown('2');
   const secondTurn = { ...firstTurn, id: 'turn-2', run_id: 'run-2' };
   await cut([secondTurn, shell, pending('during-second-run')], pendingVisible('during-second-run'), () => shown('2')); shown('2');
   await observePublication(f.host, () => row()?.querySelector('[data-section-slot="placement"]')?.getAttribute('aria-label') === f.model.t.value('work.background')
     && !!row()?.querySelector('.execution-line__time')?.textContent);
   const action = f.model.t.value('action.shellStop');
   await interact(() => row()!.querySelector<HTMLButtonElement>(`button[aria-label="${f.model.t.value('action.shellMenu')}"]`)!.click());
   await interact(() => [...document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === action)!.click());
   const stop = f.t.request('shell.stop', call => (call.args as { execution_id: string }).execution_id === shell.id);
   await interact(() => document.body.querySelector<HTMLButtonElement>('[role="alertdialog"] .work-sheet-confirmation')!.click());
   const mutation = await stop;
   expect(mutation.args).toEqual({ execution_id: shell.id });
   await act(async () => f.t.ok(mutation.id, { accepted: true }));
   shown('2'); // An accepted stop request is not a committed end.
   await cut([secondTurn], () => !row(), () => shown('2'));
   expect(row()).toBeNull();
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('retains pending Activity rows and the tab count while status refreshes', async () => {
  const f=await setup(undefined, undefined, "header");
  const hint=()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
  const row=()=>f.host.querySelector('#panel-page-work:not([hidden]) [data-panel-row-id="pending"]');
  const count=()=>f.host.querySelector('[data-panel-tab="work"] .panel-tab-count')?.textContent;
  const sectionCount=()=>row()?.closest('section')?.querySelector('.sect-count')?.textContent;
  const activity=()=>f.host.querySelector('#panel-page-work:not([hidden])')?.textContent;
  const text=f.model.t.value;
  try {
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-conversation-header] .shell-toggle-panel')!.click());
   const sheet=f.host.querySelector<HTMLDialogElement>('dialog.work-sheet[open]')!;
   expect(sheet.open).toBe(true);
   f.db.bodies.pending='Pending fixture message';
   f.db.work.lead=[{kind:'message',id:'pending',message_id:'pending',thread_id:'lead',state:'held'}];
   await act(async()=>{hint();});
   await observePublication(f.host, () => !!row()?.textContent?.includes('Pending fixture message'));
   expect(row()?.textContent).toContain('Pending fixture message');
   expect(count()).toBe('1');
   expect(count()).toBe(sectionCount());
   // The footer held row summarizes the held message; its per-message Cancel lives in the Work detail (#539).
   const queued=()=>f.host.querySelector('[data-conversation-row="held"]')?.outerHTML;
   const accepted=queued();
   expect(accepted).toContain('Pending fixture message');
   expect(f.host.querySelector('[data-conversation-row="held"] [data-stable-value=count]')?.textContent).toBe('1');
   f.db.work.lead=[];
   const workRead = threadRead(f, 'status');
   act(hint);
   const refresh = await workRead;
   // A Work refresh in flight changes nothing visible on the held row (#530).
   expect(queued()).toBe(accepted);
   expect(row()?.textContent).toContain('Pending fixture message');
   expect(count()).toBe('1');
   expect(count()).toBe(sectionCount());
   expect(row()!.closest('section')!.querySelector('[role=status], [data-section-slot=continuation]')).toBeNull();
   expect(activity()).not.toContain(text('work.stale'));
   await act(async()=>row()!.querySelector<HTMLButtonElement>('[data-panel-row-trigger]')!.click());
   expect(sheet.open).toBe(true);
   const detail=sheet.querySelector<HTMLElement>('[data-panel-detail]')!;
   expect(detail.textContent).toContain('Pending fixture message');
   const cancel=[...detail.querySelectorAll<HTMLButtonElement>('button')].find(item=>item.textContent===text('work.cancel'));
   expect(cancel?.getAttribute('aria-disabled')).not.toBe('true');
   expect(detail.textContent).not.toContain(text('activity.actionRefused'));
   await act(async()=>sheet.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(row()?.textContent).toContain('Pending fixture message');
   expect(count()).toMatch(/^1\+?$/);
   expect(count()).toBe(sectionCount());
   expect(activity()).not.toContain(text('work.stale'));
   expect(row()!.closest('section')!.querySelector('p.muted')).toBeNull();
   await act(async () => replyFromFixture(f, refresh));
   await observePublication(f.host, () => row() === null);
   expect(row()).toBeNull();
   expect(count()).toBeUndefined();
   expect(f.host.querySelector('#panel-page-work:not([hidden])')!.querySelector(`button[aria-label="${text('activity.runningActions')}"]`)).not.toBeNull();
  } finally {f.model.dispose();f.data.stop();}
 });

 it('still refuses the held Cancel when the Work read fails', async () => {
  const f=await setup(undefined, undefined, "header");
  const hint=()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});
  const text=f.model.t.value;
  const cancel=()=>[...f.host.querySelectorAll<HTMLButtonElement>('[data-panel-detail] button')].find(item=>item.textContent===text('work.cancel'));
  const trigger=()=>f.host.querySelector<HTMLButtonElement>('#panel-page-work [data-panel-row-id="pending"] [data-panel-row-trigger]');
  try {
   f.db.bodies.pending='Pending fixture message';
   f.db.work.lead=[{kind:'message',id:'pending',message_id:'pending',thread_id:'lead',state:'held'}];
   await act(async()=>{hint();});
   // The footer held row opens the Work tab; the row opens that message's detail with Cancel (#539).
   await observePublication(f.host, () => !!f.host.querySelector('[data-conversation-row="held"] [data-status-description]')?.textContent?.includes('Pending fixture message'));
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-conversation-row="held"]')!.click());
   expect(f.model.panelTab.value).toBe('work');
   await observePublication(f.host, () => !!trigger());
   await act(async()=>trigger()!.click());
   await observePublication(f.host, () => !!cancel());
   expect(cancel()!.getAttribute('aria-disabled')).not.toBe('true');
   const workRead = threadRead(f, 'status');
   act(hint);
   const failed = await workRead;
   expect(cancel()!.getAttribute('aria-disabled')).not.toBe('true'); // in flight: not the refusal
   await act(async () => f.t.ownerError(failed.id, 'internal', 'work read failed'));
   await observePublication(f.host, () => cancel()?.getAttribute('aria-disabled') === 'true');
   expect(document.getElementById(cancel()!.getAttribute('aria-describedby')!)?.textContent).toBe(text('activity.actionRefused'));
  } finally {f.model.dispose();f.data.stop();}
 });

 it.each([
  { id: 'reply-needed', headingKey: 'panel.heading.reply_needed', filter: 'owed_by_thread_id', received: true },
  { id: 'awaiting-reply', headingKey: 'panel.heading.awaiting_reply', filter: 'asked_by_thread_id', received: false },
 ] as const)('keeps the $id badge and rows on the same accepted directional cut', async ({ headingKey, filter, received }) => {
  const row = (id: string, text: string) => pendingReply(id, received ? 'child' : 'lead',
   { kind: 'thread', thread_id: received ? 'lead' : 'child' }, text);
  const partialPage = { items: [row('original', 'Original request')], next_cursor: 'more-requests' };
  const replacementPage = { items: [row('replacement', 'Replacement request')] };
  const matchesDirection = (call: { command: string; args?: unknown }) =>
   call.command === 'message.list' && (call.args as Record<string, unknown>)[filter] === 'lead';
  const f = await setup(undefined, { configure(db) {
   db.details.lead!.pending_replies = { owed_by: { count: 41, exact: true }, asked_by: { count: 42, exact: true } };
   const answer = db.answer;
   db.answer = call => matchesDirection(call) ? { ok: true, result: partialPage } : answer(call);
  } });
  const tab = () => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!;
  const panel = () => f.host.querySelector(`#panel-page-decisions section[aria-label="${f.model.t.value(headingKey)}"]`)!;
  // The tab badge counts for-you plus owed_by (#546); here for-you is unconfirmed, so the one owed row is a lower bound.
  const tabName = `${f.model.t.value('panel.tab.decisions')} 1+`;
  const retained = () => {
   expect(tab().getAttribute('aria-label')).toBe(tabName);
   expect(panel().textContent).toContain('Original request');
   expect(panel().querySelector('.sect-count')?.textContent).toBe('1+');
   expect(panel().querySelector('[data-section-slot=show-all]')).toBeNull();
   expect(panel().querySelector('[data-section-slot=continuation]')?.textContent).toBe(f.model.t.value('section.showMore'));
   expect(panel().textContent).not.toContain('Replacement request');
  };
  try {
   await act(async () => { tab().click();  });
   await observePublication(f.host, () => !!panel()?.textContent?.includes('Original request'));
   retained();
   const pending = f.t.request('message.list', call => call.selected_instance === undefined && matchesDirection(call));
   act(() => f.t.push({ t: 'changed', config_changed: false, thread_ids: ['lead'], list: false }));
   const request = await pending;
   retained();
   const page = signalArrival(() => f.model.replyPages.presentation(received ? 'owed_by' : 'asked_by').page.items.some(row => row.message_id === 'replacement') ? true : undefined);
   try { await act(async () => { f.t.ok(request.id, replacementPage); await page.promise; }); }
   finally { page.dispose(); }
   expect(tab().getAttribute('aria-label')).toBe(tabName);
   expect(panel().textContent).toContain('Replacement request');
   expect(panel().querySelector('[role=status]')).toBeNull();
   expect([...f.host.querySelectorAll('#panel-page-decisions [role=status]')].every(status => status.closest('section[aria-label]') !== null)).toBe(true);
   expect(panel().textContent).not.toContain('Original request');
  } finally { f.model.dispose(); f.data.stop(); }
 });


 it('resolves owed model sender titles from reply-page candidates and shows the header fallback id', async () => {
  const f=await setup();
  try {
   f.db.replies=[pendingReply("owed-model","child",{kind:"thread",thread_id:"lead"},"Question from child")];
   await act(async()=>{f.t.push({t:"changed",config_changed:false,thread_ids:["lead"],list:false});});
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id="owed-model"]')?.textContent?.includes('Child review Thread'));
   const row=f.host.querySelector('[data-panel-row-id="owed-model"]')!;
   expect(row.textContent).toContain("Child review Thread");
   expect(row.textContent).not.toContain(f.model.t.value("convo.modelSender"));
  } finally {f.model.dispose();f.data.stop();}
 });

 it('shows model sender short id when the sender-title resolver is unresolved', async () => {
  const f=await setup();
  try {
   f.db.replies=[pendingReply("owed-model","missing-child",{kind:"thread",thread_id:"lead"},"Question from child")];
   await act(async()=>{f.t.push({t:"changed",config_changed:false,thread_ids:["lead"],list:false});});
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id="owed-model"]')?.textContent?.includes('missing-'));
   const row=f.host.querySelector('[data-panel-row-id="owed-model"]')!;
   expect(row.textContent).toContain(f.model.t.value("convo.modelSender"));
   expect(row.textContent).toContain("missing-");
  } finally {f.model.dispose();f.data.stop();}
 });

 it('reads back a reply detail inside the right-panel sheet', async () => {
  const f=await setup(undefined, undefined, "band");
  try {
   await act(async()=>f.host.querySelector<HTMLButtonElement>('.status .shell-toggle-slot .shell-toggle-panel')!.click());
   const sheet=f.host.querySelector<HTMLDialogElement>('dialog.work-sheet[open]')!;
   await act(async()=>sheet.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
   await observePublication(f.host, () => !!sheet.querySelector('[data-panel-row-id=owed-human]'));
   await act(async()=>sheet.querySelector<HTMLButtonElement>('[data-panel-row-id="asked-child"] button')!.click());
   const detail=sheet.querySelector('#panel-page-decisions [data-panel-detail]')!;
   expect(detail).not.toBeNull();
   expect(detail.querySelector('textarea')).not.toBeNull();
   await observePublication(f.host, () => !!detail.querySelector('a[href="#/conversation/child"]'));
   const links=[...detail.querySelectorAll<HTMLAnchorElement>('a')];
   expect(links.find(a=>a.textContent?.trim()==='Child review Thread')?.getAttribute('href')).toBe('#/conversation/child');
   expect(links.find(a=>a.textContent?.trim()==='t-lead')?.getAttribute('href')).toBe('#/conversation/lead');
  } finally {f.model.dispose();f.data.stop();}
 });

 it.each([true, false])('reveals the queued History message from Work (already visible: %s)', async visible => {
  const id = 'history-queued';
  const message = 'Queued through the composer';
  const f = await setup(['history.window'], { ownerResponds: call => call.command !== 'message.send', configure(db) {
   db.history.lead = [{ node_id: 'saved', kind: 'user', excerpt: 'Saved History' }];
   db.historyRevisions.lead = 1;
  } });
  try {
   await observePublication(f.host, () => f.host.querySelector('.scroll')?.textContent?.includes('Saved History') === true);
   const send = f.t.request('message.send', call => (call.args as {text?: string}).text === message);
   await act(async () => {
    const composer = f.host.querySelector<HTMLTextAreaElement>('[data-conversation-composer]')!;
    composer.value = message;
    composer.dispatchEvent(new Event('input', { bubbles: true }));
    composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
   });
   const call = await send;
   const target = () => f.host.querySelector<HTMLElement>(`.scroll [data-canonical-queued="${id}"]`);
   await act(async () => {
    f.t.announce(call.id, 'queued-fixture-operation');
    f.t.ok(call.id, { thread_id: 'lead', message_id: id });
    f.db.work.lead!.push({kind: 'message', id, message_id: id, thread_id: 'lead', state: 'accepted', excerpt: message});
    f.t.push({t: 'changed', config_changed: false, thread_ids: ['lead'], list: false});
    f.host.querySelector<HTMLButtonElement>('[data-panel-tab="work"]')!.click();
   });
   const work = () => f.host.querySelector<HTMLButtonElement>(`#panel-page-work [data-panel-row-id="${id}"] [data-panel-row-trigger]`);
   await observePublication(f.host, () => !!target() && !!work());
   const row = target()!;
   expect(row.textContent).toContain(message);
   const box = row.closest<HTMLElement>('.scroll')!;
   Object.defineProperties(box, { scrollHeight: { value: 400 }, clientHeight: { value: 100 } });
   box.getBoundingClientRect = () => new DOMRect(0, 0, 500, 100);
   box.querySelector<HTMLElement>('.vspace')!.getBoundingClientRect = () => new DOMRect(0, -box.scrollTop, 500, 400);
   row.getBoundingClientRect = () => new DOMRect(0, (visible ? 330 : 250) - box.scrollTop, 500, 20);
   await act(async () => { box.scrollTop = 300; box.dispatchEvent(new Event('scroll')); });
   expect(f.host.querySelector('.jump-newest')).toBeNull();
   const top = row.getBoundingClientRect().top;
   await act(async () => work()!.click());
   expect(document.activeElement).toBe(row);
   expect(box.scrollTop).toBe(visible ? 300 : 250);
   expect(row.getBoundingClientRect().top).toBe(visible ? top : 0);
   if (visible) expect(f.host.querySelector('.jump-newest')).toBeNull();
   else expect(f.host.querySelector('.jump-newest')).not.toBeNull();
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('names request details and their Back actions separately and translates delivery states', async () => {
  const f=await setupExposedPanelWithCapabilities(['attachment.list.page']);
  const answer=f.db.answer.bind(f.db);
  const attachment=(id:string,delivery_status:string)=>({attachment_id:id,source_node_id:`source-${id}`,thread_id:'lead',path:`/fixture/${id}.txt`,kind:'file',delivery_status,selected:true,managed:false});
  f.db.answer=call=>call.command==='attachment.list'
   ? {ok:true,result:{items:[attachment('applied-file','applied'),attachment('held-file','held'),attachment('cancelled-file','cancelled')]}} : answer(call);
  try {
   f.db.work.lead!.push({kind:'message',id:'queued',thread_id:'lead',message_id:'queued',state:'accepted',excerpt:'Queued'});
   await act(async()=>{f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});});
   const t=f.model.t.value;
   const open=async(tabName:string,regionName:string,name:string)=>{
    const tab=[...f.host.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(button=>{
     const label=button.getAttribute('aria-label');
     return label===tabName || label?.startsWith(`${tabName} `);
    })!;
    await act(async()=>tab.click());
    const panel=document.getElementById(tab.getAttribute('aria-controls')!)!;
    const region=()=>namedRegion(panel, regionName);
    await observePublication(f.host, () => !!region()?.textContent?.includes(name));
    const row=[...(region()?.querySelectorAll('button') ?? [])].find(button=>button.textContent?.includes(name));
    expect(row, name).toBeDefined();
    await act(async()=>row!.click());
    return {panel,row:row!};
   };
   const returnFromRequest=async(panel:HTMLElement,tabName:string,listName:string,question:string)=>{
    const detail=namedRegion(panel,'依頼の詳細');
    if (!detail) throw new Error('Missing named request detail region');
    const backName=t('panel.backToTab',{tab:tabName});
    const back=[...detail.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===backName);
    expect(back,backName).toBeDefined();
    const headings=[...detail.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')];
    expect(headings.map(heading=>heading.getAttribute('aria-label') ?? heading.textContent?.trim())).not.toContain(tabName);
    await act(async()=>back!.click());
    expect(namedRegion(panel,'依頼の詳細')).toBeUndefined();
    expect(panel.hidden).toBe(false);
    const list=namedRegion(panel,listName);
    expect([...list?.querySelectorAll('button') ?? []].some(button=>button.textContent?.includes(question))).toBe(true);
   };
   const {panel:owed}=await open(t('panel.tab.decisions'),t('panel.heading.reply_needed'),'Waiting for the child Thread');
   expect(owed.textContent).toContain('Waiting for the child Thread');
   expect(owed.querySelector('[data-panel-detail] [role=img][aria-label="あなた待ち"]')).toBeNull();
   expect(owed.textContent).not.toContain('返信待ち');

   const partyLink=(detail:HTMLElement,name:string)=>[...detail.querySelectorAll<HTMLAnchorElement>('a')].find(link=>link.textContent?.trim()===name);
   await observePublication(f.host, () => !!partyLink(owed,'Child review Thread'));
   expect(partyLink(owed,'Child review Thread')?.getAttribute('href')).toBe('#/conversation/child');
   expect(partyLink(owed,'t-lead')?.getAttribute('href')).toBe('#/conversation/lead');
   await returnFromRequest(owed,t('panel.tab.decisions'),t('panel.heading.reply_needed'),'Waiting for the child Thread');
   const {panel:asked}=await open(t('panel.tab.decisions'),t('panel.heading.awaiting_reply'),'Need an answer from this conversation');
   expect(asked.textContent).toContain('Need an answer from this conversation');
   expect(asked.querySelector('[data-panel-detail] [role=img][aria-label="あなた待ち"]')).not.toBeNull();
   expect(asked.textContent).toContain(t("inbox.recipientYou"));
   expect(partyLink(asked,t("inbox.recipientYou"))).toBeUndefined();
   expect(partyLink(asked,'t-lead')?.getAttribute('href')).toBe('#/conversation/lead');
   await returnFromRequest(asked,t('panel.tab.decisions'),t('panel.heading.awaiting_reply'),'Need an answer from this conversation');
   const {panel:sentThread}=await open(t('panel.tab.decisions'),t('panel.heading.awaiting_reply'),'Waiting for the remote Thread');
   await observePublication(f.host, () => !!sentThread.textContent?.includes('Remote review Thread'));
   expect(sentThread.textContent).toContain(`${t('inbox.to')} Remote review Thread`);
   expect(partyLink(sentThread,'Remote review Thread')?.getAttribute('href')).toBe('#/conversation/remote');
   await act(async()=>f.model.setPanelTab('work'));
   const queued=f.host.querySelector<HTMLButtonElement>('#panel-page-work [data-panel-row-id="queued"] [data-panel-row-trigger]')!;
   expect(queued.textContent).toContain('受付済み');
   await act(async()=>queued.click());
   const queuedDetail=f.host.querySelector<HTMLElement>('#panel-page-work [data-panel-detail]')!;
   expect(queuedDetail.textContent).toContain('受付済み');
   await act(async()=>queuedDetail.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   for (const [name,state] of [['applied-file.txt','反映済み'],['held-file.txt','保留中'],['cancelled-file.txt','取消済み']] as const) {
    const {panel,row}=await open(t('panel.tab.outputs'),t('panel.attachments'),name);
    expect(panel.textContent).toContain(name);
    expect(panel.textContent).toContain(state);
    const back=[...panel.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===t('panel.backToTab',{tab:t('panel.tab.outputs')}));
    expect(back).toBeDefined();
    await act(async()=>back!.click());
    expect(document.activeElement).toBe(row);
   }
  } finally {f.model.dispose();f.data.stop();}
 });

 it('keeps the known party visible while resolving an off-list recipient', async () => {
  const f = await setup();
  try {
   const t = f.model.t.value;
   const remote = f.t.request('thread.get', call => (call.args as {thread_id:string}).thread_id === 'remote');
   const tab = [...f.host.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(button => button.getAttribute('aria-label')?.startsWith(t('panel.tab.decisions')))!;
   await act(async () => { tab.click();  });
   const panel = document.getElementById(tab.getAttribute('aria-controls')!)!;
   await observePublication(f.host, () => !!panel.textContent?.includes('Waiting for the remote Thread'));
   const row = [...panel.querySelectorAll('button')].find(button => button.textContent?.includes('Waiting for the remote Thread'))!;
   await act(async () => { row.click();  });
   const link = (title: string) => [...panel.querySelectorAll('a')].find(a => a.textContent?.trim() === title);
   expect(link('t-lead')?.getAttribute('href')).toBe('#/conversation/lead');
   expect(panel.textContent).toContain(t('inbox.titleUnavailable'));
   expect(panel.querySelector('a[href="#/conversation/remote"]')).toBeNull();
   const held = await remote;
   await act(async () => replyFromFixture(f, held));
   await observePublication(f.host, () => !!link('Remote review Thread'));
   expect(link('Remote review Thread')?.getAttribute('href')).toBe('#/conversation/remote');
   expect(link('t-lead')?.getAttribute('href')).toBe('#/conversation/lead');
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('keeps both committed Outputs sections unchanged while their replacements are held', async () => {
  const commands = ['artifact.list', 'attachment.list'] as const;
  const f = await setupExposedPanelWithCapabilities(['artifact.list.page', 'attachment.list.page'], {
   ownerResponds: call => !commands.some(command => command === call.command),
  });
  const page = f.host.querySelector('#panel-page-outputs')!;
  const titles = ['artifact.band', 'panel.attachments'].map(key => f.model.t.value(key as 'artifact.band' | 'panel.attachments'));
  const facts = () => titles.map(title => namedRegion(page, title)?.textContent);
  const reserve = () => Promise.all(commands.map(command => threadRead(f, command)));
  const hint = () => f.t.push({t:'changed', config_changed:false, thread_ids:['lead'], list:false});
  try {
   const first = reserve();
   await interact(() => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click());
   const initial = await first;
   expect(facts().every(text => !text?.includes(f.model.t.value('panel.emptyList')))).toBe(true);
   await interact(() => initial.forEach(call => f.t.ok(call.id, {items:[]})));
   await observePublication(page, () => facts().every(text => text?.includes(f.model.t.value('panel.emptyList'))));
   const accepted = facts();
   for (const text of accepted) expect(text).toContain(f.model.t.value('panel.emptyList'));
   const pending = reserve();
   await act(async () => { hint(); await pending; });
   const held = await pending;
   expect(facts()).toEqual(accepted);
   const at = '2026-11-21T00:00:00Z';
   await interact(() => {
    f.t.ok(held[0]!.id, {items:[{artifact_id:'report',thread_id:'lead',created_at:at,updated_at:at,
     latest:{version:1,title:'Report',uri:'/fixture/report.md',mime:'text/markdown',created_at:at}}]});
    f.t.ok(held[1]!.id, {items:[]});
   });
   await observePublication(page, () => !!facts()[0]?.includes('Report'));
   const replaced = facts();
   expect(replaced[0]).toContain('Report');
   expect(replaced[0]).not.toContain(f.model.t.value('panel.emptyList'));
   expect(replaced[1]).toEqual(accepted[1]);
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('keeps the accepted Outputs empty words over connection loss and return', async () => {
  const f = await setupExposedPanelWithCapabilities(['artifact.list.page', 'attachment.list.page'], {
   ownerResponds: call => call.command !== 'attachment.list',
  });
  const page = f.host.querySelector('#panel-page-outputs')!;
  const t = f.model.t.value;
  const attachments = () => namedRegion(page, t('panel.attachments'));
  const caption = () => attachments()?.querySelector('[data-section-slot="empty"]')?.textContent;
  const connection = () => f.host.querySelector(`#${CONNECTION_STATUS_ID}`)?.textContent;
  try {
   const initial = threadRead(f, 'attachment.list');
   await interact(() => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click());
   const call = await initial;
   expect(attachments()).toBeTruthy();
   expect(caption()).toBeUndefined();
   await interact(() => f.t.ok(call.id, {items: []}));
   await observePublication(page, () => caption() === t('panel.emptyList'));
   await observePublication(f.host, () => connection() === t('conn.connected'));
   const owner = f.data.owner.peek();
   if (owner.state !== 'connected') throw new Error('Expected a connected fixture owner');
   await interact(() => f.t.drop());
   await observePublication(f.host, () => connection() === t('conn.reconnecting') || connection() === t('conn.disconnected'));
   expect(caption()).toBe(t('panel.emptyList'));
   await interact(() => { f.t.open(); f.t.push({ t: 'hello', enrolled_owner: null, bridge_version: '0.0.1', data_dir: '/temp/owner-a', owner }); });
   await observePublication(f.host, () => connection() === t('conn.connected'));
   expect(caption()).toBe(t('panel.emptyList'));
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it.each(['finder', null] as const)('keeps artifact order and handles reveal capability %s', async platform => {
  let succeeds = false;
  const fetchArtifact = vi.fn(async (_path: string, init?: RequestInit) => init?.method === 'POST'
    ? succeeds || (init.body && JSON.parse(String(init.body)).action === 'preview') ? new Response(null, {status: 204})
      : Response.json({code: 'file_unavailable'}, {status: 404})
    : Response.json(null, {status: 500}));
  vi.stubGlobal('fetch', fetchArtifact);
  const original = ResizeObserver;
  let reveal: (() => void) | undefined;
  vi.stubGlobal('ResizeObserver', class extends original {
    constructor(cb: ResizeObserverCallback) { super(cb); reveal = () => cb([], this); }
    override observe(node: Element) { if (node.matches('[data-panel-root]')) reveal?.(); }
  });
  const f=await setup(['attachment.list.page','artifact.list.page'], {revealPlatform: platform, pathBrowse: 'available'});
  const at='2026-11-21T00:00:00Z';
  const version=(n:number,title:string)=>({version:n,title,uri:`/fixture/notes-${n}.md`,mime:'text/markdown',created_at:at});
  const row=(id:string,n:number,title:string)=>({artifact_id:id,thread_id:'lead',created_at:at,updated_at:at,latest:version(n,title)});
  let latest=row('z',2,'Report');
  let failed=false;
  const answer=f.db.answer.bind(f.db);
  f.db.answer=call=>{
   if(call.command==='attachment.list') return {ok:true,result:{items:[]}};
   if(failed && (call.command==='artifact.list' || call.command==='artifact.get')) return {ok:false,code:'cursor_expired',message:'Retained cut expired'};
   if(call.command==='artifact.list') return {ok:true,result:{items:[latest,row('a',1,'Diagram')]}};
   if(call.command==='artifact.get') {
    const {version:n}=call.args as {version?:number};
    const {latest:_,...identity}=latest;
    return n ? {ok:true,result:{...identity,version:version(n,'Draft')}}
     : {ok:true,result:{...latest,versions:{items:[{version:latest.latest.version,created_at:at},{version:1,created_at:at}]}}};
   }
   return answer(call);
  };
  const page=f.host.querySelector('#panel-page-outputs')!;
  try {
   await interact(()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click());
   await observePublication(f.host, () => !!page.querySelector('[data-panel-row-id=z]') && !!page.querySelector('[data-panel-row-id=a]'));
   expect([...page.querySelectorAll('[data-panel-row-id]')].map(el=>el.getAttribute('data-panel-row-id'))).toEqual(['z','a']);
   const artifacts = [...page.querySelectorAll('section')].find(section => section.getAttribute('aria-label') === f.model.t.value('artifact.band'));
   expect(artifacts?.textContent).toContain('Diagram');
   expectSectionAnatomy(page, 1);
   expect(page.querySelector('[data-panel-row-id="z"]')?.textContent).toContain('v2');
   expect(page.querySelector('[data-panel-row-id="a"]')?.textContent).not.toContain('v1');
   const revealRow = page.querySelector<HTMLButtonElement>('[data-panel-row-id="z"] button[aria-label="Finderで表示"]');
   expect(!!revealRow).toBe(platform === 'finder');
   if (revealRow) {
    await interact(() => revealRow.click());
   await observePublication(f.host, () => !!page.querySelector('[data-panel-row-id="z"] + * [role="alert"]'));
    expect(page.querySelector('[data-panel-row-id="z"] + * [role="alert"]')?.textContent).toContain(f.model.t.value('fileLink.unavailable'));
    const request = fetchArtifact.mock.calls.find(([path, init]) => path === '/artifact-reveal' && init?.method === 'POST');
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({thread_id:'lead',artifact_id:'z',version:2});
    expect(page.querySelector('[data-panel-detail]')).toBeNull();
    const selector = '[data-panel-row-id="z"] + * [data-file-action-status][role="status"]';
    const region = page.querySelector(selector);
    expect(region?.textContent).toBe('');
    expect(region?.hasAttribute('hidden')).toBe(false);
    expect(region?.hasAttribute('aria-hidden')).toBe(false);
    expect(region?.classList.contains('file-action-words')).toBe(false);
    succeeds = true;
    await interact(() => revealRow.click());
   await observePublication(f.host, () => !!page.querySelector(selector)?.textContent);
    const toast = page.querySelector(selector);
    expect(toast).toBe(region);
    expect(toast?.classList.contains('file-action-words')).toBe(true);
    expect(toast?.textContent).toBe(f.model.t.peek()('artifact.reveal.revealed'));
    expect(page.querySelector('[data-panel-row-id="z"] + * [role="alert"]')).toBeNull();
   }
   await interact(()=>page.querySelector<HTMLButtonElement>('[data-panel-row-id="z"] button')!.click());
   await observePublication(f.host, () => !!page.querySelector('[data-panel-detail]')?.textContent?.includes('/fixture/notes-2.md'));
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('/fixture/notes-2.md');
   expect(!!page.querySelector('[data-panel-detail] button[aria-label="Finderで表示"]')).toBe(platform === 'finder');
   expect(page.querySelector('[data-panel-detail] button[aria-label="パスをコピー"]')).not.toBeNull();
   await observePublication(f.host, () => !!page.querySelector('[data-panel-row-id="z:v1"]'));
   const version = f.t.request('artifact.get', ({args}) => {
    const target = args as {artifact_id:string; version:number};
    return target.artifact_id === 'z' && target.version === 1;
   });
   act(() => page.querySelector<HTMLButtonElement>('[data-panel-row-id="z:v1"] button')!.click());
   const selected = await version;
   await act(async () => replyFromFixture(f, selected));
   await observePublication(f.host, () => !!page.querySelector('[data-panel-detail]')?.textContent?.includes('/fixture/notes-1.md'));
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('/fixture/notes-1.md');
   failed=true;
   await interact(()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   expect(page.querySelector('[data-panel-row-id="z"]')?.textContent).toContain('Report');
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('/fixture/notes-1.md');
   failed=false;
   latest=row('z',3,'New report');
   await interact(()=>f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   await observePublication(f.host, () => !!page.querySelector('[data-panel-detail]')?.textContent?.includes('New report'));
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('New report');
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('/fixture/notes-1.md');
   const lastArtifactRead = f.t.request('artifact.list', call => (call.args as {thread_id:string;cursor?:string}).thread_id === 'lead' && !(call.args as {cursor?:string}).cursor);
   act(() => f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   const artifactRead = await lastArtifactRead;
   expect(namedRegion(page, f.model.t.value('artifact.band'))?.textContent).toContain('New report');

   act(() => f.t.ok(artifactRead.id, {items:[]}));
   await observePublication(page, () => !!namedRegion(page, f.model.t.value('artifact.band'))?.textContent?.includes(f.model.t.value('panel.emptyList')));
  } finally {f.model.dispose();f.data.stop();vi.unstubAllGlobals();}
 });

 // Studio issue 769: what was read stays over a lost connection; only the actions wait for it.
 it('keeps the artifact rows and the open artifact page over a lost connection', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {status: 204})));
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
   constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
   override observe(node: Element) { if (node.matches('[data-panel-root]')) this.callback([], this); }
  });
  const f=await setup(['attachment.list.page','artifact.list.page'], {revealPlatform: 'finder', pathBrowse: 'available'});
  const at='2026-11-21T00:00:00Z';
  const latest={artifact_id:'film',thread_id:'lead',created_at:at,updated_at:at,latest:{version:1,title:'Film',uri:'/fixture/film.zip',mime:'application/zip',created_at:at}};
  const answer=f.db.answer.bind(f.db);
  f.db.answer=call=>call.command==='attachment.list' ? {ok:true,result:{items:[]}}
   : call.command==='artifact.list' ? {ok:true,result:{items:[latest]}}
   : call.command==='artifact.get' ? {ok:true,result:{...latest,versions:{items:[{version:1,created_at:at}]}}} : answer(call);
  const page=f.host.querySelector('#panel-page-outputs')!;
  const row=()=>page.querySelector<HTMLButtonElement>('[data-panel-row-id="film"] button[aria-label="Finderで表示"]');
  const detail=()=>page.querySelector('[data-panel-detail]');
  try {
   await interact(()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click());
   await observePublication(f.host, () => !!row());
   await interact(()=>page.querySelector<HTMLButtonElement>('[data-panel-row-id="film"] button')!.click());
   await observePublication(f.host, () => !!detail()?.textContent?.includes('/fixture/film.zip'));
   await interact(()=>f.t.drop());
   expect(f.model.connection.value).not.toBe('connected');
   expect(detail()?.textContent).toContain('/fixture/film.zip');
   expect(detail()?.textContent).toContain('application/zip');
   expect(row()?.getAttribute('aria-disabled')).toBe('true');
  } finally {f.model.dispose();f.data.stop();vi.unstubAllGlobals();}
 });

 it('keeps an earlier text version and its text over a lost connection, and asks for neither again', async () => {
  const asked = {version: 0, text: 0};
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
   if (path === '/artifact-content' && JSON.parse(String(init?.body)).version === 1) asked.text++;
   return new Response('first draft', {status: 200});
  }));
  const original = ResizeObserver;
  vi.stubGlobal('ResizeObserver', class extends original {
   constructor(private readonly callback: ResizeObserverCallback) { super(callback); }
   override observe(node: Element) { if (node.matches('[data-panel-root]')) this.callback([], this); }
  });
  const f=await setup(['attachment.list.page','artifact.list.page'], {pathBrowse: 'available'});
  const at='2026-11-21T00:00:00Z';
  const of=(version: number, uri: string)=>({version,title:'Notes',uri,mime:'text/plain',created_at:at});
  const row={artifact_id:'notes',thread_id:'lead',created_at:at,updated_at:at};
  const answer=f.db.answer.bind(f.db);
  const versionOne=(call: Parameters<typeof answer>[0])=>call.command==='artifact.get' && (call.args as {version?: number}).version === 1;
  f.db.answer=call=>{ if (versionOne(call)) asked.version++; return reply(call); };
  const reply: typeof answer=call=>call.command==='attachment.list' ? {ok:true,result:{items:[]}}
   : call.command==='artifact.list' ? {ok:true,result:{items:[{...row,latest:of(2,'/fixture/new.txt')}]}}
   : call.command==='artifact.get' ? {ok:true,result:versionOne(call) ? {...row,version:of(1,'/fixture/old.txt')}
     : {...row,latest:of(2,'/fixture/new.txt'),versions:{items:[{version:2,created_at:at},{version:1,created_at:at}]}}} : answer(call);
  const page=f.host.querySelector('#panel-page-outputs')!;
  const detail=()=>page.querySelector('[data-panel-detail]')?.textContent ?? '';
  const first=()=>[...page.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find(button => buttonAccessibleName(button).startsWith('v1'));
  try {
   await interact(()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click());
   await observePublication(f.host, () => !!page.querySelector('[data-panel-row-id="notes"] button'));
   await interact(()=>page.querySelector<HTMLButtonElement>('[data-panel-row-id="notes"] button')!.click());
   await observePublication(f.host, () => !!first());
   await interact(()=>first()!.click());
   await observePublication(f.host, () => detail().includes('/fixture/old.txt') && detail().includes('first draft'));
   await interact(()=>f.t.drop());
   expect(f.model.connection.value).not.toBe('connected');
   expect(detail()).toContain('/fixture/old.txt');
   expect(detail()).toContain('first draft');
   expect(detail()).not.toContain(f.model.t.value('artifact.failed'));
   expect(asked).toEqual({version: 1, text: 1});
  } finally {f.model.dispose();f.data.stop();vi.unstubAllGlobals();}
 });

 // #558 step 10: no count while unread, 0+ on an accepted partial empty cut, 0 on a complete empty cut.
 it.each([
  { cut: { items: [], next_cursor: 'more' }, count: '0+' },
  { cut: { items: [] }, count: '0' },
 ])('counts an empty attachment cut as $count', async ({ cut, count }) => {
  const f=await setupExposedPanelWithCapabilities(['attachment.list.page'], {pending:{...noPending, complete:signal(true), loaded:signal(true)}});
  try {
   const read = threadRead(f, 'attachment.list');
   await act(async()=>{f.host.querySelector<HTMLButtonElement>('[role=tab][data-panel-tab="outputs"]')!.click();});
   const page=f.host.querySelector('#panel-page-outputs')!;
   const attachments=()=>namedRegion(page, f.model.t.value('panel.attachments'));
   const call = await read;
   expect(attachments()?.querySelector('.sect-count')?.getAttribute('title') ?? null).toBeNull();
   act(() => f.t.ok(call.id, cut));
   await observePublication(f.host, () => attachments()?.querySelector('.sect-count')?.getAttribute('title') === count);
   expect(attachments()?.querySelector('.sect-count')?.getAttribute('title')).toBe(count);
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('opens the attachment section on demand, pages by cursor, and refreshes on the Thread hint', async () => {
  const f=await setupExposedPanelWithCapabilities(['attachment.list.page'], {pending:{...noPending, complete:signal(true), loaded:signal(true)}});
  const row=(id:string,path:string)=>({attachment_id:id,source_node_id:`source-${id}`,thread_id:'lead',path,kind:'file',delivery_status:'applied',selected:true,managed:false});
  let first:{items:ReturnType<typeof row>[];next_cursor?:string}={items:[row('a','/fixture/readme.txt')],next_cursor:'opaque'};
  const answer=f.db.answer.bind(f.db);
  f.db.answer=call=>call.command==='attachment.list'
   ? {ok:true,result:(call.args as {cursor?:string}).cursor ? {items:[row('b','C:\\fixture\\notes.txt')]} : first}
   : answer(call);
  try {
   const tabs=[...f.host.querySelectorAll<HTMLButtonElement>('[role=tab]')];
   expect(tabs.map(tab=>tab.dataset.panelTab)).toEqual(['decisions','work','outputs','thread']);
   await act(async()=>{tabs.find(tab=>tab.dataset.panelTab==='outputs')!.click();});
   const page=f.host.querySelector('#panel-page-outputs')!;
   await observePublication(f.host, () => !!page.querySelector('[data-panel-row-id=a]'));
   expect(page.querySelectorAll('[data-panel-row-id]')).toHaveLength(1);
   const opener=page.querySelector<HTMLButtonElement>('[data-panel-row-id="a"] button')!;
   expect(opener.textContent).toContain('readme.txt');
   await act(async()=>opener.click());
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('/fixture/readme.txt');
   await act(async()=>page.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(document.activeElement).toBe(opener);
   expect(namedRegion(page, f.model.t.value('panel.attachments'))?.querySelector('[data-section-slot=show-all]')).toBeNull();
   const more=[...page.querySelectorAll('button')].find(btn=>buttonAccessibleName(btn)==='さらに表示')!;
   await act(async()=>{more.click();});
   await observePublication(f.host, () => !!page.querySelector('[data-panel-row-id=b]'));
   expect([...page.querySelectorAll('[data-panel-row-id]')].map(el=>el.textContent)).toEqual(['readme.txt/fixture/readme.txt','notes.txtC:\\fixture\\notes.txt']);
   await act(async()=>page.querySelector<HTMLButtonElement>('[data-panel-row-id="b"] button')!.click());
   first={items:[row('c','/fixture/new.txt')],next_cursor:'new-cut'};
   f.db.threads.lead!.state='running';
   const newCut = threadRead(f, 'attachment.list', 'new-cut');
   act(() => f.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:false}));
   const heldContinuation = await newCut;
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('notes.txt');
   expect(page.querySelector('[data-panel-row-id="a"]')).not.toBeNull();
   expect(page.querySelector('[data-panel-row-id="c"]')).toBeNull();
   await act(async () => replyFromFixture(f, heldContinuation));
   await observePublication(f.host, () => !!page.querySelector('[data-panel-row-id=c]'));
   expect(page.querySelector('[data-panel-row-id="c"]')?.textContent).toContain('new.txt');
   expect(page.querySelector('[data-panel-detail]')?.textContent).toContain('notes.txt');
   const lastAttachmentRead = f.t.request('attachment.list', call => (call.args as {thread_id:string;cursor?:string}).thread_id === 'lead' && !(call.args as {cursor?:string}).cursor);
   act(() => f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
   const attachmentRead = await lastAttachmentRead;
   expect(namedRegion(page, f.model.t.value('panel.attachments'))?.textContent).toContain('new.txt');

   act(() => f.t.ok(attachmentRead.id, {items:[]}));
   await observePublication(page, () => !!namedRegion(page, f.model.t.value('panel.attachments'))?.textContent?.includes(f.model.t.value('panel.emptyList')));
   expect(page.querySelector('[data-panel-row-id="b"]')).toBeNull();
   expect(page.querySelector('[data-panel-detail] :is(h2,h3)')?.textContent).toBe('添付'); // the open detail heading, not a list divider
   expect(namedRegion(page, f.model.t.value("panel.attachments"))?.textContent).toContain(f.model.t.value("panel.emptyList"));
   await act(async()=>page.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(document.activeElement).toBe(tabs.find(tab=>tab.dataset.panelTab==='outputs'));
   await act(async()=>tabs[0]!.click());
   expect(page.hasAttribute('hidden')).toBe(true);
   first={items:[row('after-hide','/fixture/after-hide.txt')],next_cursor:'outage-cursor'};
   await act(async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:false});});
   await act(async()=>{tabs.find(tab=>tab.dataset.panelTab==='outputs')!.click();});
   await observePublication(page, () => !!page.querySelector('[data-panel-row-id="after-hide"]')?.textContent?.includes('after-hide.txt'));
   const t = f.model.t.value;
   const badge = () => f.host.querySelector('[data-panel-tab="decisions"] .panel-tab-count')?.textContent;
   const requests = () => namedRegion(f.host, t('panel.heading.reply_needed'));
   expect(requests()?.textContent).toContain('Waiting for the child Thread');
   expect(badge()).toBe('1');
   const inputs = () => namedRegion(page, t('panel.attachments'));
   const continuation = () => [...(inputs()?.querySelectorAll('button') ?? [])].find(button => buttonAccessibleName(button) === t('panel.attachmentsMore'));
   expect(continuation()).toBeDefined();
   expect(continuation()?.getAttribute('aria-disabled')).not.toBe('true');
   act(() => f.t.drop());
   // A lost connection is the status bar's fact: the rows stay without a sentence (#603) and the count stays exact (#558 step 10).
   await observePublication(f.host, () => continuation()?.getAttribute('aria-disabled') === 'true');
   expect(inputs()?.textContent).toContain('after-hide.txt');
   expect(inputs()?.textContent).not.toContain(t('activity.refreshFailed'));
   expect(requests()?.textContent).not.toContain(t('activity.refreshFailed'));
   expect(requests()?.textContent).toContain('Waiting for the child Thread');
   expect(badge()).toBe('1');
   expect(continuation()?.getAttribute('aria-disabled')).toBe('true');
   expect(continuation()?.getAttribute('aria-describedby')).toBe(CONNECTION_STATUS_ID);
   expect(continuation()?.parentElement?.querySelector('.caption')).toBeNull();
   const firstInputPage = (call: {args?: unknown}) => {
    const {thread_id, cursor} = call.args as {thread_id?: string; cursor?: string};
    return thread_id === 'lead' && cursor === undefined;
   };
   const hello = (instance_id: string) => f.t.push({t:'hello',enrolled_owner:null,bridge_version:'0.0.1',data_dir:'/temp/owner-a',owner:{state:'connected',info:{protocol_version:5,instance_id,capabilities:['attachment.list.page']}}});
   const reopened = f.t.request('attachment.list', firstInputPage);
   act(() => { f.t.open(); hello('i1'); });
   const refresh = await reopened;
   expect(inputs()?.textContent).toContain('after-hide.txt');
   act(() => f.t.ok(refresh.id, {items:[row('reopened','/fixture/reopened.txt')]}));
   await observePublication(page, () => !!inputs()?.textContent?.includes('reopened.txt'));
   const replaced = f.t.request('attachment.list', firstInputPage);
   act(() => hello('i2'));
   const successor = await replaced;
   expect(inputs()?.textContent).not.toContain('reopened.txt');
   act(() => f.t.ok(successor.id, {items:[row('successor','/fixture/successor.txt')]}));
   await observePublication(page, () => !!inputs()?.textContent?.includes('successor.txt'));
  } finally {f.model.dispose();f.data.stop();}
 });


 it('keeps hint failures visible in detail and honors the section cursor', async () => {
  const f=await setupExposedPanelWithCapabilities(['attachment.list.page']);
  const row=(id:string)=>({attachment_id:id,source_node_id:`source-${id}`,thread_id:'lead',path:`/fixture/${id}.txt`,kind:'file',delivery_status:'applied',selected:true,managed:false});
  let mode:'initial'|'unavailable'|'partial'|'expired'='initial';
  const answer=f.db.answer.bind(f.db);
  f.db.answer=call=>{
   if(call.command!=='attachment.list') return answer(call);
   const cursor=(call.args as {cursor?:string}).cursor;
   if(mode==='unavailable'||(mode==='partial'&&cursor!==undefined)) return {ok:false,code:'busy',message:'fixture read failed'};
   if(mode==='expired'&&cursor!==undefined) return {ok:false,code:'cursor_expired',message:'fixture selection revision changed'};
   if(mode==='partial'||mode==='expired') return {ok:true,result:{items:[row('replacement')],next_cursor:'replacement-cursor'}};
   return {ok:true,result:{items:[row(cursor?'second':'first')],next_cursor:cursor?'third-page':'second-page'}};
  };
  const hint=async()=>{f.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:false});};
  try {
   const tab=f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!;
   await act(async()=>tab.click());
   const panel=f.host.querySelector('#panel-page-outputs')!;
   const more=()=>[...panel.querySelectorAll('button')].find(btn=>buttonAccessibleName(btn)==='さらに表示');
   const openFirst=()=>panel.querySelector<HTMLButtonElement>('[data-panel-row-id="first"] button')!.click();
   const back=()=>panel.querySelector<HTMLButtonElement>('[data-panel-back]')!.click();
   await observePublication(f.host, () => !!panel.querySelector('[data-panel-row-id=first]'));
   await act(async()=>openFirst());
   mode='unavailable';
   await act(hint);
   await observePublication(f.host, () => !!panel.querySelector('[data-panel-detail] [role="alert"]'));
   expect(panel.querySelector('[data-panel-detail] [role="alert"] .notice-text')?.textContent).toBe(f.model.t.value('panel.attachmentsFailed'));
   expect(panel.querySelector('[data-panel-detail]')?.textContent).toContain('/fixture/first.txt');
   await act(async()=>back());
   const attachments = namedRegion(panel, f.model.t.value('panel.attachments'))!;
   expect(attachments.querySelector('[role="alert"] [data-section-slot="status"]')?.textContent).toBe(f.model.t.value('section.namedStale', { subject: f.model.t.value('panel.attachments') }));
   expect(attachments.querySelector('[data-section-slot=show-all]')).toBeNull();
   expect(more()?.disabled).toBe(false);
   mode='initial';
   const secondPage = threadRead(f, 'attachment.list', 'second-page');
   act(() => more()!.click());
   const pageRead = await secondPage;
   await act(async () => replyFromFixture(f, pageRead));
   await observePublication(f.host, () => !!panel.querySelector('[data-panel-row-id=second]'));
   mode='partial';
   const replay = threadRead(f, 'attachment.list', 'replacement-cursor');
   act(hint);
   const failedReplay = await replay;
   await act(async () => replyFromFixture(f, failedReplay));
   await observePublication(f.host, () => attachments.querySelector('[data-section-slot="status"]')?.textContent === f.model.t.value('section.namedStale', { subject: f.model.t.value('panel.attachments') }));
   expect(more()?.disabled).toBe(false);
   await observePublication(f.host, () => !!panel.querySelector('[data-panel-row-id=second]'));
   expect(panel.querySelector('[data-panel-row-id="second"]')).not.toBeNull();
   expect(panel.querySelector('[data-panel-row-id="replacement"]')).toBeNull();
   mode='expired';
   await act(hint);
   await observePublication(f.host, () => !more());
   expect(more()).toBeUndefined();
   expect(panel.querySelector('[data-panel-row-id="second"]')).not.toBeNull();
   expect(panel.querySelector('[data-panel-row-id="replacement"]')).toBeNull();
  } finally {f.model.dispose();f.data.stop();}
 });

 it('rejects the legacy array and shows an attachment read error', async () => {
  const f=await setupExposedPanelWithCapabilities(['attachment.list.page']);
  const answer=f.db.answer.bind(f.db);
  f.db.answer=call=>call.command==='attachment.list'?{ok:true,result:[]}:answer(call);
  try {
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click());
   const page=f.host.querySelector('#panel-page-outputs')!;
   expect(page.querySelector('section[aria-label="添付"]')).not.toBeNull();
   await observePublication(f.host, () => !!page.textContent?.includes(f.model.t.value('section.readFailed')));
   expect(page.textContent).toContain(f.model.t.value('section.readFailed'));
   expect(page.querySelectorAll('[data-panel-row-id]')).toHaveLength(0);
  } finally {f.model.dispose();f.data.stop();}
 });

 it('navigates the request directions by keyboard and shows only the selected panel',async()=>{
  const f=await setup();
  try{
   const tab=(name:RegExp)=>[...f.host.querySelectorAll<HTMLButtonElement>('[role=tab]')].find(button=>name.test(button.getAttribute('aria-label') ?? ''))!;
   const visible=()=>[...f.host.querySelectorAll<HTMLElement>('[role=tabpanel]:not([hidden])')];
   const assertPanel=(selected:HTMLButtonElement)=>{
    expect(selected.getAttribute('aria-selected')).toBe('true');
    expect(visible()).toEqual([document.getElementById(selected.getAttribute('aria-controls')!)]);
    return visible()[0]!;
   };
   const decisions=tab(new RegExp(`^${f.model.t.value('panel.tab.decisions')}(?: |$)`));
   const activity=tab(new RegExp(`^${f.model.t.value('panel.tab.work')}(?: |$)`));
   const thread=tab(new RegExp(`^${f.model.t.value('panel.tab.thread')}(?: |$)`));
   await act(async()=>{decisions.click();});
   const content=assertPanel(decisions);
   await observePublication(f.host, () => !!content.textContent?.includes('Waiting for the child Thread') && !!content.textContent?.includes('Need an answer from this conversation'));
   expect(content.textContent).toContain('Waiting for the child Thread');
   expect(content.textContent).toContain('Need an answer from this conversation');
   await act(async()=>{decisions.focus();decisions.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));});
   expect(document.activeElement).toBe(activity);
   expect(assertPanel(activity).textContent).not.toContain('Need an answer from this conversation');
   await act(async()=>{activity.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));});
   const outputs=tab(new RegExp(`^${f.model.t.value('panel.tab.outputs')}$`));
   expect(document.activeElement).toBe(outputs);
   assertPanel(outputs);
   act(() => { outputs.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})); });
   expect(document.activeElement).toBe(thread);
   for(const value of ['model-a','high','test-connection','/fixture/panel']) expect(assertPanel(thread).textContent).toContain(value);
  }finally{f.model.dispose();f.data.stop();}
 });

 it('paints WorkItem label facts and the localized fallback while shell.list is held', async()=>{
  const f=await setup(undefined,{ownerResponds:call=>call.command!=='shell.list',configure(db){
   Object.assign(db.threads.lead!,{state:'running',activity:'tools'});
   db.work.lead!.push(
    {kind:'shell',id:'command-only',execution_id:'command-only',thread_id:'lead',run_id:'run-1',state:'running',command_excerpt:'npm run check'},
    {kind:'shell',id:'no-label',execution_id:'no-label',thread_id:'lead',run_id:'run-1',state:'running'},
   );
  }});
  const status=()=>f.host.querySelector('[data-status-description]');
  const row=(id:string)=>f.host.querySelector(`#panel-page-work [data-panel-row-id="${id}"]`);
  const title=(id:string)=>row(id)?.querySelector('[data-row-title]')?.textContent;
  const caption=(id:string)=>row(id)?.querySelector('[data-section-slot=line2] code')?.textContent;
  try {
   await (f.t.calls('shell.list').at(-1) ?? f.t.request('shell.list',()=>true));
   await observePublication(f.host,()=>title('no-label')!==undefined && status()!==null);
   expect(title('shell-running')).toBe('Current verification');
   expect(caption('shell-running')).toBe('npm test');
   expect(title('command-only')).toBe('npm run check');
   expect(caption('command-only') ?? '').toBe('');
   expect(title('no-label')).toBe(f.model.t.value('output.shellSummary'));
   expect(status()?.textContent).toBe(title('shell-running'));
  }finally{f.model.dispose();f.data.stop();}
 });

 it('puts the issued description before the command and falls back to command alone',async()=>{
  const f=await setup();
  try {
   let execution = "shell-running";
   const row=()=>f.host.querySelector(`[data-panel-row-id="${execution}"]`)!;
   const title=()=>row().querySelector('[data-row-title]')?.textContent;
   const meta=()=>row().querySelector('[data-section-slot=line2] code')?.textContent;
   const facts = () => [...f.host.querySelectorAll('section[aria-label="実行の詳細"] dt')].map(term =>
    [term.textContent, term.nextElementSibling?.textContent]);
   await observePublication(f.host, () => !!row()?.textContent?.includes('Current verification'));
   expect(title()).toBe('Current verification');
   expect(meta()).toContain('npm test');
   await act(async()=>row().querySelector('button')!.click());
   await observePublication(f.host, () => facts().some(([name]) => name === 'コマンド'));
   expect(facts().slice(0, 2)).toEqual([['説明', 'Current verification'], ['コマンド', 'npm test']]);
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   execution = 'shell-without-description';
   f.db.work.lead = f.db.work.lead!.map(item => item.execution_id === 'shell-running' ? { ...item, id: execution, execution_id: execution, description: undefined, command_excerpt: 'npm test' } : item);
   f.db.shells.lead=[{execution_id:execution,state:'running',command_excerpt:'npm test'}];
   await act(async()=>{f.t.push({t:'changed',thread_ids:['lead'],list:false,config_changed:false});});
   await observePublication(f.host, () => !!row()?.textContent?.includes('npm test'));
   expect(title()).toBe('npm test');
   expect(meta() ?? "").not.toContain('npm test');
   await act(async()=>row().querySelector('button')!.click());
   await observePublication(f.host, () => facts().some(([name]) => name === 'コマンド'));
   expect(facts()[0]).toEqual(['コマンド', 'npm test']);
   expect(facts().some(([name]) => name === '説明')).toBe(false);
  }finally{f.model.dispose();f.data.stop();}
 });

 describe('calls an external agent runs now (#765)', () => {
  const call = (id: string, at: string, display?: { description?: string; argument_excerpt?: string }) => ({ id, name: 'Bash', received_at: `2026-11-21T${at}Z`, ...(display && { display }) });
  const unit = call('unit', '00:01:00', { description: 'Run the unit tests', argument_excerpt: 'npm test -- search' });
  const lint = call('lint', '00:02:00', { argument_excerpt: 'npx eslint src' });
  const read = call('read', '00:03:00');
  const lead = (...calls: ReturnType<typeof call>[]) => ({ thread_id: 'lead', attempt_id: 'a', calls });
  /** The shell is the oldest; the row's text, its count and the titles of the Running list, as a person reads them. */
  async function shown(configure?: (db: FakeOwnerDb) => void) {
   const f = await setupExposedPanel({ configure(db) {
    db.work.lead = db.work.lead!.map(item => item.kind === 'shell' ? { ...item, started_at: '2026-11-21T00:00:00Z' } : item);
    configure?.(db);
   } });
   await observePublication(f.host, () => !!f.host.querySelector('#panel-page-work [data-panel-row-id="shell-running"]'));
   const status = () => f.host.querySelector('.conversation-status')!;
   return { ...f, push: (frame: ServerFrame) => act(async () => f.t.push(frame)),
    text: () => status().querySelector('[data-status-description]')?.textContent,
    facts: () => [...status().querySelectorAll('.conversation-status-facts span:not([data-run-elapsed] *):not([data-run-elapsed])')].map(node => node.textContent).join(),
    rows: () => [...f.host.querySelectorAll<HTMLElement>('#panel-page-work [data-panel-row-id]:has([data-execution-line])')],
    count: () => f.host.querySelector('#panel-page-work .sect-count')?.textContent,
    titles: () => [...f.host.querySelectorAll('#panel-page-work [data-panel-row-id]:has([data-execution-line]) [data-row-title]')].map(node => node.textContent) };
  }

  it('shows each call from its start to its end, newest first, in the status row and in Running', async () => {
   const f = await shown();
   try {
    expect([f.text(), f.facts(), f.titles()]).toEqual(['Current verification', '', ['Current verification']]);
    await f.push({ t: 'open_calls', threads: [lead(unit)] });
    expect([f.text(), f.facts(), f.titles()]).toEqual(['Run the unit tests', '2 件のツール', ['Run the unit tests', 'Current verification']]);
    await f.push({ t: 'open_calls', threads: [lead(unit, lint)] });
    expect([f.text(), f.facts(), f.titles()]).toEqual(['npx eslint src', '3 件のツール', ['npx eslint src', 'Run the unit tests', 'Current verification']]);
    // The later call ends first, then the earlier one: each leaves alone.
    await f.push({ t: 'open_calls', threads: [lead(unit)] });
    expect(f.titles()).toEqual(['Run the unit tests', 'Current verification']);
    await f.push({ t: 'open_calls', threads: [{ thread_id: 'child', attempt_id: 'b', calls: [read] }] });
    expect([f.text(), f.facts(), f.titles()]).toEqual(['Current verification', '', ['Current verification']]);
   } finally { f.model.dispose(); f.data.stop(); }
  });

  it('gives a call no menu and no page', async () => {
   const f = await shown();
   try {
    await f.push({ t: 'open_calls', threads: [lead(read)] });
    const [row] = f.rows();
    expect(row!.querySelector('[data-row-title]')?.textContent).toBe('Bash');
    expect(row!.querySelector('button')).toBeNull();
   } finally { f.model.dispose(); f.data.stop(); }
  });

  it('counts calls that are not listed, and adds + only when the owner says there are more', async () => {
   const f = await shown();
   try {
    await f.push({ t: 'open_calls', threads: [{ ...lead(unit), omitted: 2 }] });
    expect(f.facts()).toBe('4 件のツール');
    await f.push({ t: 'open_calls', threads: [lead(unit)], incomplete: true });
    expect(f.facts()).toBe('2 件のツール');
    // The list leaves this Thread out: its call may have ended, so it is gone, and the + says there may be more.
    await f.push({ t: 'open_calls', threads: [], incomplete: true });
    expect([f.text(), f.titles()]).toEqual(['Current verification', ['Current verification']]);
    expect(f.count()).toBe('1+');
   } finally { f.model.dispose(); f.data.stop(); }
  });

  it('keeps the shown calls over a lost connection and takes the new Core\'s empty list', async () => {
   const f = await shown();
   try {
    await f.push({ t: 'open_calls', threads: [lead(unit)] });
    await observePublication(f.host, () => f.titles().includes('Run the unit tests'));
    await f.push({ t: 'owner', event: 'unreachable', owner: { state: 'unreachable' } });
    expect(f.titles()).toEqual(['Run the unit tests', 'Current verification']);
    await f.push({ t: 'owner', event: 'restarted', owner: { state: 'connected', info: { protocol_version: 1, instance_id: 'next', capabilities: [] } } });
    await f.push({ t: 'open_calls', threads: [] });
    await observePublication(f.host, () => !f.titles().includes('Run the unit tests'));
   } finally { f.model.dispose(); f.data.stop(); }
  });
 });

 it('keeps the Activity elapsed time following the clock (#171)',async()=>{
  const f=await setupExposedPanel();
  try{
   const subtitle=()=>f.host.querySelector('#panel-page-work [data-panel-row-id="shell-running"] .execution-line__time')?.textContent;
   act(()=>{f.model.now.value=Date.parse('2026-11-21T00:00:05Z');});
   const first=subtitle();
   expect(first).toBeTruthy();
   // Witness for the rest of the panel: change the row's saved label behind the signals' back. Only a
   // render of the whole Activity list would show it, and a tick of the clock must not cause one.
   const title=()=>f.host.querySelector('#panel-page-work [data-panel-row-id="shell-running"] [data-row-title]')?.textContent;
   const shown=title();
   const row=f.model.work.peek().running.find(item=>item.id==='shell-running')! as {label:string};
   row.label='Unannounced label';
   act(()=>{f.model.now.value+=60_000;});
   expect(subtitle()).toBeTruthy();
   expect(subtitle()).not.toBe(first);
   expect(title()).toBe(shown);
  }finally{f.model.dispose();f.data.stop();}
 });

 it.each([{close: 'Back', mixed: false}, {close: 'Escape', mixed: false}, {close: 'Back', mixed: true}, {close: 'Escape', mixed: true}])('keeps Activity scroll and opener focus on $close (mixed: $mixed)', ({close, mixed}) => {
  const transport = new WebSocketTransport({ url: 'ws://unused.invalid', createSocket() { throw new Error('Panel navigation must not connect'); } });
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, connect: () => transport, retainedBudget: new RetainedBudget() });
  const model = new AppModel({ data, lang: 'ja', pending: noPending, scheduler: idleScheduler });
  const row = { id: 'shell-running', label: 'npm test', state: 'running' };
  function Panel() {
   const root = useRef<HTMLElement>(null);
   const t = model.t.value;
   return <SidePanelBinding root={root} t={t} tabs={[{ id: "work", label: t("panel.tab.work"), icon: "panel.work" }]} selected={model.panelTab.value} tab={model.panelTab} detailInput={model.panelDetail}
    layout={mixed ? [{container: "vertical", children: [{container: "tabs", children: ["activity",
     {part: "app", name: "work-monitor", threadId: "lead", height: "compact", params: {}}]}]}] : undefined}
    layoutTab={model.panelLayoutTab.value} onLayoutTab={id => model.setPanelLayoutTab(id)}
    renderApp={() => <p>Work monitor</p>}
    panelCollapsed={false} onSelect={id => model.setPanelTab(id)} onCloseDetail={() => model.closePanelDetail()}
    renderList={() => <div class="panel-list" data-panel-list="work"><Section t={t} subject="work" spec={{ title: t("panel.liveWork"), state: "ready", rows: [{
      family: "list", id: row.id, title: row.label, mark: { kind: "execution-status", state: "running" },
      selected: model.panelOpener.value.work?.id === row.id,
      target: { kind: "open", open: opener => model.openInPanel({ kind: "step", id: row.id }, panelFocusReturn(opener), true) },
     }] }} /></div>}
    renderDetail={(item, target, onBack) => <section key={target.id} data-panel-detail>
     <SidePanelBack t={t} tabLabel={item.label} onBack={onBack} />
     {target.id === row.id ? row.label : null}
    </section>} />;
  }
  const host = document.createElement('div');
  document.body.append(host);
  try {
   act(() => render(<Panel />, host));
   const list = host.querySelector<HTMLElement>('[data-panel-list="work"]')!;
   const rowElement = list.querySelector<HTMLElement>('[data-panel-row-id="shell-running"]')!;
   const opener = rowElement.querySelector<HTMLButtonElement>('[data-panel-row-trigger]')!;
   list.scrollTop = 84;
   if (mixed) {
    const app = host.querySelector<HTMLButtonElement>('[role="tab"][aria-label="work-monitor"]')!;
    act(() => app.click());
    expect(app.getAttribute('aria-selected')).toBe('true');
    expect(list.closest('[hidden]')).not.toBeNull();
    act(() => model.setPanelTab('work'));
    const work = host.querySelector('[role="tab"][data-panel-tab="work"]')!;
    expect(work.getAttribute('aria-selected')).toBe('true');
    expect(work.getAttribute('aria-label')).toContain('作業');
    expect(list.closest('[hidden]')).toBeNull();
   }
   act(() => opener.click());
   expect(model.panelDetail.peek()?.id).toBe(row.id);
   expect(host.querySelector('#panel-page-work:not([hidden]) [data-panel-detail]')?.textContent).toContain(row.label);
   expect(list.closest('.panel-list-frame')?.hasAttribute('hidden')).toBe(true);
   const back = host.querySelector<HTMLButtonElement>('[data-panel-back]')!;
   expect(back.textContent).toBe('作業');
   expect(back.getAttribute('aria-label')).toBe('作業に戻る');
   back.focus();
   act(() => {
    if (close === 'Back') back.click();
    else back.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
   });
   expect(model.panelDetail.peek()).toBeUndefined();
   expect(host.querySelector('[data-panel-detail]')).toBeNull();
   expect(list.closest('.panel-list-frame')?.hasAttribute('hidden')).toBe(false);
   expect(list.scrollTop).toBe(84);
   expect(list.querySelector('[data-panel-row-id="shell-running"][aria-current="true"]')).not.toBeNull();
   expect(document.activeElement).toBe(opener);
  } finally {
   act(() => render(null, host));
   host.remove();
   model.dispose();
  }
 });

 it('renders the saved typed Ask and puts the owner refusal on its field in Conversation', async () => {
  const f = await setupExposedPanel({configure(db) {
   db.replies[0]!.answer_schema = {type:'object',properties:{'a/b':{type:'string',title:'Name',default:'draft'}}};
  }});
  try {
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=owed-human]'));
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="owed-human"] button')!.click());
   const panel = f.host.querySelector('[data-panel-detail]')!;
   expect(panel.querySelector('textarea')).toBeNull();
   const run = vi.spyOn(f.model, 'runPanelOperation');
   const request = f.t.request('message.reply', call => {
    const args = call.args as {message_id?: string; action?: string; answer?: Record<string, unknown>};
    return args.message_id === 'owed-human' && args.action === 'accept' && args.answer?.['a/b'] === 'draft';
   });
   act(() => panel.querySelector<HTMLButtonElement>('button[type=submit]')!.click());
   const call = await request;
   const form = panel.querySelector('form')!;
   const buttons = [form.querySelector<HTMLButtonElement>('button[type=submit]')!,
    [...form.querySelectorAll('button')].find(button => buttonAccessibleName(button) === f.model.t.value('inbox.decline'))!];
   for (const button of buttons) {
    expect(button.disabled).toBe(false);
    expect([button.getAttribute('aria-disabled'), button.getAttribute('aria-busy'), accessibleDescription(button)]).toEqual(['true', 'true', f.model.t.value('activity.actionPending')]);
    expect(visibleText(form)).not.toContain(f.model.t.value('activity.actionPending'));
    button.focus();
    expect(document.activeElement).toBe(button);
    await act(async () => button.click());
   }
   await act(async () => { panel.querySelector('form')!.dispatchEvent(new Event('submit', {bubbles:true,cancelable:true})); });
   await act(async()=>{ f.t.ownerError(call.id, 'invalid_argument', 'Name refused', {field:'/a~1b'}); await run.mock.results[0]!.value; });
   const field = panel.querySelector<HTMLInputElement>('input[aria-invalid=true]')!;
   expect(field.value).toBe('draft');
   expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain('回答できませんでした。');
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('retains the human question opener after Back on desktop', async () => {
  const f=await setupExposedPanel();
  try {
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
   const panel=f.host.querySelector('#panel-page-decisions')!;
   await observePublication(f.host, () => !!panel.querySelector('[data-panel-row-id=owed-human]'));
   const row=panel.querySelector('[data-panel-row-id="owed-human"]')!;
   expect(row.getAttribute('data-waiting')).toBe('true');
   expect(row.querySelector('[data-section-slot=line2] > :last-child')?.textContent).toMatch(/^\d{2}:\d{2}$/);
   await act(async()=>row.querySelector('button')!.click());
   expect(panel.querySelector('[data-panel-detail] textarea')).not.toBeNull();
   const back=[...panel.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===f.model.t.value('panel.backToTab',{tab:f.model.t.value('panel.tab.decisions')}));
   expect(back).toBeDefined();
   await act(async()=>back!.click());
   expect(row.getAttribute('aria-current')).toBe('true');
   expect(document.activeElement).toBe(row.querySelector('button'));
  } finally {f.model.dispose();f.data.stop();}
 });

 it('reopens completed Work output without accepting a History window or requesting the execution again', async () => {
  const f = await setup(undefined, { ownerResponds: call => call.command !== 'history.window', configure(db) {
   db.shells.lead = [{execution_id:'finished',state:'exited',command_excerpt:'printf saved'}];
  }});
  try {
   const isOutput = (call: CallFrame) => (call.args as {execution_id?:string}).execution_id === 'finished';
   const requested = f.t.request('shell.read', isOutput);
   const open = () => interact(() => f.model.openInPanel({kind:'step',id:'finished'}));
   const text = () => f.host.querySelector('[data-panel-detail] .output-log')?.textContent?.includes('Saved Work output');
   await open();
   const {id} = await requested;
   await interact(() => f.t.ok(id, {execution_id:'finished',text:'Saved Work output',output_complete:true}));
   await observePublication(f.host, () => !!text());
   await interact(() => f.host.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(f.host.querySelector('[data-panel-detail]')).toBeNull();
   await open();
   await observePublication(f.host, () => !!text());
   expect(f.t.calls('shell.read').find(call => call.id !== id && isOutput(call))).toBeUndefined();
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it('opens a collapsed panel via the model action and keeps one target operation across Back', async () => {
  const f=await setup();
  try {
   await act(async()=>f.model.togglePanel());
   expect(f.prefs.value.panelCollapsed).toBe(true);
   await act(async()=>f.model.openInPanel({kind:'step',id:'shell-running'}));
   expect(f.prefs.value.panelCollapsed).toBe(false);
   expect(loadPrefs(f.store,DESIGNS).panelCollapsed).toBe(false);
   await observePublication(f.host, () => !!f.host.querySelector('#panel-page-work [data-panel-detail]')?.textContent?.includes('npm test'));
   expect(f.host.querySelector('#panel-page-work [data-panel-detail]')?.textContent).toContain('npm test');
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-tab="decisions"]')!.click());
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=owed-human]'));
   const row=f.host.querySelector('[data-panel-row-id="owed-human"]')!;
   await act(async()=>row.querySelector('button')!.click());
   const cancellation = f.t.request('message.cancel', call => (call.args as {message_ids:string[]}).message_ids[0] === 'owed-human');
   let operation: Promise<void> | undefined;
   await act(async()=>{operation=f.model.runPanelOperation('owed-human',{kind:'cancel',target:'reply'});});
   const call = await cancellation;
   expect(f.model.panelOperations.peek().get('owed-human')?.disposition).toBe("pending");
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   await act(async()=>{void f.model.runPanelOperation('owed-human',{kind:'cancel',target:'reply'});});
   await act(async()=>{f.t.ownerError(call.id,'synthetic','fixture cancellation failed'); await operation;});
   expect(f.host.querySelector('#panel-page-decisions [role=alert]')?.textContent).toContain(f.model.t.value('inbox.withdrawNotAccepted'));
   await act(async()=>row.querySelector('button')!.click());
   await observePublication(f.host, () => [...f.host.querySelectorAll('[data-panel-detail] [role=alert]')].some(alert => alert.textContent === f.model.t.value('inbox.withdrawNotAccepted')));
   expect(f.host.textContent).not.toContain('fixture cancellation failed');
  } finally {f.model.dispose();f.data.stop();}
 });

 it('says the refused withdrawal in the detail of a request asked of another Thread', async () => {
  const f=await setup(undefined, {configure(db) {
   const answer=db.answer.bind(db);
   db.answer=call=>call.command==='message.cancel' ? {ok:false,code:'invalid_state',message:'Core is shutting down'} : answer(call);
  }});
  try {
   act(() => f.model.setPanelTab('decisions'));
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=asked-remote]'));
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-row-id="asked-remote"] button')!.click());
   const panel=()=>f.host.querySelector('[data-panel-detail]')!;
   expect(panel().querySelector('form')).toBeNull();
   await act(async()=>[...panel().querySelectorAll('button')].find(button => button.textContent === f.model.t.value('work.cancel'))!.click());
   // The Thread's request has no answer form; the refusal is said where it was pressed (Studio issue 625).
   await observePublication(f.host, () => [...panel().querySelectorAll('[role=alert]')].some(alert => alert.textContent === f.model.t.value('inbox.withdrawNotAccepted')));
   expect(f.host.textContent).not.toContain('Core is shutting down');
  } finally {f.model.dispose();f.data.stop();}
 });

 it('keeps the accepted answer at the exact target after Core refuses cancel', async () => {
  const f = await setup(undefined, { ownerResponds: call => call.command !== 'message.cancel' });
  try {
   act(() => f.model.setPanelTab('decisions'));
   const id = 'asked-remote';
   const row = () => f.host.querySelector<HTMLButtonElement>(`[data-panel-row-id="${id}"] button`);
   await observePublication(f.host, () => !!row());
   act(() => row()!.click());
   const panel = () => f.host.querySelector('[data-panel-detail]');
   const cancel = () => Array.from(panel()?.querySelectorAll('button') ?? []).find(button => button.textContent === f.model.t.value('work.cancel'));
   await observePublication(f.host, () => !!cancel());
   const request = f.t.request('message.cancel', call => (call.args as { message_ids: string[] }).message_ids[0] === id);
   act(() => cancel()!.click());
   const call = await request;
   act(() => f.t.ok(call.id, { items: [{ message_id: id, outcome: 'already_answered' }] }));
   await observePublication(f.host, () => [...panel()?.querySelectorAll('[role=alert]') ?? []].some(alert => alert.textContent === f.model.t.value('inbox.withdrawAlreadyAnswered')));
   expect(cancel()).toBeDefined();
   expect(panel()?.textContent).not.toContain(f.model.t.value('inbox.withdrawNotAccepted'));
   act(() => panel()!.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   await observePublication(f.host, () => !!row());
  } finally { f.model.dispose(); f.data.stop(); }
 });

 it.each([390, 1179])('opens Activity details by Alt+9 below the dock threshold at %ipx', async width => {
  const f=await setup(undefined, undefined, width === 390 ? "header" : "band");
  const shortcut=()=>window.dispatchEvent(altChord({key:'9',code:'Digit9',bubbles:true,cancelable:true}));
  const sheet=()=>f.host.querySelector<HTMLDialogElement>('dialog.work-sheet[open]');
  const toggle=()=>f.host.querySelector<HTMLButtonElement>(width === 390
   ? '[data-conversation-header] .shell-toggle-panel' : '.status .shell-toggle-slot .shell-toggle-panel')!;
  try {
   await act(async()=>f.context.updatePrefs(() => ({panelCollapsed:true})));
   const stored=f.stored.value;
   f.db.bodies.queued='Queued fixture message';
   f.db.work.lead!.push({kind:'message',id:'queued',thread_id:'lead',message_id:'queued',state:'held'});
   await act(async()=>{f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false});});
   await act(async()=>{shortcut();});
   expect(sheet()?.querySelector('[data-phone-panel]')).not.toBeNull();
   const opener=sheet()!.querySelector<HTMLButtonElement>('[data-panel-row-id="shell-running"] [data-panel-row-trigger]')!;
   await act(async()=>{opener.click();});
   await observePublication(f.host, () => !!sheet()?.querySelector('[data-panel-detail]')?.textContent?.includes('npm test'));
   expect(sheet()?.querySelector('[data-panel-detail]')?.textContent).toContain('npm test');
   await act(async()=>sheet()!.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(document.activeElement).toBe(opener);
   const queued=sheet()!.querySelector<HTMLButtonElement>('[data-panel-row-id="queued"] [data-panel-row-trigger]')!;
   await act(async()=>queued.click());
   // A held message without a History row opens its own detail in the same sheet (#539).
   expect(sheet()?.querySelector('[data-panel-detail]')?.textContent).toContain(f.model.t.value('work.cancel'));
   await act(async()=>sheet()!.querySelector<HTMLButtonElement>('[data-panel-back]')!.click());
   expect(document.activeElement).toBe(sheet()!.querySelector('[data-panel-row-id="queued"] [data-panel-row-trigger]'));
   await act(async()=>sheet()!.querySelector<HTMLButtonElement>('.work-sheet-head button')!.click());
   expect(sheet()).toBeNull();
   await act(async()=>{shortcut();});
   await act(async()=>{shortcut();});
   expect(sheet()).not.toBeNull();
   await act(async()=>sheet()!.querySelector<HTMLButtonElement>('.work-sheet-head button')!.click());
   expect(sheet()).toBeNull();
   expect(document.activeElement).toBe(toggle());
   await act(async()=>toggle().click());
   expect(sheet()).not.toBeNull();
   await act(async()=>sheet()!.querySelector<HTMLButtonElement>('.work-sheet-head button')!.click());
   expect(sheet()).toBeNull();
   expect(f.stored.value).toBe(stored);
   expect(f.prefs.value.panelCollapsed).toBe(true);
  } finally {f.model.dispose();f.data.stop();}
 });

 it('leaves the desktop preference untouched for step activation in sheet layouts', async () => {
  const Original = ResizeObserver;
  let measure: (() => void) | undefined;
  vi.stubGlobal('ResizeObserver', class extends Original {
   constructor(private readonly notify: ResizeObserverCallback) { super(notify); }
   override observe(node: Element) { if (node.matches('.app')) measure = () => this.notify([], this); }
  });
  const f=await setup();
  try {
   await act(async()=>f.model.togglePanel());
   const saved=f.stored.value;
   const shell=f.host.querySelector<HTMLElement>('.shell')!;
   const frame=async (placement: 'header' | 'band' | 'dock') => {
    await act(async()=>{
     shell.style.setProperty('--thread-sidebar-mode', placement === 'header' ? 'drawer' : 'dock');
     shell.style.setProperty('--conversation-panel-mode', placement === 'band' ? 'compact' : 'dock');
     measure!();
    });
   };
   for (const placement of ['header','band'] as const) {
    await frame(placement);
    await act(async()=>f.model.openInPanel({kind:'step',id:'shell-running'}));
    expect(f.model.panelDetail.peek()).toBeUndefined();
    expect(f.prefs.value.panelCollapsed).toBe(true);
    expect(f.stored.value).toBe(saved);
   }
   await frame('dock');
   await act(async()=>f.model.openInPanel({kind:'step',id:'shell-running'}));
   expect(f.model.panelDetail.peek()?.id).toBe('shell-running');
   expect(loadPrefs(f.store,DESIGNS).panelCollapsed).toBe(false);
  } finally {f.model.dispose();f.data.stop();vi.unstubAllGlobals();}
 });

 it.each([['pending','changed'],['pending','absent'],['reply','absent']] as const)('settles a successful %s cancellation on fresh %s evidence', async (source, evidence) => {
  const f=await setup();
  try {
   act(() => f.model.setPanelTab('decisions'));
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=owed-human]'));

   const id=source==='pending'?'queued':'owed-human';
   const page = () => source === 'pending' ? f.model.binding.value?.handle?.work.value.value : f.model.replyPages.presentation('owed_by').page;
   const update = async () => {
    const previous = page();
    const admitted = signalArrival(() => page() !== previous ? true : undefined);
    try {
     act(() => f.t.push({t:'changed',config_changed:false,thread_ids:['lead'],list:false}));
     await admitted.promise;
    } finally { admitted.dispose(); }
   };
   if (source==='pending') {
    f.db.work.lead!.push({kind:'message',id,thread_id:'lead',message_id:id,state:'accepted',excerpt:'Queued'});
    const admitted = signalArrival(() => f.model.binding.value?.handle?.work.value.value?.items.some(item => item.id === id) ? true : undefined);
    try { await act(update); await admitted.promise; } finally { admitted.dispose(); }
   }
   const cancellation = f.t.request('message.cancel', call => (call.args as {message_ids:string[]}).message_ids[0] === id);
   let operation!: Promise<void>;
   await act(async()=>{operation=f.model.runPanelOperation(id,{kind:'cancel',target:source});});
   const call = await cancellation;
   expect(f.model.panelOperations.peek().get(id)?.disposition).toBe("pending");
   await act(async()=>{f.t.ok(call.id,{items:[{message_id:id,outcome:source==='reply'?'reply_cancelled':'cancelled'}]});await operation;});
   expect(f.model.panelOperations.peek().get(id)?.disposition).toBe("pending");
   await act(update);
   expect(f.model.panelOperations.peek().get(id)?.disposition).toBe("pending");
   if (source==='pending') {
    const others=Array.from({length:201},(_,i)=>({kind:'shell',id:`other-${i}`,thread_id:'lead',execution_id:`other-${i}`,run_id:'run-1',state:'running'}));
    const target=f.db.work.lead!.find(row=>row.message_id===id)!;
    f.db.work.lead=[...others,target];
    await act(update);
    expect(f.model.binding.peek()?.handle?.work.peek().value?.next_cursor).toBeDefined();
    expect(f.model.panelOperations.peek().get(id)?.disposition).toBe("pending");
    f.db.work.lead=[target,...others];
    await act(update);
    expect(f.model.panelOperations.peek().get(id)?.disposition).toBe("pending");
    await act(async()=>{await f.model.runPanelOperation(id,{kind:'cancel',target:source});});
    f.db.work.lead=evidence==='changed'?[{...target,state:'held'},...others]:[];
   } else {
    f.db.replies=Array.from({length:17},(_,i)=>pendingReply(`other-${i}`, "lead", {kind:"name",name:"human"}, "Other question"));
    await act(update);
    expect(f.model.panelOperations.peek().get(id)?.disposition).toBe("pending");
    f.db.replies=f.db.replies.slice(0,16);
   }
   const fresh = source === 'pending' ? threadRead(f, 'status') : f.t.request('message.list', call => (call.args as {owed_by_thread_id?:string}).owed_by_thread_id === 'lead');
   act(() => f.t.push({t:'changed', config_changed: false,thread_ids:['lead'],list:false}));
   const evidenceRead = await fresh;
   expect(f.model.panelOperations.peek().get(id)?.disposition).toBe("pending");
   const done = signalArrival(() => !f.model.panelOperations.value.has(id) ? true : undefined);
   try { act(() => replyFromFixture(f, evidenceRead)); await done.promise; }
   finally { done.dispose(); }
   expect(f.model.panelOperations.peek().has(id)).toBe(false);
   if (evidence==='changed') expect(f.model.binding.peek()?.handle?.work.peek().value?.next_cursor).toBeDefined();
  } finally {f.model.dispose();f.data.stop();}
 });

 it.each(['current','left'] as const)('publishes unconfirmed cancellation only for the %s Thread lifetime', async lifetime => {
  const f=await setup();
  const error = { kind: 'unconfirmed', operationId: 'original-cancel', diagnosticText: 'Unconfirmed' } as const;
  let finish!: () => void;
  const cancel=vi.spyOn(f.model.ops,'messageCancel').mockImplementation(() => new Promise(resolve => { finish=()=>resolve({ok:false,error}); }));
  try {
   act(() => f.model.setPanelTab('decisions'));
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=owed-human]'));

   let operation!: Promise<void>;
   await act(async()=>{operation=f.model.runPanelOperation('owed-human',{kind:'cancel',target:'reply'});});
   expect(f.model.panelOperations.peek().get('owed-human')?.disposition).toBe('pending');
   if (lifetime==='left') {
    f.db.threads.other=summary('other'); f.db.details.other=details('other');
    await act(async()=>{f.model.openThread('other');});
    expect(f.model.panelOperations.peek().size).toBe(0);
   }
   await act(async()=>{finish();await operation;});
   if (lifetime==='left') expect(f.model.panelOperations.peek().size).toBe(0);
   else {
    expect(f.model.panelOperations.peek().get('owed-human')).toMatchObject({disposition:'unconfirmed'});
    // Unknown, said as unknown: no operation ID, no link words, no "not accepted" (Studio issue 625).
    await observePublication(f.host, () => f.host.textContent?.includes(f.model.t.value('inbox.withdrawUnconfirmed')) === true);
    expect(f.host.textContent).not.toContain('original-cancel');
    expect(f.host.textContent).not.toContain(f.model.t.value('inbox.withdrawNotAccepted'));
    await act(async()=>{await f.model.runPanelOperation('owed-human',{kind:'cancel',target:'reply'});});
    expect(cancel).toHaveBeenCalledTimes(1);
   }
  } finally {cancel.mockRestore();f.model.dispose();f.data.stop();}
 });

 it('Alt+9 collapses to a counted icon rail and restores the stored state after remount',async()=>{
  const f=await setup();
  try{
   await act(async()=>{window.dispatchEvent(altChord({key:'9',code:'Digit9',bubbles:true,cancelable:true}));});
   expect(f.prefs.value.panelCollapsed).toBe(true);
   expect(f.host.querySelector('[data-panel-rail]')).not.toBeNull();
   expect(f.host.querySelectorAll('[data-panel-rail] [role=tab]')).toHaveLength(4);
   const action=f.host.querySelector<HTMLButtonElement>('[data-panel-rail] [data-panel-tab="work"]')!;
   const tip=f.host.querySelector(`[id="${action.getAttribute('aria-describedby')}"]`);
   expect(tip?.getAttribute('role')).toBe('tooltip');
   await act(async()=>{action.focus();action.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));});
   expect(document.activeElement?.getAttribute('data-panel-tab')).toBe('outputs');
   expect(f.model.panelTab.peek()).toBe('work');
   expect(f.prefs.value.panelCollapsed).toBe(true);
   const saved=f.stored.value;
   render(null,f.host);
   const preferences=new Preferences(f.store,DESIGNS);
   const prefs=preferences.value;
   const context:DesignContext={model:f.model,prefs,updatePrefs:change=>preferences.update(change),designs:DESIGNS,submitToken:async()=>false};
   await act(async()=>render(<App context={context}/>,f.host!));
   Object.defineProperty(f.host.querySelector(".app"), "clientWidth", { configurable:true, value:1280 });
   expect(prefs.value.panelCollapsed).toBe(true);expect(f.stored.value).toBe(saved);
   await act(async()=>f.host.querySelector<HTMLButtonElement>('[data-panel-rail] [data-panel-tab="decisions"]')!.click());
   expect(prefs.value.panelCollapsed).toBe(false);
   expect(f.model.panelTab.peek()).toBe('decisions');
  }finally{f.model.dispose();f.data.stop();}
 });
});


it('does not route global shortcuts from Japanese IME, editors, or handled events', async () => {
 const f = await setup();
 const key = (target: EventTarget, options: KeyboardEventInit = {}) => {
  const event = altChord({ key: '5', code: 'Digit5', bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event;
 };
 try {
  expect(key(window, { isComposing: true }).defaultPrevented).toBe(false);
  expect(f.model.route.peek().view).toBe('conversation');
  const editor = f.host.querySelector<HTMLTextAreaElement>('[data-conversation-composer]')!;
  editor.focus();
  expect(key(editor).defaultPrevented).toBe(false);
  expect(f.model.route.peek().view).toBe('conversation');
  editor.blur();
  const handled = altChord({ key: '5', code: 'Digit5', cancelable: true });
  handled.preventDefault();
  window.dispatchEvent(handled);
  expect(f.model.route.peek().view).toBe('conversation');
  await act(async () => { expect(key(window).defaultPrevented).toBe(true); });
  expect(f.model.route.peek().view).toBe('settings');
 } finally { f.model.dispose(); f.data.stop(); }
});

it.each([false, true])('returns focus to the retained attachment when hint arrives first: %s', async (hintFirst) => {
 const f = await setupExposedPanelWithCapabilities(['attachment.list.page']);
 const row = { attachment_id:'managed', source_node_id:'source', thread_id:'lead', path:'/fixture/photo.png', kind:'image', delivery_status:'applied', selected:true, managed:true };
 const answer = f.db.answer.bind(f.db);
 f.db.answer = call => call.command === 'attachment.list' ? {ok:true, result:{items:[row]}} : answer(call);
 try {
  await act(async () => {
   f.t.push({t:'hello',enrolled_owner:null, bridge_version:'test', core_management:true, owner:{state:'connected',info:{protocol_version:85,instance_id:'i1',capabilities:['attachment.list.page']}}});

  });
  await act(async () => { f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click(); });
  const t = f.model.t.value;
   await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=managed]'));
  const button = [...f.host.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === t('attachment.removeNamed', {name:'photo.png'}))!;
  expect(button).toBeDefined();
  await act(async () => button.click());
  const dialog = f.host.querySelector('dialog[role="alertdialog"]')!;
  expect(dialog.textContent).toContain(t('attachment.removeImage'));
  const remove = vi.spyOn(f.model.ops, 'attachmentRemove');
  const removal = f.t.request('attachment.remove', call => call.selected_instance === 'i1' &&
   (call.args as { thread_id?: string }).thread_id === 'lead' && (call.args as { attachment_id?: string }).attachment_id === 'managed');
  const focused = new Promise<void>(resolve => {
   f.host.querySelector('[data-panel-row-id="managed"] [data-panel-row-trigger]')!.addEventListener('focus', () => resolve(), { once: true });
  });
  await act(async () => {
   const confirm = [...dialog.querySelectorAll('button')].find(b => b.textContent === t('attachment.remove'))!;
   confirm.focus(); confirm.click();
  });
  const call = await removal;
  expect(call).toMatchObject({selected_instance:'i1', args:{thread_id:'lead', attachment_id:'managed'}});
  const hint = async () => {
   row.selected = false;
   await act(async () => { f.t.push({t:'changed', config_changed:false, thread_ids:['lead'], list:false});  });
  };
  const receipt = async () => await act(async () => { f.t.ok(call.id, {attachment_id:'managed', removed:true}); await remove.mock.results[0]!.value; });
  if (hintFirst) {await hint(); await receipt(); }
  else { await receipt(); expect(button.isConnected).toBe(true); await hint(); }
  expect(f.host.querySelector('[data-panel-row-id="managed"]')?.textContent).toContain('photo.png');
  expect(button.isConnected).toBe(false);
  await focused;
  expect(document.activeElement?.matches('[data-panel-row-id="managed"] [data-panel-row-trigger]')).toBe(true);
 } finally { f.model.dispose(); f.data.stop(); }
});

it('closes the attachment removal sheet while its removal runs; a refusal then shows outside the sheet (Studio 635)', async () => {
 const f = await setupExposedPanelWithCapabilities(['attachment.list.page']);
 const row = { attachment_id:'managed', source_node_id:'source', thread_id:'lead', path:'/fixture/photo.png', kind:'image', delivery_status:'applied', selected:true, managed:true };
 const answer = f.db.answer.bind(f.db);
 f.db.answer = call => call.command === 'attachment.list' ? {ok:true, result:{items:[row]}} : answer(call);
 try {
  await act(async () => {
   f.t.push({t:'hello',enrolled_owner:null, bridge_version:'test', core_management:true, owner:{state:'connected',info:{protocol_version:85,instance_id:'i1',capabilities:['attachment.list.page']}}});
  });
  await act(async () => { f.host.querySelector<HTMLButtonElement>('[data-panel-tab="outputs"]')!.click(); });
  const t = f.model.t.value;
  await observePublication(f.host, () => !!f.host.querySelector('[data-panel-row-id=managed]'));
  await act(async () => [...f.host.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === t('attachment.removeNamed', {name:'photo.png'}))!.click());
  const dialog = f.host.querySelector('dialog[role="alertdialog"]')!;
  const remove = vi.spyOn(f.model.ops, 'attachmentRemove');
  const removal = f.t.request('attachment.remove', () => true);
  await act(async () => { [...dialog.querySelectorAll('button')].find(b => b.textContent === t('attachment.remove'))!.click(); });
  const call = await removal;
  const close = [...dialog.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === t('common.close'))!;
  expect(close.getAttribute('aria-disabled')).toBeNull();
  await act(async () => close.click());
  expect(f.host.querySelector('dialog[open][role="alertdialog"]')).toBeNull();
  await act(async () => { f.t.ownerError(call.id, 'attachment_in_use', 'The attachment is still in use'); await remove.mock.results[0]!.value; });
  expect(f.host.querySelector('dialog[open][role="alertdialog"]')).toBeNull();
  expect([...f.host.querySelectorAll('.notice[role="alert"]')].some(notice => notice.textContent?.includes('The attachment is still in use'))).toBe(true);
 } finally { f.model.dispose(); f.data.stop(); }
});

// Studio 558 test 5: for the selected Thread, the sidebar menu's Stop/Retry, the status row's Retry/Stop and the
// Work tab's Stop everything are the same decision, read in the mounted App from one model.controls.
describe('selected Thread Stop and Retry agree across the menu, the status row and Work', () => {
  type Case = { name: string; row?: { activity: string; state: string }; image?: { run: string | null; recovering: boolean }; detailRun?: string; stop: boolean; retry: boolean };
  const cases: Case[] = [
    { name: 'row waiting, image recovering', row: { activity: 'waiting', state: 'waiting' }, image: { run: 'run-7', recovering: true }, detailRun: 'run-1', stop: true, retry: true },
    { name: 'row waiting, image running', row: { activity: 'waiting', state: 'waiting' }, image: { run: 'run-7', recovering: false }, detailRun: 'run-1', stop: true, retry: false },
    { name: 'row recovery, image idle', row: { activity: 'recovery', state: 'recovery_wait' }, image: { run: null, recovering: false }, detailRun: 'run-1', stop: false, retry: false },
    { name: 'row recovery, thread.get with a Run', row: { activity: 'recovery', state: 'recovery_wait' }, detailRun: 'run-1', stop: true, retry: true },
    { name: 'row waiting, thread.get with a Run', row: { activity: 'waiting', state: 'waiting' }, detailRun: 'run-1', stop: true, retry: false },
    { name: 'row waiting, thread.get without a Run', row: { activity: 'waiting', state: 'waiting' }, stop: false, retry: false },
    { name: 'own row unread, thread.get with a Run', detailRun: 'run-1', stop: true, retry: false },
  ];
  it.each(cases)('$name', async c => {
    const f = await setupExposedPanelWithCapabilities(c.image ? ['history.window', 'events.thread_execution'] : undefined, { configure(db) {
      if (c.row) db.threads.lead = summary('lead', { ...db.threads.lead, ...c.row }); else delete db.threads.lead;
      if (c.detailRun) db.details.lead!.run_id = c.detailRun; else delete db.details.lead!.run_id;
    } });
    const text = f.model.t.value;
    try {
      await act(async () => { await settle(f.t, f.db); });
      if (c.image) {
        const select = [...f.t.sent].reverse().find(frame => frame.t === 'execution_select' && frame.thread_id === 'lead');
        if (select?.t !== 'execution_select') throw new Error('missing selected demand');
        act(() => f.t.push({ t: 'execution', selection: select.selection, execution: { thread_id: 'lead', run_id: c.image!.run, turn_id: c.image!.run ? 'turn' : null, recovering: c.image!.recovering } }));
      }
      await act(async () => { await settle(f.t, f.db); });
      const workStop = !!f.host.querySelector(`#panel-page-work [aria-label="${text('activity.runningActions')}"]`);
      const status = [...f.host.querySelectorAll<HTMLButtonElement>('[data-conversation-row="status"] button')];
      const statusRetry = status.some(button => button.textContent === text('action.retry') && button.getAttribute('aria-disabled') !== 'true');
      const statusStop = status.some(button => button.textContent === text('action.stop'));
      expect(workStop).toBe(c.stop);
      expect(statusRetry).toBe(c.retry);
      // The status row's Stop belongs to a recovery wait; there it is the same Run as Work's.
      if (f.model.recovery.value) expect(statusStop).toBe(c.stop);
      const row = f.host.querySelector<HTMLAnchorElement>('.side-list a[href="#/conversation/lead"]')?.closest<HTMLElement>('[data-thread-row]');
      expect(!!row).toBe(!!c.row);
      if (row) {
        await act(async () => { row.querySelector<HTMLButtonElement>('[aria-haspopup=menu]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); await Promise.resolve(); });
        const items = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].map(item => item.textContent?.trim());
        expect(items.includes(text('action.stop'))).toBe(c.stop);
        expect(items.includes(text('action.retry'))).toBe(c.retry);
        act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      }
    } finally { f.model.dispose(); f.data.stop(); }
  });
});

it.each(["turn.interrupt", "run.stop"] as const)("reports an unconfirmed %s in the footer after reconnect", async command => {
 const modelStop = command === "turn.interrupt";
 const capabilities = ["history.window"];
 const f = await setup(capabilities, { configure(db) {
  db.threads.lead = summary("lead", { state: "running", activity: "awaiting_model" });
  db.details.lead = { ...db.details.lead!, turn_id: "turn-1" };
 } });
 const t = f.model.t.peek();
 const button = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(item => buttonAccessibleName(item) === label);
 const match = (call: CallFrame) => modelStop
  ? (call.args as { turn_id?: string }).turn_id === "turn-1"
  : (call.args as { run_id?: string }).run_id === "run-1";
 const observe = async (visible: () => boolean, action: () => void) => {
  const outcome = domPublication(f.host, visible);
  try { act(action); await outcome.promise; } finally { outcome.dispose(); }
 };
 const connected = () => f.host.querySelector(`#${CONNECTION_STATUS_ID}`)?.textContent === t("conn.connected");
 try {
  let stop = () => button(f.host, t("composer.stop"));
  if (!modelStop) {
   const work = () => f.host.querySelector('#panel-page-work:not([hidden])');
   const running = () => { const page = work(); return page && button(page, t("activity.runningActions")); };
   const workTab = () => f.host.querySelector<HTMLButtonElement>('[data-panel-tab="work"]');
   await observePublication(f.host, () => !!workTab());
   await observe(() => !!running(), () => workTab()!.click());
   const entry = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === t("action.stopEverythingConfirm"));
   await observe(() => !!entry(), () => running()!.click());
   stop = () => button(f.host.querySelector('[role="alertdialog"]') ?? f.host, t("action.stopEverything"));
   await observe(() => !!stop(), () => entry()!.click());
  } else {
   await observePublication(f.host, () => !!stop() && stop()!.getAttribute("aria-disabled") !== "true");
  }
  const pending = f.t.request(command, match);
  act(() => stop()!.click());
  const unanswered = await pending;
  await observe(() => !connected(), () => f.t.drop());
  const notice = () => f.host.querySelector('footer.status [data-band-notice="error"]');
  const unconfirmed = t(modelStop ? "refusal.interruptUnconfirmed" : "refusal.runStopUnconfirmed");
  await observe(() => connected() && notice()?.textContent?.includes(unconfirmed) === true, () => {
   f.t.open();
   f.t.push({ t: "hello", data_dir: "/temp/owner-a", enrolled_owner: null, bridge_version: "test",
    owner: { state: "connected", info: { instance_id: "i1", protocol_version: 5, operation_epoch: "epoch-1", capabilities } } });
  });
  expect(notice()?.textContent).not.toContain(t(modelStop ? "refusal.action.turn.interrupt" : "refusal.action.run.stop"));
  expect(f.t.calls(command).filter(match).map(call => call.id)).toEqual([unanswered.id]);
 } finally { f.model.dispose(); f.data.stop(); }
});
