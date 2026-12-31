// @vitest-environment happy-dom
// Studio issue 752: while a person holds a pointer down inside a Conversation, Studio does not move it. Following
// resumes at the release (or cancel, lost capture, window blur) and catches up once.
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from '../../../test/mounted-render';
import { animationClock } from '../../../test-support/animation-clock';
import { SavedWindowContent } from '../screens/Conversation';
import { WindowedScroll } from '../screens/WindowedScroll';
import { publicConversationFixture } from './conversation-fixture';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function followingConversation() {
  const f = await publicConversationFixture({ nodes: Array.from({ length: 10 }, (_, i) => ({
    node_id: `row-${i}`, kind: 'user' as const, excerpt: `Saved row ${i}`,
  })) });
  const clock = animationClock(), win = f.model.binding.peek()?.longReader.peek()!;
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {} unobserve() {} disconnect() {}
  });
  let height = 320;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height);
  const host = document.body.appendChild(document.createElement('div'));
  const reveal: { current: ((node: HTMLElement) => void) | undefined } = { current: undefined };
  await act(async () => render(<WindowedScroll model={f.model} win={win} reveal={reveal}
    renderAcceptedView={snapshot => <SavedWindowContent model={f.model} binding={f.model.binding.value} snapshot={snapshot}/>}/>, host, clock.scheduler));
  const box = host.querySelector<HTMLElement>('.scroll')!;
  /** The reply grows by one line and the browser reports the new layout. */
  const grow = async () => {
    height += 20;
    await act(async () => { for (const callback of callbacks) callback([], {} as ResizeObserver); clock.deliver(); });
  };
  const pointer = (target: EventTarget, type: string, pointerId = 1) =>
    act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId })); });
  /** The person's own scroll (a finger pan, the browser's autoscroll while a selection is dragged past the edge). */
  const scroll = (top: number) => act(() => { box.scrollTop = top; box.dispatchEvent(new Event('scroll')); });
  const row = () => host.querySelector<HTMLElement>('[data-viewport-key]')!;
  return { box, grow, pointer, scroll, row, reveal, end: () => height - 120,
    done() { render(null, host); host.remove(); f.model.dispose(); f.data.stop(); } };
}

it('keeps a following Conversation still while a press is held, and catches up once at the release', async () => {
  const page = await followingConversation();
  try {
    await page.grow();
    expect(page.box.scrollTop).toBe(page.end());
    const top = page.box.scrollTop;
    page.pointer(page.row(), 'pointerdown');
    await page.grow();
    await page.grow();
    expect(page.box.scrollTop).toBe(top);
    page.pointer(window, 'pointerup');
    expect(page.box.scrollTop).toBe(page.end());
  } finally { page.done(); }
});

it('follows on while a pointer is held elsewhere, and every end of a press resumes following', async () => {
  const page = await followingConversation();
  try {
    page.pointer(document.body, 'pointerdown');
    await page.grow();
    expect(page.box.scrollTop).toBe(page.end());
    page.pointer(window, 'pointerup');
    for (const end of ['pointercancel', 'lostpointercapture', 'blur']) {
      page.pointer(page.row(), 'pointerdown', 2);
      await page.grow();
      expect(page.box.scrollTop).toBe(page.end() - 20);
      if (end === 'blur') act(() => { window.dispatchEvent(new FocusEvent('blur')); });
      else page.pointer(page.row(), end, 2);
      expect(page.box.scrollTop, end).toBe(page.end());
    }
    // A focus change inside the page during a press is not the window losing focus.
    page.pointer(page.row(), 'pointerdown', 3);
    act(() => { page.row().dispatchEvent(new FocusEvent('blur')); });
    await page.grow();
    expect(page.box.scrollTop).toBe(page.end() - 20);
    page.pointer(window, 'pointerup', 3);
    expect(page.box.scrollTop).toBe(page.end());
  } finally { page.done(); }
});

it('waits for the last of two touches, and never writes over the person\'s own scroll during a press', async () => {
  const page = await followingConversation();
  try {
    await page.grow();
    page.pointer(page.row(), 'pointerdown', 1);
    page.pointer(page.row(), 'pointerdown', 2);
    await page.grow();
    page.pointer(window, 'pointerup', 1);
    expect(page.box.scrollTop).toBe(page.end() - 20);
    // A release outside the window still reaches the window (implicit capture): the last touch ends the hold.
    page.pointer(window, 'pointerup', 2);
    expect(page.box.scrollTop).toBe(page.end());
    // The person's own scroll during a press (a finger pan, the autoscroll of a selection dragged past the edge) stands:
    // nothing writes over it while the press is held.
    page.pointer(page.row(), 'pointerdown', 3);
    page.scroll(100);
    await page.grow();
    await page.grow();
    expect(page.box.scrollTop).toBe(100);
    page.pointer(window, 'pointercancel', 3);
  } finally { page.done(); }
});

it('applies a reveal asked during a press at the release, instead of following the end', async () => {
  const page = await followingConversation();
  try {
    await page.grow();
    page.pointer(page.row(), 'pointerdown');
    const held = page.box.scrollTop;
    // The inspector asks to reveal a queued row above the viewport while the press is held: nothing moves yet.
    const target = page.row();
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -200, 600, 20));
    act(() => page.reveal.current!(target));
    await page.grow();
    expect(page.box.scrollTop).toBe(held);
    // At the release the reveal is applied: the Conversation moves up toward the row and stops following, instead of
    // going to the end.
    page.pointer(window, 'pointerup');
    expect(page.box.scrollTop).toBeLessThan(held);
    expect(page.box.parentElement!.querySelector('.jump-newest button')).not.toBeNull();
  } finally { page.done(); }
});
