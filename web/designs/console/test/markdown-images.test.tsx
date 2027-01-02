// @vitest-environment happy-dom
import { screenData } from "./fixtures/screen-data";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import type { ComponentProps } from "preact";
import type { PageFileEffects } from "../../../data/src/thread-export";
import { ShownFiles, type OwnerState, type RevealPlatform, type ThreadDetails } from "../../../data/src";
import { domPublication } from "../../../test-support/dom-publication";
import { translator } from "../../../ui-core/src";
import { Markdown, MessageExternalImages } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";
import { ConversationFileFeedback, ConversationFileLinks, type FileLinkPort } from "../screens/ConversationFileLink";

import { ConversationItems } from "../screens/ConversationItems";
import { WindowedScroll } from "../screens/WindowedScroll";
import { rig } from "../../../ui-core/test/window-owner";

const source = "![**Local**](./plot%20one.png) ![Web](https://example.com/image.png) ![**App**](shellboy-app:board)";
const body = <Markdown text={source} renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" />;

const thread = { thread_id: "lead", title: "Lead", cwd: "/current", connection: "c", model: "m", shells_count: 0 } satisfies ThreadDetails;
const scope = { threadId: thread.thread_id, longReader: signal(undefined), capture: (current: () => boolean) => current,
  handle: { detail: signal({ value: thread }) } };
function imageInputs(locality: "available" | "remote_owner", platform?: RevealPlatform) {
  const request = vi.fn<PageFileEffects["request"]>(async () => new Response(null, { status: 404 }));
  const download = vi.fn<PageFileEffects["download"]>();
  const owner = { state: "connected", info: { instance_id: "i1", operation_epoch: "i1.epoch", protocol_version: 97, capabilities: [] } } satisfies OwnerState;
  const selected = signal<OwnerState>(owner), generation = signal(1);
  const model = {
    t: signal(translator("en")),
    connection: signal<"connected" | "ownerDown">("connected"),
    data: screenData({ sidebarOwner: signal("i1"), connectionGeneration: generation, owner: selected, pathBrowse: signal(locality), revealPlatform: signal(platform), shownFiles: new ShownFiles({ request, download }) }),
  } satisfies ComponentProps<typeof ConversationFileLinks>["model"];
  return { model, owner, selected, generation, request, download };
}

it.each([
  { kind: "saved", node: { cwd: "/recorded" }, live: false, expectedCwd: "/recorded" },
  { kind: "live", node: undefined, live: true, expectedCwd: thread.cwd },
])("draws one qualified image in its frame for $kind Markdown and asks for it only after it failed", async ({ node, live, expectedCwd }) => {
  const { model, owner, selected, generation, request } = imageInputs("available");
  const host = document.body.appendChild(document.createElement("div"));
  const perform = vi.fn<FileLinkPort["perform"]>();
  const local = () => host.querySelector<HTMLImageElement>('img[alt="Local"]');
  const said = () => host.querySelector('.media-frame [role="alert"]')?.textContent;
  try {
    await act(async () => render(<ConversationFileFeedback model={model} scope={scope} port={{ perform, save() {} }}>
      <ConversationFileLinks model={model} scope={scope} node={node}>
        <Markdown text={source} renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" live={live} />
      </ConversationFileLinks>
    </ConversationFileFeedback>, host));
    const path = `${expectedCwd}/./plot one.png`;
    const image = local()!;
    const url = new URL(image.src);
    expect(url.origin).toBe(location.origin);
    expect(decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf("/") + 1))).toBe(path);
    expect(request).not.toHaveBeenCalled();
    const gone = domPublication(host, () => said() === model.t.peek()("fileLink.missing_file"));
    try { act(() => { image.dispatchEvent(new Event("error")); }); await gone.promise; } finally { gone.dispose(); }
    expect(request).toHaveBeenCalledWith(`${url.pathname}?save`, expect.objectContaining({ method: "HEAD" }));
    expect(local()).toBeNull();

    act(() => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.rolled-while-failed" } }; });
    expect(local()).toBeNull();
    expect(said()).toBe(model.t.peek()("fileLink.missing_file"));
    await act(async () => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.next" } }; generation.value++; });
    const next = local()!;
    expect(next.src).not.toBe(image.src);
    expect(next.closest("a")?.href).toContain("i1.next");
    expect(next.getAttribute("loading")).toBe("lazy");
    expect(next.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))).toBe(true);
    act(() => { next.dispatchEvent(new Event("load")); });
    expect(said()).toBeUndefined();
    const displayed = next.getAttribute("src");
    act(() => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.rolled" } }; });
    expect(local()?.getAttribute("src")).toBe(displayed);
    expect(local()?.closest("a")?.getAttribute("href")).toContain("i1.rolled");
    act(() => { selected.value = { state: "unreachable" }; });
    expect(local()?.getAttribute("src")).toBe(displayed);
    expect(local()?.closest("a")?.hasAttribute("href")).toBe(false);
    expect(said()).toBeUndefined();
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});

it("does not say of a picture what its former address answers late", async () => {
  const { model, owner, selected, generation, request, download } = imageInputs("available");
  const host = document.body.appendChild(document.createElement("div"));
  const picture = () => host.querySelector<HTMLImageElement>('img[alt="Plot"]')!;
  try {
    await act(async () => render(<ConversationFileFeedback model={model} scope={scope} port={{ perform: vi.fn(), save() {} }}>
      <ConversationFileLinks model={model} scope={scope} node={{ cwd: "/recorded" }}>
        <Markdown text="![Plot](plot.png)" renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" />
      </ConversationFileLinks></ConversationFileFeedback>, host));
    const former = picture(), question = `${new URL(former.src).pathname}?save`;
    const late = new Promise<(response: Response) => void>(asked => request.mockImplementation((url, init) =>
      url === question && init?.method === "HEAD" ? new Promise(asked) : Promise.resolve(new Response(null))));
    act(() => { former.dispatchEvent(new Event("error")); });
    const answer = await late;
    await act(async () => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.next" } }; generation.value++; });
    const next = picture();
    // A Download asked for after the late answer is handed over: by then the page has taken that answer too.
    const handed = new Promise<void>(resolve => download.mockImplementation(() => resolve()));
    await act(async () => {
      answer(new Response(null, { status: 404 }));
      next.closest(".media-frame")!.querySelector<HTMLButtonElement>('button[aria-label="Download"]')!.click();
      await handed;
    });
    expect(next.closest(".media-frame")!.textContent).not.toContain(model.t.peek()("fileLink.missing_file"));
  } finally { act(() => render(null, host)); host.remove(); }
});

it("hands a Download over at the frame's address of that moment, and says so when there is none", async () => {
  const { model, owner, selected, generation, request, download } = imageInputs("available");
  const host = document.body.appendChild(document.createElement("div"));
  const press = () => act(() => { host.querySelector<HTMLButtonElement>('button[aria-label="Download"]')!.click(); });
  const address = (epoch: string) => `/message-file/i1/${epoch}/${encodeURIComponent("/recorded/plan.pdf")}?save`;
  const held = (epoch: string) => new Promise<(response: Response) => void>(asked => request.mockImplementation((url, init) =>
    url === address(epoch) && init?.method === "HEAD" ? new Promise(asked) : Promise.resolve(new Response(null))));
  try {
    await act(async () => render(<ConversationFileFeedback model={model} scope={scope} port={{ perform: vi.fn(), save() {} }}>
      <ConversationFileLinks model={model} scope={scope} node={{ cwd: "/recorded" }}>
        <Markdown text="![Plan](plan.pdf)" renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" />
      </ConversationFileLinks></ConversationFileFeedback>, host));
    const first = held("i1.epoch");
    press();
    const allow = await first;
    act(() => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.next" } }; generation.value++; });
    const handed = new Promise<void>(resolve => download.mockImplementation(() => resolve()));
    const ready = domPublication(host, () => host.querySelector('button[aria-label="Download"]')?.getAttribute("aria-disabled") !== "true");
    try { await act(async () => { allow(new Response(null)); await handed; }); await ready.promise; } finally { ready.dispose(); }
    expect(download.mock.calls).toEqual([[address("i1.next"), ""]]);
    const second = held("i1.next");
    press();
    const allowLate = await second;
    act(() => { model.connection.value = "ownerDown"; });
    const said = domPublication(host, () => host.querySelector('[role="alert"]')?.textContent === model.t.peek()("fileLink.unavailable"));
    try { act(() => { allowLate(new Response(null)); }); await said.promise; } finally { said.dispose(); }
    expect(download).toHaveBeenCalledOnce();
  } finally { act(() => render(null, host)); host.remove(); }
});

it("saves a file from its frame, says a refusal there, and waits while the connection is lost", async () => {
  const { model, request, download } = imageInputs("available", "finder");
  const perform = vi.fn<FileLinkPort["perform"]>(async () => ({ kind: "refused", reason: "reveal_failed" }));
  const host = document.body.appendChild(document.createElement("div"));
  const press = (label: string) => host.querySelector<HTMLButtonElement>(`.media-actions button[aria-label="${label}"]`)!;
  const when = async (predicate: () => boolean, action: () => void) => {
    const seen = domPublication(host, predicate);
    try { act(action); await seen.promise; } finally { seen.dispose(); }
  };
  const said = (key: "fileLink.missing_file" | "fileLink.reveal_failed") => host.querySelector('[role="alert"]')?.textContent === model.t.peek()(key);
  try {
    await act(async () => render(<ConversationFileFeedback model={model} scope={scope} port={{ perform, save() {} }}>
      <ConversationFileLinks model={model} scope={scope} node={{ cwd: "/recorded" }}>
        <Markdown text="![Plan](plan.pdf)" renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" />
      </ConversationFileLinks></ConversationFileFeedback>, host));
    await when(() => said("fileLink.missing_file"), () => press("Download").click());
    // The newest press speaks, whichever of the two it was.
    await when(() => said("fileLink.reveal_failed"), () => press("Show in Finder").click());
    await when(() => said("fileLink.missing_file"), () => press("Download").click());
    expect(download).not.toHaveBeenCalled();
    request.mockResolvedValue(new Response(null));
    const handed = new Promise<void>(resolve => download.mockImplementation(() => resolve()));
    await act(async () => { press("Download").click(); await handed; });
    expect(download).toHaveBeenCalledWith(`/message-file/i1/i1.epoch/${encodeURIComponent("/recorded/plan.pdf")}?save`, "");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await when(() => said("fileLink.reveal_failed"), () => press("Show in Finder").click());
    expect(perform).toHaveBeenCalledWith("i1", "/recorded/plan.pdf", "reveal", expect.any(AbortSignal));
    act(() => { model.connection.value = "ownerDown"; });
    request.mockClear();
    act(() => { press("Download").click(); });
    expect(press("Download").disabled || press("Download").getAttribute("aria-disabled") === "true").toBe(true);
    expect(request).not.toHaveBeenCalled();
  } finally { act(() => render(null, host)); host.remove(); }
});

it("keeps remote local images inert and HTTPS images native or link-only by preference", () => {
  const { model } = imageInputs("remote_owner");
  const host = document.body.appendChild(document.createElement("div"));
  const draw = (external: boolean) => act(() => render(<MessageExternalImages.Provider value={external}>
    <ConversationFileLinks model={model} scope={scope} node={{ cwd: "/recorded" }}>{body}</ConversationFileLinks>
  </MessageExternalImages.Provider>, host));
  try {
    draw(true);
    expect(host.querySelector('img[alt="Local"]')).toBeNull();
    expect(host.querySelector('img[alt="App"]')).toBeNull();
    expect(host.textContent).toContain(model.t.peek()("fileLink.remote_core"));
    expect(host.querySelector(".media-frame button")).toBeNull();
    expect(host.querySelector('img[alt="Web"]')?.getAttribute("referrerpolicy")).toBe("no-referrer");
    draw(false);
    expect(host.querySelector('img[alt="Web"]')).toBeNull();
    expect(host.querySelector('a[href="https://example.com/image.png"]')?.textContent).toBe("Web");
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});

it("gives a film and a sound their player with the saved answer, and says what one question finds after a failure", async () => {
  const { model, request } = imageInputs("available");
  const host = document.body.appendChild(document.createElement("div"));
  const t = model.t.peek();
  const player = (kind: "video" | "audio") => host.querySelector<HTMLMediaElement>(`.media-frame ${kind}`);
  const show = (live: boolean) => act(async () => render(<ConversationFileLinks model={model} scope={scope}>
    <Markdown text={"![Film](film.mp4)\n\n![Voice](voice.mp3)\n\n![Set](set.zip)"} renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" live={live} />
  </ConversationFileLinks>, host));
  const names = () => [...host.querySelectorAll(".media-frame")].map(frame => [frame.getAttribute("data-media"), frame.querySelector(".media-name")?.textContent]);
  const said = (kind: string) => host.querySelector(`[data-media="${kind}"] [role="alert"]`)?.textContent;
  const failure = async (kind: "video" | "audio", words: string) => {
    const published = domPublication(host, () => said(kind) === words);
    try { act(() => { player(kind)!.dispatchEvent(new Event("error")); }); await published.promise; } finally { published.dispose(); }
  };
  try {
    await show(true);
    const frames = names();
    expect(frames).toEqual([["video", "Film"], ["audio", "Voice"], ["other", "Set"]]);
    expect([player("video"), player("audio")]).toEqual([null, null]);
    await show(false);
    expect(names()).toEqual(frames);
    expect(player("video")?.getAttribute("src")).toContain("film.mp4");
    expect(request).not.toHaveBeenCalled();
    await failure("video", t("fileLink.missing_file"));
    request.mockResolvedValue(new Response(null, { status: 200 }));
    await failure("audio", t("fileLink.unplayable"));
  } finally { render(null, host); host.remove(); }
});

async function scrollablePlan() {
  const fixture = await rig(40);
  await fixture.settle();
  const { model, request, download } = imageInputs("available", "finder");
  const host = document.body.appendChild(document.createElement("div"));
  const items = Array.from({ length: 40 }, (_, i) => ({ key: `n${i}`, source: { kind: "text" as const, nodeId: `n${i}`, itemIdentity: `i${i}`, revision: "1", text: `Row ${i}` } }));
  const planAddress = `/message-file/i1/i1.epoch/${encodeURIComponent("/recorded/plan.pdf")}?save`;
  const perform = vi.fn<FileLinkPort["perform"]>(async () => ({ kind: "refused", reason: "reveal_failed" }));
  const domRect = HTMLElement.prototype.getBoundingClientRect;
  const geometry = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains("conversation-height-token")) return new DOMRect(0, 0, 400, 100);
    if (this.classList.contains("vspace")) return new DOMRect(0, -(this.closest(".scroll")?.scrollTop ?? 0), 400, 4000);
    if (this.hasAttribute("data-viewport-key")) {
      const index = Number(this.getAttribute("data-node")?.slice(1));
      return new DOMRect(0, index * 100 - (this.closest(".scroll")?.scrollTop ?? 0), 400, 100);
    }
    return domRect.call(this);
  });
  const row = () => host.querySelector('[data-node="n39"]');
  const scroll = () => host.querySelector<HTMLElement>(".scroll")!;
  const close = () => { act(() => render(null, host)); host.remove(); geometry.mockRestore(); fixture.w.dispose(); fixture.data.stop(); };
  const scrollTo = async (position: number) => {
    await act(async () => {
      const box = scroll();
      if (position < 3900) box.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true }));
      box.scrollTop = position;
      box.dispatchEvent(new Event("scroll"));
    });
  };
  try {
    await act(async () => render(<ConversationFileFeedback model={model} scope={scope} port={{ perform, save() {} }}>
      <textarea aria-label="Composer" />
      <WindowedScroll model={model} win={fixture.w} renderAcceptedView={() => <ConversationItems items={items}
        sequence={items.map(i => ({ kind: "conversation", itemKey: i.key }))}
        renderItem={i => i.key === "n39" ? <ConversationFileLinks model={model} scope={scope} node={{ cwd: "/recorded" }}>
          <Markdown text="![Plan](plan.pdf)" renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" />
        </ConversationFileLinks> : i.source.kind === "text" ? i.source.text : null} />} />
    </ConversationFileFeedback>, host));
    Object.defineProperties(scroll(), { scrollHeight: { value: 4000 }, clientHeight: { value: 100 } });
    await scrollTo(3900);
    expect(row()).not.toBeNull();
    return { model, request, download, planAddress, row, close, scrollTo,
      press: (label: string) => act(() => {
        const action = [...row()!.querySelectorAll<HTMLButtonElement>("button")].find(el => el.getAttribute("aria-label") === label)!;
        action.focus(); action.click();
      }),
      leave: async () => {
        act(() => host.querySelector("textarea")!.focus());
        await scrollTo(100);
        expect(row()).toBeNull();
      }, host };
  } catch (error) { close(); throw error; }
}

it("hands off a pending Download after its row leaves the mounted window", async () => {
  const f = await scrollablePlan();
  let finish!: (response: Response) => void;
  const asked = new Promise<void>(resolve => f.request.mockImplementation((url, init) => {
    if (url !== f.planAddress || init?.method !== "HEAD") throw new Error(`Unexpected request: ${init?.method} ${url}`);
    return new Promise(done => { finish = done; resolve(); });
  }));
  try {
    f.press("Download");
    await asked;
    await f.leave();
    const handed = new Promise<string>(resolve => f.download.mockImplementation(url => resolve(url)));
    await act(async () => finish(new Response(null)));
    expect(await handed).toBe(f.planAddress);
  } finally { f.close(); }
});

it("keeps the newest file action's refusal when its row leaves and returns", async () => {
  const f = await scrollablePlan();
  const t = f.model.t.peek();
  const said = () => f.row()?.querySelector('[role="alert"]')?.textContent;
  const press = async (label: string, words: string) => {
    const visible = domPublication(f.host, () => said() === words);
    try { f.press(label); await visible.promise; } finally { visible.dispose(); }
  };
  try {
    await press("Download", t("fileLink.missing_file"));
    await press(t("artifact.reveal.finder"), t("fileLink.reveal_failed"));
    await f.leave();
    await f.scrollTo(3900);
    expect(said()).toBe(t("fileLink.reveal_failed"));
  } finally { f.close(); }
});
