// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { FilePlayer } from "../screens/FilePlayer";
import { Playback, PlaybackOwner } from "../system/playback";

/** What a browser does with an element, as far as the player sees it. */
function browser(element: HTMLMediaElement, at = 0) {
  let paused = true, place = at;
  const fire = (type: string) => element.dispatchEvent(new Event(type));
  Object.defineProperties(element, {
    readyState: { value: 4 }, ended: { value: false }, paused: { get: () => paused },
    currentTime: { get: () => place, set: (value: number) => { place = value; } },
  });
  element.play = vi.fn(async () => { paused = false; fire("play"); });
  element.pause = vi.fn(() => { paused = true; fire("pause"); });
  return { press: () => act(async () => { await element.play(); }), ready: () => act(() => { fire("loadedmetadata"); }),
    fail: () => act(() => { fire("error"); }), runTo: (seconds: number) => { place = seconds; } };
}

const read = (epoch: string, generation = 1) => ({ url: `/message-file/i1/${epoch}/voice.mp3`, generation });
function setup() {
  const host = document.body.appendChild(document.createElement("div"));
  const playback = new Playback(), places = new Map<string, number>(), onFail = vi.fn();
  const show = (players: { name: string; read: ReturnType<typeof read> | undefined }[]) => act(() => render(<PlaybackOwner.Provider value={playback}>
    {players.map(player => <FilePlayer key={player.name} kind="audio" label={player.name} read={player.read} place={player.name} places={places} onReady={() => {}} onFail={onFail} />)}
  </PlaybackOwner.Provider>, host));
  const element = (name: string) => host.querySelector<HTMLMediaElement>(`audio[aria-label="${name}"]`);
  return { playback, places, onFail, show, element, end: () => { render(null, host); host.remove(); } };
}

it("plays one at a time: a start pauses the one before, which stands at its place when it comes back", async () => {
  const f = setup();
  try {
    const both = [{ name: "A", read: read("e") }, { name: "B", read: read("e") }];
    f.show(both);
    const a = browser(f.element("A")!), b = browser(f.element("B")!);
    await a.press();
    expect(f.playback.playing.value).toBe(f.element("A"));
    a.runTo(3);
    await b.press();
    expect(f.element("A")!.paused).toBe(true);
    expect(f.playback.playing.value).toBe(f.element("B"));
    f.show([both[1]!]);
    expect(f.playback.playing.value, "the one that left was not the one that plays").toBe(f.element("B"));
    f.show(both);
    browser(f.element("A")!).ready();
    expect(f.element("A")!.currentTime).toBe(3);
    expect(f.element("A")!.paused).toBe(true);
    f.show([both[0]!]);
    expect(f.playback.playing.value, "nothing plays once its frame is gone").toBeUndefined();
  } finally { f.end(); }
});

it("keeps what stands or plays over a lost connection and a restarted Core, and takes the new address with the next press", async () => {
  const f = setup();
  try {
    f.show([{ name: "A", read: read("old") }]);
    const first = f.element("A")!, player = browser(first);
    await player.press();
    player.runTo(5);
    f.show([{ name: "A", read: undefined }]);
    f.show([{ name: "A", read: read("new", 2) }]);
    expect(f.element("A")).toBe(first);
    expect(first.paused).toBe(false);
    act(() => first.pause());
    expect(f.element("A")).toBe(first);
    await player.press();
    const next = f.element("A")!;
    expect(next.getAttribute("src")).toBe(read("new").url);
    browser(next).ready();
    expect([next.currentTime, next.paused]).toEqual([5, false]);
  } finally { f.end(); }
});

it("asks about a failure once and tries again with the next connection, at its place and paused", async () => {
  const f = setup();
  try {
    f.show([{ name: "A", read: read("e") }]);
    const player = browser(f.element("A")!);
    await player.press();
    player.runTo(4);
    player.fail();
    expect(f.onFail).toHaveBeenCalledOnce();
    expect(f.playback.playing.value).toBeUndefined();
    f.show([{ name: "A", read: read("e") }]);
    expect(f.element("A")).toBeNull();
    f.show([{ name: "A", read: read("e", 2) }]);
    browser(f.element("A")!).ready();
    expect([f.element("A")!.currentTime, f.element("A")!.paused]).toEqual([4, true]);
    expect(f.onFail).toHaveBeenCalledOnce();
  } finally { f.end(); }
});

it("reads the new connection's address when the old one fails, and asks nothing", async () => {
  const f = setup();
  try {
    f.show([{ name: "A", read: read("old") }]);
    const player = browser(f.element("A")!);
    await player.press();
    player.runTo(6);
    f.show([{ name: "A", read: read("new", 2) }]);
    player.fail();
    const next = f.element("A")!;
    expect(next.getAttribute("src")).toBe(read("new").url);
    browser(next).ready();
    expect(next.currentTime).toBe(6);
    expect(f.onFail).not.toHaveBeenCalled();
  } finally { f.end(); }
});
