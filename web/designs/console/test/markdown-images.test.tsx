// @vitest-environment happy-dom
import { screenData } from "./fixtures/screen-data";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import type { ComponentProps } from "preact";
import type { OwnerState, ThreadDetails } from "../../../data/src";
import { translator } from "../../../ui-core/src";
import type { FileLinkResult } from "../../../data/src/file-links";
import { Markdown, MessageExternalImages } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";
import { ConversationFileFeedback, ConversationFileLinks, type FileLinkPort } from "../screens/ConversationFileLink";

function completion<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const source = "![**Local**](./plot%20one.png) ![Web](https://example.com/image.png) ![**App**](shellboy-app:board)";
const body = <Markdown text={source} renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" />;

const thread = { thread_id: "lead", title: "Lead", cwd: "/current", connection: "c", model: "m", shells_count: 0 } satisfies ThreadDetails;
function imageInputs(locality: "available" | "remote_owner") {
  const owner = { state: "connected", info: { instance_id: "i1", operation_epoch: "i1.epoch", protocol_version: 97, capabilities: [] } } satisfies OwnerState;
  const selected = signal<OwnerState>(owner), generation = signal(1);
  const model = {
    t: signal(translator("en")), selectedId: signal(thread.thread_id), details: signal<ThreadDetails | undefined>(thread),
    connection: signal("connected" as const),
    data: screenData({ sidebarOwner: signal("i1"), connectionGeneration: generation, owner: selected, pathBrowse: signal(locality) }),
  } satisfies ComponentProps<typeof ConversationFileLinks>["model"];
  return { model, owner, selected, generation };
}

it.each([
  { kind: "saved", node: { cwd: "/recorded" }, live: false, expectedCwd: "/recorded" },
  { kind: "live", node: undefined, live: true, expectedCwd: thread.cwd },
])("uses one qualified image and fallback target for $kind Markdown", async ({ node, live, expectedCwd }) => {
  const { model, owner, selected, generation } = imageInputs("available");
  const host = document.body.appendChild(document.createElement("div"));
  const settlement = completion<FileLinkResult>();
  const perform = vi.fn<FileLinkPort["perform"]>(() => settlement.promise);
  try {
    await act(async () => render(<ConversationFileFeedback model={model} port={{ perform, save() {} }}>
      <ConversationFileLinks model={model} scope={{ threadId: thread.thread_id, longReader: signal(undefined) }} node={node}>
        <Markdown text={source} renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" live={live} />
      </ConversationFileLinks>
    </ConversationFileFeedback>, host));
    const path = `${expectedCwd}/./plot one.png`;
    const image = host.querySelector<HTMLImageElement>('img[alt="Local"]')!;
    expect(image).toBeInstanceOf(HTMLImageElement);
    const url = new URL(image.src);
    expect(url.origin).toBe(location.origin);
    const imageTarget = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
    expect(imageTarget).toBe(path);
    act(() => { image.dispatchEvent(new Event("error")); });
    expect(host.querySelector('img[alt="Local"]')).toBeNull();
    expect(host.textContent).toContain(model.t.peek()("convo.imageUnavailable"));
    expect(perform).not.toHaveBeenCalled();
    const fallback = host.querySelector<HTMLButtonElement>(`button[title="${path}"]`)!;
    expect(fallback.textContent).toBe(path);
    act(() => fallback.click());
    expect(perform).toHaveBeenCalledWith(owner.info.instance_id, imageTarget, "open", expect.any(AbortSignal));
    expect(fallback.getAttribute("aria-busy")).toBe("true");
    const published = completion<void>();
    const observer = new MutationObserver(() => {
      if (fallback.getAttribute("aria-busy") === "false") published.resolve();
    });
    observer.observe(fallback, { attributes: true, attributeFilter: ["aria-busy"] });
    try {
      settlement.resolve({ kind: "refused", reason: "missing_file" });
      await published.promise;
      expect(host.querySelector('[role="alert"]')?.textContent?.trim()).toBe(model.t.peek()("fileLink.missing_file"));
    } finally { observer.disconnect(); }

    perform.mockClear();
    act(() => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.rolled-while-failed" } }; });
    expect(host.querySelector('img[alt="Local"]')).toBeNull();
    expect(host.textContent).toContain(model.t.peek()("convo.imageUnavailable"));
    await act(async () => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.next" } }; generation.value++; });
    expect(host.contains(fallback)).toBe(false);
    const next = host.querySelector<HTMLImageElement>('img[alt="Local"]')!;
    expect(next.src).not.toBe(image.src);
    expect(next.closest("a")?.href).toContain("i1.next");
    expect(next.getAttribute("loading")).toBe("lazy");
    expect(next.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))).toBe(true);
    act(() => { next.dispatchEvent(new Event("load")); });
    const displayed = next.getAttribute("src");
    act(() => { selected.value = { ...owner, info: { ...owner.info, operation_epoch: "i1.rolled" } }; });
    expect(host.querySelector('img[alt="Local"]')?.getAttribute("src")).toBe(displayed);
    expect(host.querySelector('img[alt="Local"]')?.closest("a")?.getAttribute("href")).toContain("i1.rolled");
    act(() => { selected.value = { state: "unreachable" }; });
    expect(host.querySelector('img[alt="Local"]')?.getAttribute("src")).toBe(displayed);
    expect(host.querySelector('img[alt="Local"]')?.closest("a")?.hasAttribute("href")).toBe(false);
    expect(host.textContent).not.toContain(model.t.peek()("convo.imageUnavailable"));
    act(() => fallback.click());
    expect(perform).not.toHaveBeenCalled();
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});

it("keeps remote local images inert and HTTPS images native or link-only by preference", () => {
  const { model } = imageInputs("remote_owner");
  const host = document.body.appendChild(document.createElement("div"));
  const draw = (external: boolean) => act(() => render(<MessageExternalImages.Provider value={external}>
    <ConversationFileLinks model={model} scope={{ threadId: thread.thread_id, longReader: signal(undefined) }} node={{ cwd: "/recorded" }}>{body}</ConversationFileLinks>
  </MessageExternalImages.Provider>, host));
  try {
    draw(true);
    expect(host.querySelector('img[alt="Local"]')).toBeNull();
    expect(host.querySelector('img[alt="App"]')).toBeNull();
    expect(host.textContent).toContain(model.t.peek()("convo.imageLocalOnly"));
    expect(host.querySelector('img[alt="Web"]')?.getAttribute("referrerpolicy")).toBe("no-referrer");
    draw(false);
    expect(host.querySelector('img[alt="Web"]')).toBeNull();
    expect(host.querySelector('a[href="https://example.com/image.png"]')?.textContent).toBe("Web");
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});
