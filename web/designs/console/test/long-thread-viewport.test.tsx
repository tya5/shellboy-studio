// @vitest-environment happy-dom
import { animationClock } from "../../../test-support/animation-clock";
import '@preact/signals';
import { render } from '../../../test/mounted-render';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { SavedWindowContent } from '../screens/Conversation';
import { SchedulerContext } from "../system/scheduler-context";
import { WindowedScroll } from '../screens/WindowedScroll';
import { publicConversationFixture } from './conversation-fixture';
import { fixtureModel } from '../../../ui-core/test/fixture';
import { flush, settle } from '../../../data/test/harness';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it.each([20, 4_000])('mounts and observes only the viewport plus overscan for %i messages', async count => {
  const nodes = Array.from({length: count}, (_, i) => ({ node_id: `node-${i}`, kind: 'user' as const, excerpt: `Message ${i}` }));
  const f = await publicConversationFixture({ nodes });
  const win = f.model.longReader.peek()!;
  const observed = new Set<Element>();
  vi.stubGlobal('ResizeObserver', class {
    observe(node: Element) { observed.add(node); }
    unobserve(node: Element) { observed.delete(node); }
    disconnect() { observed.clear(); }
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(160);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return Math.min(count, 100) * 40;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = this.matches('.scroll') ? 160 : 40;
    const top = this.matches('.vspace') ? -(this.closest<HTMLElement>('.scroll')?.scrollTop ?? 0) : 0;
    return { top, bottom: top + height, height } as DOMRect;
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>, host));
    const rows = () => Array.from(host.querySelectorAll('[data-viewport-key]'));
    expect(win.acceptedView.peek().rows).toHaveLength(Math.min(count, 100));
    expect(rows().length).toBeGreaterThanOrEqual(4);
    expect(rows().length).toBeLessThanOrEqual(13);
    expect(rows().every(row => observed.has(row))).toBe(true);
    expect(observed.size).toBe(rows().length + 1);
    expect(host.querySelector(`[data-node="node-${count - 1}"]`)).not.toBeNull();
    const box = host.querySelector<HTMLElement>('.scroll')!;
    const newest = rows().at(-1)! as HTMLElement;
    newest.tabIndex = -1;
    await act(async () => { newest.focus(); });
    expect(document.activeElement).toBe(newest);
    await act(async () => {
      box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -160 }));
      box.scrollTop = 80;
      box.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(newest.isConnected).toBe(true);
    expect(document.activeElement).toBe(newest);
    expect(rows().length).toBeLessThanOrEqual(14);
    await act(async () => {
      box.scrollTop = box.scrollHeight - box.clientHeight;
      box.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(rows().at(-1)).toBe(newest);
    expect(document.activeElement).toBe(newest);
    await act(async () => {
      box.focus();
      box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -160 }));
      box.scrollTop = 80;
      box.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(newest.isConnected).toBe(false);
    expect(observed.has(newest)).toBe(false);
    expect(rows().length).toBeLessThanOrEqual(13);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
  expect(observed.size).toBe(0);
});

it('keeps the mounted reading row and its position when Load Earlier prepends rows before resize delivery', async () => {
  const row = (id: string) => ({node_id: id, kind: 'user' as const, excerpt: id});
  const original = Array.from({length: 120}, (_, i) => row(`kept-${i}`));
  const f = await publicConversationFixture({nodes: original});
  const win = f.model.longReader.peek()!;
  const host = document.createElement('div');
  document.body.append(host);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(160);
  let grew = false;
  const height = (node: Element) => node.hasAttribute('data-viewport-key')
    ? (grew && node.getAttribute('data-node') === 'kept-24' ? 400 : 40)
    : parseFloat((node as HTMLElement).style.height) || 0;
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return Array.from(this.querySelector('.conversation-items')?.children ?? []).reduce((sum, child) => sum + height(child), 0);
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const scroll = this.closest<HTMLElement>('.scroll')?.scrollTop ?? 0;
    let top = this.matches('.vspace, [data-viewport-key]') ? -scroll : 0;
    if (this.hasAttribute('data-viewport-key')) {
      for (let sibling = this.previousElementSibling; sibling; sibling = sibling.previousElementSibling) top += height(sibling);
    }
    const h = this.matches('.scroll') ? 160 : this.matches('.conversation-height-token') ? 40 : height(this);
    return { top, bottom: top + h, height: h } as DOMRect;
  });
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>, host));
    const box = host.querySelector<HTMLElement>('.scroll')!;
    await act(async () => {
      box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -160 }));
      box.scrollTop = 330;
      box.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    const jump = () => host.querySelector('.jump-newest button');
    expect(jump()).not.toBeNull();
    const earlier = host.querySelector<HTMLButtonElement>('.history-older button')!;
    const before = new Set(f.t.calls('history.window').map(call => call.id));
    await act(async () => earlier.click());
    const pending = f.t.calls('history.window').find(call => !before.has(call.id) && (call.args as { ordinal?: number }).ordinal === 0);
    if (!pending) throw new Error('Load Earlier did not request the older page');
    // A mounted overscan row expands before any ResizeObserver delivery.
    grew = true;
    const current = () => box.querySelector<HTMLElement>('[data-node="kept-24"]');
    const reading = current();
    const rect = reading!.getBoundingClientRect();
    const offset = rect.top - box.getBoundingClientRect().top;
    expect(offset).toBeLessThan(0);
    expect(rect.bottom).toBeGreaterThan(box.getBoundingClientRect().bottom);
    const page = f.db.answer(pending);
    if (!page.ok) throw new Error('Expected an older history page');
    await act(async () => { f.db.answered.add(pending.id); f.t.ok(pending.id, page.result); await flush(); });
    expect(host.querySelector('.history-older button')).toBeNull();
    expect(current()).toBe(reading);
    expect(reading?.getBoundingClientRect().top).toBe(offset);
    expect(jump()).not.toBeNull();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('restores the mounted reading row after a passive resize temporarily makes the whole cut fit', async () => {
  const nodes = Array.from({length: 12}, (_, i) => ({node_id: `reading-${i}`, kind: 'user' as const, excerpt: `Message ${i}`}));
  const f = await publicConversationFixture({nodes});
  const win = f.model.longReader.peek()!;
  const clock = animationClock();
  let resize: ResizeObserverCallback;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resize = callback; }
    observe() {} unobserve() {} disconnect() {}
  });
  vi.stubGlobal("devicePixelRatio", 2);
  let viewport = 160, fractionalShift = 0;
  const extent = nodes.length * 40;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => viewport);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => Math.max(extent, viewport));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const scroll = this.closest<HTMLElement>('.scroll')?.scrollTop ?? 0;
    let top = this.matches('.vspace, [data-viewport-key]') ? -scroll : 0;
    if (this.hasAttribute('data-viewport-key')) {
      top += fractionalShift;
      for (let sibling = this.previousElementSibling; sibling; sibling = sibling.previousElementSibling)
        top += sibling.hasAttribute('data-viewport-key') ? 40 : parseFloat((sibling as HTMLElement).style.height) || 0;
    }
    const height = this.matches('.scroll') ? viewport : 40;
    return {top, bottom: top + height, height} as DOMRect;
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => render(<SchedulerContext.Provider value={clock.scheduler}>
      <WindowedScroll model={f.model} win={win}
        renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>
    </SchedulerContext.Provider>, host));
    const box = host.querySelector<HTMLElement>('.scroll')!;
    const readingOffset = () => {
      const row = box.querySelector('[data-node="reading-3"]');
      if (!row) throw new Error('Reading row left the mounted cut');
      return row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    };
    const detached = () => host.querySelector('.jump-newest button');
    const publishResize = () => {
      resize!([{target: box, contentRect: box.getBoundingClientRect(), borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: []}], {} as ResizeObserver);
      clock.deliver();
    };
    await act(async () => {
      box.dispatchEvent(new WheelEvent('wheel', {bubbles: true, deltaY: -190}));
      box.scrollTop = 130;
      box.dispatchEvent(new Event('scroll', {bubbles: true}));
    });
    const offset = readingOffset();
    expect(offset).toBe(-10);
    expect(detached()).not.toBeNull();
    await act(async () => {
      viewport = extent;
      box.scrollTop = 0; // The browser clamps to the new zero range before notification.
      publishResize();
      box.dispatchEvent(new Event('scroll', {bubbles: true}));
    });
    expect(detached()).not.toBeNull();
    await act(async () => { viewport = 160; publishResize(); });
    expect(detached()).not.toBeNull();
    expect(readingOffset()).toBe(offset);
    const write = vi.spyOn(box, 'scrollTop', 'set');
    const restingTop = box.scrollTop;
    fractionalShift = 0.5;
    for (let frame = 0; frame < 8; frame++) {
      await act(async () => publishResize());
      expect(box.scrollTop).toBe(restingTop);
      expect(readingOffset()).toBe(offset + 0.5);
    }
    expect(write).not.toHaveBeenCalled();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each([true, false])('reveals a mounted queued History row (initially visible: %s)', async visible => {
  const f = await publicConversationFixture({ nodes: Array.from({ length: 20 }, (_, i) => ({
    node_id: `queued-fixture-${i}`, kind: 'user' as const, excerpt: `Saved row ${i}`,
  })) });
  const win = f.model.longReader.peek()!;
  const host = document.body.appendChild(document.createElement('div'));
  const reveal: { current: ((node: HTMLElement) => void) | undefined } = { current: undefined };
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const box = this.closest<HTMLElement>('.scroll');
    const top = this.matches('[data-canonical-queued]') ? (visible ? 330 : 250) - (box?.scrollTop ?? 0) : 0;
    return new DOMRect(0, top, 500, this === box ? 100 : 20);
  });
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win} reveal={reveal}
      renderAcceptedView={snapshot => <><SavedWindowContent model={f.model} snapshot={snapshot}/><aside data-canonical-queued="queued" tabIndex={-1}>Queued message</aside></>}/>, host));
    const box = host.querySelector<HTMLElement>('.scroll')!;
    const queued = host.querySelector<HTMLElement>('[data-canonical-queued]')!;
    const jump = () => host.querySelector('.jump-newest button');
    expect(box.scrollTop).toBe(300);
    expect(jump()).toBeNull();
    const write = vi.spyOn(box, 'scrollTop', 'set');
    await act(async () => { queued.focus({ preventScroll: true }); reveal.current!(queued); });
    expect(document.activeElement).toBe(queued);
    expect(box.scrollTop).toBe(visible ? 300 : 250);
    expect(queued.getBoundingClientRect().top).toBe(visible ? 30 : 0);
    if (visible) {
      expect(write).not.toHaveBeenCalled();
      expect(jump()).toBeNull();
    } else expect(jump()).not.toBeNull();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('mounts only a slice of a single expanded Work group', async () => {
  const nodes = Array.from({length: 80}, (_, i) => ({ node_id: `work-${i}`, kind: 'assistant_response' as const,
    items: [{kind: 'reasoning_unavailable' as const, item_identity: `marker-${i}`}] }));
  const f = await publicConversationFixture({ nodes });
  const win = f.model.longReader.peek()!;
  const observed = new Set<Element>();
  vi.stubGlobal('ResizeObserver', class {
    observe(node: Element) { observed.add(node); }
    unobserve(node: Element) { observed.delete(node); }
    disconnect() { observed.clear(); }
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(160);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = this.matches('.scroll') ? 160 : 40;
    const top = this.matches('.vspace') ? -(this.closest<HTMLElement>('.scroll')?.scrollTop ?? 0) : 0;
    return { top, bottom: top + height, height } as DOMRect;
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    expect(win.acceptedView.peek().displayPlan?.workGroups.map(group => group.memberKeys.length)).toEqual([80]);
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>, host));
    const details = host.querySelector<HTMLDetailsElement>('details[data-work-group]')!;
    expect(details.open).toBe(false);
    expect(host.querySelectorAll('[data-work-item-key]')).toHaveLength(0);
    await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
    const workRows = [...host.querySelectorAll('[data-work-item-key]')];
    expect(workRows.length).toBeGreaterThanOrEqual(4);
    expect(workRows.length).toBeLessThanOrEqual(13);
    expect(workRows.every(row => observed.has(row))).toBe(true);
    expect(host.querySelectorAll('details[data-work-group]')).toHaveLength(1);
    expect(details.querySelector('summary')?.hidden).toBe(false);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
  expect(observed.size).toBe(0);
});

it.each(['model', 'tool', 'both'] as const)('keeps the measured conversation steady during %s updates', async mode => {
  const nodes = Array.from({length: 24}, (_, i) => ({node_id: `node-${i}`, kind: 'user' as const, excerpt: `Message ${i}`}));
  const tool = mode !== 'model';
  const model = mode !== 'tool';
  const exec = 'running-tool';
  const f = await publicConversationFixture({ nodes: tool ? [...nodes, {node_id: 'tool', kind: 'assistant_response',
    items: [{kind: 'tool_call', item_identity: 'call', execution_ids: [exec]}], executions: [{execution_id: exec, kind: 'shell', state: 'running'}]}] : nodes,
    work: tool ? [{kind: 'shell', id: exec, execution_id: exec, thread_id: 'lead', state: 'running'}] : [] });
  if (tool) {
    f.db.outputs[exec] = 'First output';
    f.db.shells.lead = [{execution_id: exec, state: 'running'}];
    f.model.toolStepChoices.value = new Map([[exec, true]]);
  }
  const win = f.model.longReader.peek()!;
  const observed = new Set<Element>();
  vi.stubGlobal('ResizeObserver', class {
    observe(node: Element) { observed.add(node); }
    unobserve(node: Element) { observed.delete(node); }
    disconnect() { observed.clear(); }
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(160);
  const heightOf = (element: Element) => 40 + (element.textContent?.match(/ next/g)?.length ?? 0) * 12;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const scroller = this.closest<HTMLElement>('.scroll');
    let top = this.matches('.vspace, [data-viewport-key]') ? -(scroller?.scrollTop ?? 0) : 0;
    if (this.hasAttribute('data-viewport-key')) {
      for (const element of scroller?.querySelectorAll<HTMLElement>('.vspace [data-viewport-key], .vspace [aria-hidden="true"][style]') ?? []) {
        if (element === this) break;
        top += element.hasAttribute('data-viewport-key') ? heightOf(element) : parseFloat(element.style.height) || 0;
      }
    }
    const height = this.matches('.scroll') ? 160 : heightOf(this);
    return {top, bottom: top + height, height} as DOMRect;
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>, host));
    const stream = (offset: number, text: string) => f.t.push({t: 'live', thread_id: 'lead', attempt_id: 'fixture', gap: false,
      deltas: [{offset, reasoning: false, text}]});
    if (tool) await act(async () => {
      const group = host.querySelector<HTMLDetailsElement>('details[data-work-group]')!;
      group.open = true;
      group.dispatchEvent(new Event('toggle'));
      await settle(f.t, f.db);
    });
    if (tool) await act(async () => { await settle(f.t, f.db); });
    if (model) await act(async () => { stream(0, 'First'); await settle(f.t, f.db); });
    const live = host.querySelector('[data-handoff-attempt="fixture"]')!;
    const neighbor = host.querySelector('[data-node="node-23"]')!;
    const toolRow = host.querySelector('[data-node="tool"][data-work-item-key]');
    if (model) {
      expect(live?.textContent).toContain('First');
      expect(observed.has(live)).toBe(true);
    }
    if (tool) expect(toolRow?.textContent).toContain('First output');
    expect(neighbor).not.toBeNull();
    const extent = () => [...host.querySelectorAll<HTMLElement>('.vspace [aria-hidden="true"][style]')]
      .reduce((total, node) => total + (parseFloat(node.style.height) || 0), 0)
      + [...host.querySelectorAll('.vspace [data-viewport-key]')].reduce((total, row) => total + heightOf(row), 0);
    const box = host.querySelector<HTMLElement>('.scroll')!;
    Object.defineProperty(box, 'scrollHeight', { get: extent });
    let height = extent();
    expect(height).toBeGreaterThan(160);
    for (const offset of [5, 10, 15]) {
      await act(async () => {
        if (tool) f.db.outputs[exec] += ' next';
        f.t.push({t: 'changed', thread_ids: ['lead'], list: false, config_changed: false});
        if (model) stream(offset, ' next');
        await settle(f.t, f.db);
      });
      if (model) expect(host.querySelector('[data-handoff-attempt="fixture"]')).toBe(live);
      if (tool) expect(host.querySelector('[data-node="tool"][data-work-item-key]')).toBe(toolRow);
      expect(host.querySelector('[data-node="node-23"]')).toBe(neighbor);
      expect(win.following.peek()).toBe(true);
      expect(box.scrollTop).toBe(box.scrollHeight - box.clientHeight);
      expect(extent()).toBeGreaterThanOrEqual(height);
      height = extent();
    }
    if (model) expect(live.textContent).toContain('First next next next');
    if (tool) expect(toolRow?.textContent).toContain('First output next next next');
    await act(async () => {
      box.dispatchEvent(new WheelEvent('wheel', {bubbles: true, deltaY: -1}));
      box.scrollTop = 80;
      box.dispatchEvent(new Event('scroll', {bubbles: true}));
    });
    const anchored = host.querySelector('[data-node="node-2"]');
    expect(anchored).not.toBeNull();
    expect(win.following.peek()).toBe(false);
    const anchoredExtent = extent();
    await act(async () => {
      if (tool) f.db.outputs[exec] += ' anchored';
      f.t.push({t: 'changed', thread_ids: ['lead'], list: false, config_changed: false});
      if (model) stream(20, ' anchored');
      await settle(f.t, f.db);
    });
    expect(host.querySelector('[data-node="node-2"]')).toBe(anchored);
    expect(box.scrollTop).toBe(80);
    expect(extent()).toBeGreaterThanOrEqual(anchoredExtent);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(['following', 'anchored'] as const)('keeps an open Work group when new results turn a full viewport into a slice (%s)', async mode => {
  const messages = Array.from({length: 6}, (_, i) => ({node_id: `prefix-${i}`, kind: 'user', excerpt: `Message ${i}`}));
  const call = {node_id: 'original-call', kind: 'assistant_response',
    items: [{kind: 'tool_call' as const, item_identity: 'first-call', execution_ids: ['first-exec']}],
    executions: [{execution_id: 'first-exec', kind: 'shell', state: 'completed'}]};
  const result = {node_id: 'original-result', kind: 'tool_result',
    items: [{kind: 'tool_result' as const, item_identity: 'first-result', execution_ids: ['first-exec']}],
    executions: call.executions};
  const extra = Array.from({length: 5}, (_, i) => ({node_id: `new-work-${i}`, kind: 'assistant_response',
    items: [{kind: 'tool_call' as const, item_identity: `extra-${i}`, execution_ids: [`exec-${i}`]}],
    executions: [{execution_id: `exec-${i}`, kind: 'shell', state: 'completed'}]}));
  const f = await publicConversationFixture({nodes: [...messages, call]});
  const win = f.model.longReader.peek()!;
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(160);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = this.matches('.vspace') ? -(this.closest<HTMLElement>('.scroll')?.scrollTop ?? 0) : 0;
    const height = this.matches('.scroll') ? 160 : 40;
    return {top, bottom: top + height, height} as DOMRect;
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>, host));
    const box = host.querySelector<HTMLElement>('.scroll')!;
    const extent = () => [...host.querySelectorAll<HTMLElement>('.vspace [aria-hidden="true"][style]')]
      .reduce((sum, node) => sum + (parseFloat(node.style.height) || 0), 0) + host.querySelectorAll('.vspace [data-viewport-key]').length * 40;
    Object.defineProperty(box, 'scrollHeight', {get: extent});
    await act(async () => {
      box.scrollTop = box.scrollHeight - box.clientHeight;
      box.dispatchEvent(new Event('scroll', {bubbles: true}));
    });
    const group = host.querySelector<HTMLDetailsElement>('details[data-work-group]')!;
    const summary = group.querySelector('summary')!;
    await act(async () => { group.open = true; group.dispatchEvent(new Event('toggle')); });
    const first = host.querySelector('[data-node="original-call"][data-work-item-key]');
    const anchor = host.querySelector('[data-node="prefix-1"]');
    expect(first).not.toBeNull();
    expect(anchor).not.toBeNull();
    const shownCount = () => Number(summary.textContent?.match(/\d+/)?.[0]);
    const countBefore = shownCount();
    const heightBefore = extent();
    expect(host.querySelector('[data-node="prefix-0"]')).not.toBeNull();
    await act(async () => {
      f.db.history.lead = [...messages, call, result, ...extra];
      win.changed();
      if (mode === 'anchored') {
        // The read is already admitted; detach before delivering its owner reply.
        box.dispatchEvent(new WheelEvent('wheel', {bubbles: true, deltaY: -1}));
        box.scrollTop = 40;
        box.dispatchEvent(new Event('scroll', {bubbles: true}));
        expect(win.following.peek()).toBe(false);
      }
      await settle(f.t, f.db);
    });
    expect(host.querySelector('details[data-work-group]')).toBe(group);
    expect(group.querySelector('summary')).toBe(summary);
    expect(group.open).toBe(true);
    expect(win.acceptedView.peek().rows.some(row => row.node_id === 'original-result')).toBe(true);
    expect(shownCount()).toBeGreaterThan(countBefore);
    expect(extent()).toBeGreaterThanOrEqual(heightBefore);
    expect(host.querySelector('[data-node="original-call"][data-work-item-key]')).toBe(first);
    expect(win.following.peek()).toBe(mode === 'following');
    if (mode === 'following') {
      expect(host.querySelector('[data-node="prefix-0"]')).toBeNull();
      expect(box.scrollTop).toBe(box.scrollHeight - box.clientHeight);
    } else {
      expect(host.querySelector('[data-node="prefix-1"]')).toBe(anchor);
      expect(host.querySelector('[data-node="new-work-4"]')).toBeNull();
      expect(box.scrollTop).toBe(40);
    }
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('updates the mounted suffix after a measured compaction cut at the same scroll position', async () => {
  const user = (id: string) => ({node_id: id, kind: 'user' as const, excerpt: id});
  const suffix = Array.from({length: 12}, (_, i) => user(i === 4 ? 'shell-start' : `saved-${i}`));
  const f = await publicConversationFixture({nodes: [user('trimmed'), ...suffix]});
  const win = f.model.longReader.peek()!;
  let notifyResize!: ResizeObserverCallback;
  let tall = true;
  const changesHeight = (row: HTMLElement) => ['saved-10', 'saved-11'].includes(row.dataset.node ?? '');
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { notifyResize = callback; }
    observe() {} unobserve() {} disconnect() {}
  });
  const clock = animationClock();
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(160);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const top = this.matches('.vspace') ? -(this.closest<HTMLElement>('.scroll')?.scrollTop ?? 0) : 0;
    const height = this.matches('.scroll') ? 160 : tall && changesHeight(this) ? 160 : 40;
    return {top, bottom: top + height, height} as DOMRect;
  });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>, host, clock.scheduler));
    const summary = {node_id: 'summary', kind: 'summary' as const, items: [{kind: 'text' as const, item_identity: 'summary', text: 'Trimmed prefix', text_complete: true}]};
    await act(async () => f.publish({nodes: [summary, ...suffix]}));
    const box = host.querySelector<HTMLElement>('.scroll')!;
    const accepted = win.acceptedView.peek();
    expect(accepted.rows.some(row => row.node_id === 'shell-start')).toBe(true);
    expect(box.querySelector('[data-node="shell-start"]')).toBeNull();
    const top = box.scrollTop;
    const reads = f.t.calls('history.window').length;
    const resized = [...box.querySelectorAll<HTMLElement>('[data-node]')].filter(changesHeight);
    tall = false;
    await act(async () => {
      notifyResize(resized.map(target => ({target, contentRect: target.getBoundingClientRect(),
        borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: []})), {} as ResizeObserver);
      clock.deliver();
    });
    expect(box.scrollTop).toBe(top);
    expect(f.t.calls('history.window')).toHaveLength(reads);
    const restored = box.querySelector('[data-node="shell-start"]');
    const later = box.querySelector('[data-node="saved-10"]');
    expect(restored).not.toBeNull();
    expect(later).not.toBeNull();
    expect(restored!.compareDocumentPosition(later!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it('settles Working from the same accepted History cut without a fresh Thread end marker', async () => {
  const f = await publicConversationFixture({
    nodes: [...Array.from({length: 202}, (_, i) => ({node_id: `older-${i}`, kind: 'user' as const, excerpt: `Earlier ${i}`})),
      {node_id: 'previous-answer', kind: 'assistant_response', provenance: {turn_id: 'previous'},
      items: [{kind: 'text', item_identity: 'previous-body', text: 'Previous reply', text_complete: true}]},
      {node_id: 'answer', kind: 'assistant_response', provenance: {turn_id: 'current'},
        items: [{kind: 'text', item_identity: 'body', text: 'Saved reply', text_complete: true}]}],
    work: [{kind: 'turn', id: 'current', turn_id: 'current', thread_id: 'lead', state: 'running'}],
  });
  const win = f.model.longReader.peek()!;
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/>, host));
    f.db.details.lead = {...f.db.details.lead!, last_end_message: {turn_id: 'current', node_id: 'answer'}};
    const observe = async (ids: string[]) => {
      f.db.historyEndedTurns.lead = ids;
      f.db.history.lead!.shift(); // The selected path was trimmed.
      const revision = (win.acceptedView.peek().revision ?? 0) + 1;
      f.db.historyRevisions.lead = revision;
      f.db.history.lead!.push({node_id: `rewrite-${revision}`, kind: 'user', excerpt: 'Rewrite tail'});
      await act(async () => {
        f.t.push({t: "changed", thread_ids: ["lead"], list: false, config_changed: false});
        await settle(f.t, f.db);
      });
    };
    await observe(['previous']);
    expect(host.querySelector('[data-tail-progress]')).not.toBeNull();
    expect(host.querySelector('[data-node="answer"]')?.textContent).toContain('Saved reply');
    await observe(['previous', 'current']);
    expect(host.querySelector('[data-tail-progress]')).toBeNull();
    expect(host.querySelector('[data-node="answer"]')?.textContent).toContain('Saved reply');
    const mark = f.t.calls('history.window').length;
    f.db.historyEndedTurns.lead = [];
    await act(async () => { win.requestOlder(); await settle(f.t, f.db); });
    const shared = f.t.calls('history.window').slice(mark);
    expect(shared.length).toBeGreaterThan(0);
    for (const call of shared) expect(call.args).not.toHaveProperty('include_observation');
    expect(host.querySelector('[data-tail-progress]')).toBeNull();
    const tailMark = f.t.calls('history.window').length;
    const oldTail = f.db.history.lead!.at(-1)!.node_id;
    f.db.history.lead!.push(...Array.from({length: 150}, (_, i) => ({node_id: `newer-${i}`, kind: 'user' as const, excerpt: `Newer ${i}`})));
    await observe([]);
    const rewrite = f.t.calls('history.window').slice(tailMark);
    const probe = rewrite.find(call => (call.args as {node_id?: string}).node_id === oldTail);
    expect(probe).toBeDefined();
    expect(probe!.args).not.toHaveProperty('include_observation');
    const observed = rewrite.filter(call => (call.args as {include_observation?: boolean}).include_observation);
    expect(observed.length).toBeGreaterThan(0);
    for (const {args} of observed) {
      const {before, after} = args as {before: number; after: number};
      expect(before + after + 1).toBeLessThanOrEqual(128);
    }
    expect(win.acceptedView.peek().rows.some(row => row.node_id === 'answer')).toBe(false);
    expect(host.querySelector('[data-tail-progress]')).toBeNull();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each([
  { scenario: 'Work arrives after the ended tail', replaceTail: false, working: false },
  { scenario: 'a newer tail replaces unmatched proof before Work arrives', replaceTail: true, working: true },
])('projects Working when $scenario', async ({replaceTail, working}) => {
  const f = await fixtureModel({ route: 'conversation', threadId: 'lead', settle: false, configure(db) {
    db.history.lead = [{node_id: 'answer', kind: 'assistant_response', provenance: {turn_id: 'current'},
      items: [{kind: 'text', item_identity: 'body', text: 'Saved reply', text_complete: true}]}];
    db.historyEndedTurns.lead = ['current'];
    db.work.lead = [{kind: 'turn', id: 'current', turn_id: 'current', thread_id: 'lead', state: 'running'}];
  } });
  function DelayedWorkView() {
    const reader = f.model.longReader.value;
    return reader ? <WindowedScroll model={f.model} win={reader}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} snapshot={snapshot}/>}/> : null;
  }
  const host = document.createElement('div');
  document.body.append(host);
  try {
    const track = f.t.onCall;
    f.t.onCall = call => {
      track?.(call);
      if (call.command === 'status' && (call.args as {thread_id?: string}).thread_id === 'lead') f.db.answered.add(call.id);
    };
    await act(async () => { render(<DelayedWorkView/>, host); await settle(f.t, f.db); });
    const pending = f.t.calls('status').filter(call => (call.args as {thread_id?: string}).thread_id === 'lead');
    expect(pending).toHaveLength(1);
    expect(host.querySelector('[data-node="answer"]')?.textContent).toContain('Saved reply');
    if (replaceTail) {
      const reader = f.model.longReader.peek()!;
      f.db.historyEndedTurns.lead = [];
      f.db.history.lead = [{node_id: 'new-tail', kind: 'user', excerpt: 'New tail'}];
      f.db.historyRevisions.lead = (reader.acceptedView.peek().revision ?? 0) + 1;
      await act(async () => { reader.changed(); await settle(f.t, f.db); });
      expect(host.querySelector('[data-node="new-tail"]')).not.toBeNull();
    }
    const historyReads = f.t.calls('history.window').length;
    const page = f.db.answer(pending[0]!);
    if (!page.ok) throw new Error('expected a Work page');
    await act(async () => { f.t.ok(pending[0]!.id, page.result); await settle(f.t, f.db); });
    expect(f.t.calls('history.window')).toHaveLength(historyReads);
    expect(host.querySelector('[data-tail-progress]') !== null).toBe(working);
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); }
});
