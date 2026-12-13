import {scrollModel} from './scroll-model';
// @vitest-environment happy-dom
import '@preact/signals';
import { signal } from '@preact/signals-core';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppModel } from '../../../ui-core/src';
import { rig as realWindow, type Rig } from '../../../ui-core/test/window-owner';
import { WindowedScroll } from '../screens/WindowedScroll';
let host:HTMLDivElement|undefined,r:Rig|undefined;
afterEach(()=>{if(host)render(null,host);host?.remove();r?.w.dispose();r?.data.stop();host=undefined;r=undefined;vi.restoreAllMocks();});
const model=()=>{if(!r)throw new Error("Scroll fixture has no current owner");return scrollModel(r.handle);};
it('real pending scroll request is non-consuming until a current commit and invalid after disposal',async()=>{
  r=await realWindow(3);await r.settle();const w=r.w;
  w.jumpToEnd();await r.settle();const ref=w.acceptedView.peek(),request=w.peekScroll(ref);
  expect(request).toBeDefined();expect(w.peekScroll(ref)).toBe(request);
  expect(w.consumeScroll(ref,{})).toBe(false);expect(w.peekScroll(ref)).toBe(request);
  expect(w.consumeScroll(ref,request!.id)).toBe(true);expect(w.acceptedView.peek()).toBe(ref);
  expect(w.peekScroll(ref)).toBeUndefined();expect(w.consumeScroll(ref,request!.id)).toBe(false);
  w.dispose();expect(w.acceptedView.isCurrent(ref)).toBe(false);expect(w.consumeScroll(ref,request!.id)).toBe(false);
});
it('renders one accepted-view slot without legacy node wrappers or a duplicate live tail',async()=>{
  r=await realWindow(3);await r.settle();const w=r.w;
  const slot=vi.fn((snapshot:ReturnType<typeof w.acceptedView.peek>)=><div class="conversation-items">{snapshot.rows.map(row=><div key={row.node_id} data-item-key={row.node_id} data-node={row.node_id}>item</div>)}<div class="live-tail">owned live</div></div>);
  host=document.createElement('div');document.body.append(host);
  await act(async()=>render(<WindowedScroll model={model()} win={w} renderAcceptedView={slot}/>,host!));
  expect(slot).toHaveBeenCalled();
  expect(host.querySelectorAll('.conversation-items')).toHaveLength(1);
  expect(host.querySelectorAll('.vrow')).toHaveLength(0);
  expect(host.querySelectorAll('.live-tail')).toHaveLength(1);
  expect(host.querySelector('[data-duplicate-live]')).toBeNull();
});

async function mountRewrite() {
  r = await realWindow(8);
  await r.settle();
  const fixture = r;
  const w = fixture.w;
  host = document.createElement('div');
  document.body.append(host);
  const slot = (snapshot: ReturnType<typeof w.acceptedView.peek>) => <div class="conversation-items">{snapshot.rows.map(row =>
    <div key={row.node_id} data-item-key={row.node_id} data-node={row.node_id}>{row.excerpt}</div>)}</div>;
  await act(async () => render(<WindowedScroll model={model()} win={w} renderAcceptedView={slot} />, host!));
  const box = host.querySelector<HTMLElement>('.scroll')!;
  Object.defineProperties(box, { scrollHeight: { value: 400 }, clientHeight: { value: 120 } });
  box.scrollTop = 280;
  await act(async () => { box.dispatchEvent(new Event('scroll')); });
  return { fixture, w, box };
}

it('keeps followed rows mounted and the same scroll during and after compaction', async () => {
  const { fixture, w, box } = await mountRewrite();
  const tail = box.querySelector('[data-node="n0-7"]');
  const prior = box.querySelector('[data-node="n0-6"]');
  expect(tail).not.toBeNull();
  expect(prior).not.toBeNull();
  fixture.owner.rewrite(7);
  fixture.owner.nodeId = i => i === 0 ? 'summary-0' : `n0-${i + 1}`;
  const answer = fixture.owner.answer.bind(fixture.owner);
  fixture.owner.answer = call => (call.args as { node_id?: string }).node_id === 'n0-7'
    ? answer({ ...call, args: { ...call.args as object, node_id: undefined, ordinal: 6 } }) : answer(call);
  const assertStable = () => {
    expect(box.querySelector('[data-node="n0-7"]')).toBe(tail);
    expect(box.querySelector('[data-node="n0-6"]')).toBe(prior);
    expect(box.querySelector('.loadrows')).toBeNull();
    expect(box.textContent).not.toContain('convo.pathChanged');
    expect(box.scrollTop).toBe(280);
  };
  await act(async () => { w.changed(); });
  assertStable();
  await act(async () => { await fixture.settle(); });
  expect(box.querySelector('[data-node="summary-0"]')).not.toBeNull();
  assertStable();
});

it.each(['scroll', 'dismiss'])('shows one rewind notice and clears it on %s', async method => {
  const { fixture, w, box } = await mountRewrite();
  fixture.owner.rewrite(5);
  await act(async () => { w.changed(); await fixture.settle(); });
  const noticeCount = () => (box.textContent ?? '').split('convo.pathChanged').length - 1;
  expect(noticeCount()).toBe(1);
  // The scroll event emitted by the programmatic reposition is not a dismissal.
  await act(async () => { box.dispatchEvent(new Event('scroll')); });
  expect(noticeCount()).toBe(1);
  await act(async () => {
    if (method === 'dismiss') [...box.querySelectorAll('button')].find(button => button.textContent === 'common.close')!.click();
    else { box.scrollTop = 220; box.dispatchEvent(new Event('scroll')); }
  });
  expect(noticeCount()).toBe(0);
  await act(async () => { w.changed(); await fixture.settle(); });
  expect(noticeCount()).toBe(0);
});
