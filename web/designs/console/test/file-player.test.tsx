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
  const show = (players: { name: string; place?: string; read: ReturnType<typeof read> | undefined }[]) => act(() => render(<PlaybackOwner.Provider value={playback}>
    {players.map(player => <FilePlayer key={player.name} kind="audio" label={player.name} read={player.read} place={player.place ?? player.name} places={places} onReady={() => {}} onFail={onFail} />)}
  </PlaybackOwner.Provider>, host));
  const element = (name: string) => host.querySelector<HTMLMediaElement>(`audio[aria-label="${name}"]`);
  return { places, onFail, show, element, end: () => { render(null, host); host.remove(); } };
}

it("plays one at a time: a start pauses the one before, which stands at its place when it comes back", async () => {
  const f = setup();
  try {
    const both = [{ name: "A", read: read("e") }, { name: "B", read: read("e") }];
    f.show(both);
    const a = browser(f.element("A")!), b = browser(f.element("B")!);
    await a.press();
    a.runTo(3);
    await b.press();
    expect(f.element("A")!.paused).toBe(true);
    f.show([both[1]!]);
    f.show(both);
    browser(f.element("A")!).ready();
    expect(f.element("A")!.currentTime).toBe(3);
    expect(f.element("A")!.paused).toBe(true);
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
    expect([f.element("A")!.paused, f.element("A")!.currentTime]).toEqual([false, 5]);
    act(() => first.pause());
    await player.press();
    const next = f.element("A")!;
    expect(next.getAttribute("src")).toBe(read("new").url);
    browser(next).ready();
    expect([next.currentTime, next.paused]).toEqual([5, false]);
  } finally { f.end(); }
});

it("plays the one pressed last: an earlier press whose new address comes later stays silent", async () => {
  const f = setup();
  try {
    f.show([{ name: "A", read: read("old") }]);
    const a = browser(f.element("A")!);
    f.show([{ name: "A", read: read("new", 2) }, { name: "B", read: read("new", 2) }]);
    await a.press();
    const later = browser(f.element("A")!), b = browser(f.element("B")!);
    await b.press();
    later.ready();
    expect([f.element("A")!.paused, f.element("B")!.paused]).toEqual([true, false]);
  } finally { f.end(); }
});

it("keeps no place for a player that stands at its start", () => {
  const f = setup();
  try {
    f.show([{ name: "A", read: read("e") }]);
    browser(f.element("A")!).ready();
    f.show([]);
    expect(f.places.size).toBe(0);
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

it.each([false, true])("keeps the latest paused place when duplicate occurrences leave (both played: %s)", async bothPlayed => {
  const f = setup();
  const first = { name: "Older", place: "same-file", read: read("e") };
  const second = { ...first, name: "Newer" };
  try {
    f.show([first, second]);
    const player = browser(f.element("Older")!);
    player.ready();
    const newer = browser(f.element("Newer")!);
    newer.ready();
    await player.press();
    player.runTo(12);
    act(() => f.element("Older")!.pause());
    if (bothPlayed) {
      await newer.press();
      newer.runTo(24);
      act(() => f.element("Newer")!.pause());
    }
    f.show([second]);
    expect(f.places.get("same-file")).toBe(bothPlayed ? 24 : 12);
    f.show([]);
    f.show([first]);
    browser(f.element("Older")!).ready();
    expect(f.element("Older")!.currentTime).toBe(bothPlayed ? 24 : 12);
  } finally { f.end(); }
});
