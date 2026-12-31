// @vitest-environment happy-dom
// Studio issue 752: while a person holds a pointer down inside a Conversation, Studio does not move it. Following
// resumes at the release (or cancel, lost capture, window blur) and catches up once. The hold belongs to the reader
// shown in the scrollport: another reader shown there starts free.
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from '../../../test/mounted-render';
import { animationClock } from '../../../test-support/animation-clock';
import { SavedWindowContent } from '../screens/Conversation';
import { WindowedScroll } from '../screens/WindowedScroll';
import { publicConversationFixture } from './conversation-fixture';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const ROW = 20, VIEW = 120;
const conversation = () => publicConversationFixture({ nodes: Array.from({ length: 10 }, (_, i) => ({
  node_id: `row-${i}`, kind: 'user' as const, excerpt: `Saved row ${i}`,
})) });
type Fixture = Awaited<ReturnType<typeof conversation>>;

async function followingConversation() {
  const first = await conversation();
  const clock = animationClock();
  const callbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { callbacks.push(callback); }
    observe() {} unobserve() {} disconnect() {}
  });
  let height = 320;
  const host = document.body.appendChild(document.createElement('div'));
  const box = () => host.querySelector<HTMLElement>('.scroll')!;
  const rows = () => [...box().querySelectorAll<HTMLElement>('[data-viewport-key]')];
  // The browser's layout: rows of ROW px from the top of the content, a VIEW px scrollport at the top of the page.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(VIEW);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => height);
  const contentTop = new Map<Element, number>();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const scroll = box();
    if (this === scroll) return new DOMRect(0, 0, 600, VIEW);
    const top = contentTop.get(this) ?? (rows().includes(this) ? rows().indexOf(this) * ROW : undefined);
    return top === undefined ? new DOMRect() : new DOMRect(0, top - scroll.scrollTop, 600, ROW);
  });
  const reveal: { current: ((node: HTMLElement) => void) | undefined } = { current: undefined };
  const show = (f: Fixture) => act(async () => render(<WindowedScroll model={f.model} win={f.model.binding.peek()?.longReader.peek()!} reveal={reveal}
    renderAcceptedView={snapshot => <SavedWindowContent model={f.model} binding={f.model.binding.value} snapshot={snapshot}/>}/>, host, clock.scheduler));
  await show(first);
  const shown: Fixture[] = [first];
  /** The reply grows by one line and the browser reports the new layout. */
  const grow = async () => {
    height += ROW;
    await act(async () => { for (const callback of callbacks) callback([], {} as ResizeObserver); clock.deliver(); });
  };
  const pointer = (target: EventTarget, type: string, pointerId = 1) =>
    act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId })); });
  return {
    box, grow, pointer, row: (index = 0) => rows()[index]!, end: () => height - VIEW,
    /** The person's own scroll (a finger pan, the browser's autoscroll while a selection is dragged past the edge). */
    scroll: (top: number) => act(() => { box().scrollTop = top; box().dispatchEvent(new Event('scroll')); }),
    /** The inspector opens a message: it reveals the row, placed `top` px from the start of the content. */
    open: (row: HTMLElement, top: number) => { contentTop.set(row, top); act(() => reveal.current!(row)); },
    inView: (row: HTMLElement) => { const rect = row.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= VIEW; },
    following: () => box().parentElement!.querySelector('.jump-newest button') === null,
    async showAnother() { const next = await conversation(); shown.push(next); await show(next); },
    done() { render(null, host); host.remove(); for (const f of shown) { f.model.dispose(); f.data.stop(); } },
  };
}

const at = async <T,>(page: Awaited<ReturnType<typeof followingConversation>>, body: () => Promise<T>) => {
  try { return await body(); } finally { page.done(); }
};

it('keeps a following Conversation still while a press is held, and catches up once at the release', async () => {
  const page = await followingConversation();
  await at(page, async () => {
    await page.grow();
    expect(page.box().scrollTop).toBe(page.end());
    const top = page.box().scrollTop;
    page.pointer(page.row(), 'pointerdown');
    await page.grow();
    await page.grow();
    expect(page.box().scrollTop).toBe(top);
    page.pointer(window, 'pointerup');
    expect(page.box().scrollTop).toBe(page.end());
  });
});

it('follows on while a pointer is held elsewhere, and every end of a press resumes following', async () => {
  const page = await followingConversation();
  await at(page, async () => {
    page.pointer(document.body, 'pointerdown');
    await page.grow();
    expect(page.box().scrollTop).toBe(page.end());
    page.pointer(window, 'pointerup');
    for (const end of ['pointercancel', 'lostpointercapture', 'blur']) {
      page.pointer(page.row(), 'pointerdown', 2);
      await page.grow();
      expect(page.box().scrollTop).toBe(page.end() - ROW);
      if (end === 'blur') act(() => { window.dispatchEvent(new FocusEvent('blur')); });
      else page.pointer(page.row(), end, 2);
      expect(page.box().scrollTop, end).toBe(page.end());
    }
    // A focus change inside the page during a press is not the window losing focus.
    page.pointer(page.row(), 'pointerdown', 3);
    act(() => { page.row().dispatchEvent(new FocusEvent('blur')); });
    await page.grow();
    expect(page.box().scrollTop).toBe(page.end() - ROW);
    page.pointer(window, 'pointerup', 3);
    expect(page.box().scrollTop).toBe(page.end());
  });
});

it('waits for the last of two touches, and leaves the person\'s own scroll during a press where the person put it', async () => {
  const page = await followingConversation();
  await at(page, async () => {
    await page.grow();
    page.pointer(page.row(), 'pointerdown', 1);
    page.pointer(page.row(), 'pointerdown', 2);
    await page.grow();
    page.pointer(window, 'pointerup', 1);
    expect(page.box().scrollTop).toBe(page.end() - ROW);
    // A release outside the window still reaches the window (implicit capture): the last touch ends the hold.
    page.pointer(window, 'pointerup', 2);
    expect(page.box().scrollTop).toBe(page.end());
    // The person scrolls up during a press (a finger pan, the autoscroll of a selection dragged past the edge): the
    // position stands while the press is held and after it ends, detached as for any upward scroll.
    page.pointer(page.row(), 'pointerdown', 3);
    page.scroll(100);
    await page.grow();
    await page.grow();
    expect(page.box().scrollTop).toBe(100);
    page.pointer(window, 'pointercancel', 3);
    expect(page.box().scrollTop).toBe(100);
    expect(page.following()).toBe(false);
  });
});

it('a message opened from the panel during a press is in view after the release', async () => {
  const page = await followingConversation();
  await at(page, async () => {
    await page.grow();
    page.pointer(page.row(), 'pointerdown');
    const held = page.box().scrollTop;
    const message = page.row();
    page.open(message, 20);
    expect(page.inView(message)).toBe(false);
    await page.grow();
    expect(page.box().scrollTop).toBe(held);
    page.pointer(window, 'pointerup');
    expect(page.inView(message)).toBe(true);
  });
});

it('the newer of two reveals asked during a press wins; a vanished one leaves the ordinary pass', async () => {
  const page = await followingConversation();
  await at(page, async () => {
    await page.grow();
    page.pointer(page.row(), 'pointerdown');
    const older = page.row(0), newer = page.row(1);
    page.open(older, 0);
    page.open(newer, 100);
    page.pointer(window, 'pointerup');
    expect(page.inView(newer)).toBe(true);
    expect(page.inView(older)).toBe(false);
    // A message whose row leaves History before the release: the release runs the ordinary pass.
    page.scroll(page.end());
    expect(page.following()).toBe(true);
    page.pointer(page.row(), 'pointerdown');
    const gone = page.box().appendChild(document.createElement('div'));
    page.open(gone, 0);
    gone.remove();
    await page.grow();
    page.pointer(window, 'pointerup');
    expect(page.box().scrollTop).toBe(page.end());
    expect(page.following()).toBe(true);
  });
});

it('a press in one Thread does not hold the next Thread shown in the scrollport', async () => {
  const page = await followingConversation();
  await at(page, async () => {
    await page.grow();
    // Thread A: a press is held and a reveal waits for it.
    page.pointer(page.row(), 'pointerdown');
    page.open(page.row(), 0);
    // Thread B is shown in the same scrollport; its reply grows: B follows its end before any release.
    await page.showAnother();
    await page.grow();
    expect(page.box().scrollTop).toBe(page.end());
    expect(page.following()).toBe(true);
    // A's release later neither applies A's reveal nor changes B.
    page.pointer(window, 'pointerup');
    expect(page.box().scrollTop).toBe(page.end());
    expect(page.following()).toBe(true);
    expect(page.inView(page.row(0))).toBe(false);
  });
});
