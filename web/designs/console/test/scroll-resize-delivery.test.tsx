// @vitest-environment happy-dom
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { render } from '../../../test/mounted-render';
import { animationClock } from '../../../test-support/animation-clock';
import { SavedWindowContent } from '../screens/Conversation';
import { WindowedScroll } from '../screens/WindowedScroll';
import { publicConversationFixture } from './conversation-fixture';

it('keeps the detached reading position across repeated and retired resize deliveries', async () => {
  const f = await publicConversationFixture({ nodes: Array.from({ length: 10 }, (_, i) => ({
    node_id: `row-${i}`, kind: 'user' as const, excerpt: `Saved row ${i}`,
  })) });
  const clock = animationClock(), win = f.model.binding.peek()?.longReader.peek()!;
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {} unobserve() {} disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(320);
  const host = document.createElement('div');
  document.body.append(host);
  try {
    await act(async () => render(<WindowedScroll model={f.model} win={win}
      renderAcceptedView={snapshot => <SavedWindowContent model={f.model} binding={f.model.binding.value} snapshot={snapshot}/>}/>, host, clock.scheduler));
    const box = host.querySelector<HTMLElement>('.scroll')!;
    await act(async () => {
      box.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
      box.scrollTop = 100;
      box.dispatchEvent(new Event('scroll'));
    });
    expect(host.querySelector('.jump-newest button')).not.toBeNull();
    const top = box.scrollTop, writes = vi.spyOn(box, 'scrollTop', 'set');
    const deliver = () => { for (const callback of callbacks) callback([], {} as ResizeObserver); };
    await act(async () => { deliver(); deliver(); clock.deliver(); });
    expect(box.scrollTop).toBe(top);
    expect(host.querySelector('.jump-newest button')).not.toBeNull();
    deliver();
    await act(async () => render(null, host));
    deliver();
    clock.deliver();
    expect(writes).not.toHaveBeenCalled();
  } finally { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
