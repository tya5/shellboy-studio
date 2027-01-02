// @vitest-environment happy-dom
import { FixtureConversation } from "./mounted-conversation-fixture";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { type ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render as drawFixture } from "../../../test/mounted-render";
import { ShownFiles } from "../../../data/src";
import { translator } from "../../../ui-core/src";
import { ConversationBinding } from "../../../ui-core/src/conversation-binding";
import { RetainedBodies } from "../../../ui-core/src/history-bodies";
import { PageDrafts, draftMessageText } from "../../../ui-core/src/page-drafts";
import { ownerInfo } from "../../../ui-core/src/owner-connection";
import { OverlayHost } from "../system/components/OverlayHost";
import { Markdown } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";
import { ImageViewerHost, areaNoteLine, boxBetween, hasArea, noteBounds, type ViewerImage } from "../system/components/ImageViewer";
import { ConversationImageViewer } from "../screens/ConversationImageViewer";
import { ConversationComposer } from "../screens/ConversationComposer";
import { Conversation, ConversationHost } from "../screens/Conversation";
import { respondAsOwner } from "../../../data/test/harness";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { domPublication } from "../../../test-support/dom-publication";
import { signalArrival } from "../../../test-support/signal-arrival";

const render = (node: ComponentChildren, host: HTMLElement) => drawFixture(node == null ? null : <OverlayHost>{node}</OverlayHost>, host);
const t = translator("en");
const encodedPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
const png = (name: string) => new File([Uint8Array.from(atob(encodedPng), ch => ch.charCodeAt(0))], name, { type: "image/png" });
const slides = (n: number) => Array.from({ length: n }, (_, i) => `![Slide ${i + 1}](https://example.com/slide-${i + 1}.png)`);
const button = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(el => el.getAttribute("aria-label") === label || el.textContent?.trim() === label);

it("groups consecutive image-only lines into one thumbnail grid and leaves lone or mixed images inline", () => {
  const html = (text: string) => { const host = document.createElement("div"); host.innerHTML = createRenderer()(text); return host; };
  const twelve = html(`Here is the first draft.\n\n${slides(12).join("\n")}\n\n[Full deck](https://example.com/deck.pptx)`);
  const grids = twelve.querySelectorAll(".message-image-grid");
  expect(grids).toHaveLength(1);
  expect(grids[0]!.querySelectorAll("a.message-image-thumb > img")).toHaveLength(12);
  expect(grids[0]!.querySelector(".message-image-caption")?.textContent).toBe("Slide 1");
  expect(twelve.querySelector("p")?.textContent).toBe("Here is the first draft.");

  // Image-only paragraphs separated by blank lines are still consecutive lines of images.
  expect(html(slides(3).join("\n\n")).querySelectorAll(".message-image-grid a.message-image-thumb")).toHaveLength(3);
  // A text paragraph ends the run; each side keeps at least two images to form a grid.
  const split = html(`${slides(2).join("\n")}\n\nBetween\n\n${slides(2).join("\n")}`);
  expect(split.querySelectorAll(".message-image-grid")).toHaveLength(2);
  expect(html(slides(1)[0]!).querySelector(".message-image-grid")).toBeNull();
  expect(html(`${slides(1)[0]} and text\n${slides(1)[0]}`).querySelector(".message-image-grid")).toBeNull();

  const local = html("![One](./deck/slide-01.png)\n![Two](./deck/slide-02.png)");
  expect(local.querySelectorAll(".message-image-grid [data-studio-local-image][data-grid]")).toHaveLength(2);
});

it("reports note bounds as whole percentages of the full image", () => {
  const box = boxBetween({ x: 0.854, y: 0.632 }, { x: 0.421, y: 0.398 });
  expect(noteBounds(box)).toEqual({ x0: 42, x1: 85, y0: 40, y1: 63 });
  expect(areaNoteLine("review/deck-v2/slide-02.png", noteBounds(box), "Move the pilot milestone.")).toBe("review/deck-v2/slide-02.png, area x 42-85% y 40-63%: Move the pilot milestone.");
  expect(hasArea(boxBetween({ x: 0.5, y: 0.5 }, { x: 0.502, y: 0.7 }))).toBe(false);
  expect(noteBounds({ x: 0, y: 0, w: 1, h: 1 })).toEqual({ x0: 0, x1: 100, y0: 0, y1: 100 });
});

function viewerModel(editable = true) {
  const pageDrafts = new PageDrafts();
  const target = { thread: "lead" };
  return { model: { t: signal(t), connection: signal<"connected" | "ownerDown">("connected"), pageDrafts, data: { canAttach: signal(true), shownFiles: new ShownFiles() } }, target, binding: editable ? { threadId: target.thread, capture: (current: () => boolean) => current } : undefined };
}

it("opens the viewer at the clicked thumbnail, moves through the message's images, and returns focus on Escape", async () => {
  const { model, binding } = viewerModel();
  const host = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => render(<ConversationImageViewer model={model} binding={binding}>
      <Markdown text={`Updated slides.\n\n${slides(3).join("\n")}`} renderer={createRenderer} copyLabel="Copy" copiedLabel="Copied" />
    </ConversationImageViewer>, host));
    const thumbs = [...host.querySelectorAll<HTMLAnchorElement>("a.message-image-thumb")];
    expect(thumbs).toHaveLength(3);
    thumbs[1]!.focus();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    await act(async () => { thumbs[1]!.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    const dialog = document.querySelector<HTMLDialogElement>("dialog.work-sheet")!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector("h2")?.textContent).toBe("Image 2 of 3");
    expect(dialog.querySelector<HTMLImageElement>(".image-viewer-stage img")?.getAttribute("src")).toBe("https://example.com/slide-2.png");
    expect(document.activeElement).toBe(button(dialog, t("common.close")));

    await act(async () => { dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(dialog.querySelector("h2")?.textContent).toBe("Image 3 of 3");
    expect(button(dialog, t("viewer.next"))!.disabled).toBe(true);
    const previous = button(dialog, t("viewer.previous"))!;
    previous.focus();
    await act(async () => { previous.click(); });
    await act(async () => { previous.click(); });
    expect(dialog.querySelector("h2")?.textContent).toBe("Image 1 of 3");
    expect(button(dialog, t("viewer.previous"))!.disabled).toBe(true);
    // The pressed end control is disabled; focus moved to the surviving control.
    expect(document.activeElement).toBe(button(dialog, t("viewer.next")));

    const zoomIn = button(dialog, t("viewer.zoomIn"))!;
    await act(async () => { zoomIn.click(); });
    // The fit control's name includes the percentage it shows.
    expect(button(dialog, t("viewer.fit", { zoom: 125 }))!.textContent).toBe("125%");
    // Web images take no area notes.
    expect(button(dialog, t("viewer.markArea"))!.getAttribute("aria-disabled")).toBe("true");

    await act(async () => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(dialog.open).toBe(false);
    expect(document.querySelector("dialog.work-sheet")).toBeNull();
    expect(document.activeElement).toBe(thumbs[1]);

    // Modified clicks keep the native link behaviour.
    const modified = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
    thumbs[0]!.addEventListener("click", event => event.preventDefault(), { once: true });
    await act(async () => { thumbs[0]!.dispatchEvent(modified); });
    expect(document.querySelector("dialog.work-sheet")).toBeNull();
  } finally { act(() => render(null, host)); host.remove(); }
});

const sheet = () => document.querySelector<HTMLDialogElement>("dialog.work-sheet");
const closed = () => vi.waitFor(async () => {
  await act(async () => { await Promise.resolve(); });
  expect(sheet()).toBeNull();
});

function Opener({ images }: { images: readonly ViewerImage[] }) {
  const open = useContext(ImageViewerHost)!;
  return <button type="button" id="open-viewer" onClick={event => open(images, 0, event.currentTarget)}>Open</button>;
}

it("adds area notes with percentage bounds in note order, using Pointer Events and the whole-image action", async () => {
  const { model, target, binding } = viewerModel();
  const host = document.body.appendChild(document.createElement("div"));
  const images = [{ src: "/message-file/i1/e/%2Freview%2Fdeck-v2%2Fslide-02.png", alt: "Slide 2", path: "review/deck-v2/slide-02.png" },
    { src: "/message-file/i1/e/%2Freview%2Fdeck-v2%2Fslide-03.png", alt: "Slide 3", path: "review/deck-v2/slide-03.png" }];
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined);
  const blob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) { callback(new Blob(["png"], { type: "image/png" })); });
  try {
    await act(async () => render(<ConversationImageViewer model={model} binding={binding}><Opener images={images} /></ConversationImageViewer>, host));
    const openButton = host.querySelector<HTMLButtonElement>("#open-viewer")!;
    openButton.focus();
    await act(async () => { openButton.click(); });
    let dialog = sheet()!;
    const stage = dialog.querySelector<HTMLElement>(".image-viewer-stage")!;
    expect(stage.style.touchAction).toBe("");
    await act(async () => { button(dialog, t("viewer.markArea"))!.click(); });
    expect(button(dialog, t("viewer.markArea"))!.getAttribute("aria-pressed")).toBe("true");
    expect(stage.style.touchAction).toBe("none");

    const img = dialog.querySelector<HTMLImageElement>(".image-viewer-stage img")!;
    vi.spyOn(img, "getBoundingClientRect").mockReturnValue({ x: 100, y: 50, left: 100, top: 50, right: 1100, bottom: 612.5, width: 1000, height: 562.5, toJSON: () => ({}) });
    const surface = dialog.querySelector<HTMLElement>(".image-viewer-surface")!;
    const pointer = (type: string, x: number, y: number) => surface.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch", clientX: 100 + 1000 * x, clientY: 50 + 562.5 * y }));
    await act(async () => { pointer("pointerdown", 0.42, 0.40); pointer("pointermove", 0.6, 0.5); pointer("pointerup", 0.85, 0.63); });
    const note = dialog.querySelector<HTMLTextAreaElement>(".image-viewer-note textarea")!;
    expect(document.activeElement).toBe(note);
    expect(button(dialog, t("viewer.addNote"))!.disabled).toBe(true);
    await act(async () => { note.value = "Move the pilot milestone one week earlier."; note.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await closed();
    expect(document.activeElement).toBe(openButton);

    await act(async () => { openButton.click(); });
    dialog = sheet()!;
    await act(async () => { button(dialog, t("viewer.next"))!.click(); });
    await act(async () => { button(dialog, t("viewer.noteWhole"))!.click(); });
    const whole = dialog.querySelector<HTMLTextAreaElement>(".image-viewer-note textarea")!;
    await act(async () => { whole.value = "Add the baseline."; whole.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { button(dialog, t("viewer.addNote"))!.click(); });
    await closed();

    const draft = model.pageDrafts.get(target);
    expect(draft.images.map(image => image.note)).toEqual([
      "review/deck-v2/slide-02.png, area x 42-85% y 40-63%: Move the pilot milestone one week earlier.",
      "review/deck-v2/slide-03.png, area x 0-100% y 0-100%: Add the baseline.",
    ]);
    expect(draft.images.map(image => image.name)).toEqual(["slide-02-x42-85-y40-63.png", "slide-03-x0-100-y0-100.png"]);
    expect(draft.images.every(image => image.kind === "image" && image.file?.type === "image/png")).toBe(true);
    expect(draftMessageText({ ...draft, text: "  Please revise the deck. " })).toBe([
      "Please revise the deck.",
      "review/deck-v2/slide-02.png, area x 42-85% y 40-63%: Move the pilot milestone one week earlier.",
      "review/deck-v2/slide-03.png, area x 0-100% y 0-100%: Add the baseline.",
    ].join("\n\n"));
    expect(draftMessageText({ text: "Plain", images: [] })).toBe("Plain");
  } finally { decode.mockRestore(); canvas.mockRestore(); blob.mockRestore(); act(() => render(null, host)); host.remove(); }
});

it.each(["connects after Hello", "is replaced"] as const)("enables attachments and both image note actions when the owner %s, without another Hello", async transition => {
  const delayed = transition === "connects after Hello";
  const { model, t: transport, data, db } = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true,
    ownerResponds: () => true, ...(delayed ? { initialOwner: { state: "unreachable" as const } } : {}) });
  const host = document.body.appendChild(document.createElement("div"));
  const enabled = (action?: HTMLButtonElement) => !!action && !action.disabled && action.getAttribute("aria-disabled") !== "true";
  const attach = () => button(host, t("composer.images.attach"));
  const mark = () => button(sheet()!, t("viewer.markArea"));
  const whole = () => button(sheet()!, t("viewer.noteWhole"));
  const expectActions = (allowed: boolean) => {
    for (const action of [attach(), mark(), whole()]) {
      expect(action).toBeDefined();
      expect(enabled(action)).toBe(allowed);
    }
  };
  const shown = domPublication(document.body, () => sheet()?.open === true);
  const instance = delayed ? "i1" : "i2";
  const title = `Diagram review from ${instance}`;
  const binding = signalArrival(() => ownerInfo(data)?.instance_id === instance && model.details.value?.title === title ? true : undefined);
  const form = domPublication(document.body, () => !!sheet()?.querySelector("textarea"));
  try {
    const Hosts = () => <ConversationImageViewer model={model} binding={model.binding.value}>
      <Opener images={[{ src: "/diagram.png", alt: "Local diagram", path: "diagram.png" }]} />
      <ConversationComposer model={model} binding={model.binding.value} allowImages />
    </ConversationImageViewer>;
    act(() => render(<Hosts />, host));
    act(() => host.querySelector<HTMLButtonElement>("#open-viewer")!.click());
    await shown.promise;
    expectActions(!delayed);
    const read = transport.request("thread.get", call => (call.args as { thread_id: string }).thread_id === "lead");
    act(() => transport.push({ t: "owner", event: delayed ? "connected" : "restarted", owner: { state: "connected", info: {
      protocol_version: 5, instance_id: instance, operation_epoch: `${instance}.0`, capabilities: ["history.window", "events.named_request_fence"],
    } } }));
    const call = await read;
    await act(async () => { transport.ok(call.id, { ...db.details.lead, title }); await binding.promise; });
    if (!sheet()) {
      const reopened = domPublication(document.body, () => sheet()?.open === true);
      try {
        act(() => host.querySelector<HTMLButtonElement>("#open-viewer")!.click());
        await reopened.promise;
      } finally { reopened.dispose(); }
    }
    expectActions(true);
    act(() => whole()!.click());
    await form.promise;
    expect(sheet()?.querySelector("textarea")).toBeTruthy();
  } finally { shown.dispose(); binding.dispose(); form.dispose(); act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it("keeps the viewer, crop and note on the same binding across a transport disconnect", async () => {
  const { model, data, t: transport } = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true,
    operationEpoch: "i1.0", ownerResponds: () => true });
  const target = { thread: "lead" };
  const host = document.body.appendChild(document.createElement("div"));
  const shown = domPublication(document.body, () => sheet()?.open === true);
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined);
  let cropped!: BlobCallback;
  let started!: () => void;
  const cropStarted = new Promise<void>(resolve => { started = resolve; });
  const blob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => { cropped = callback; started(); });
  try {
    const Hosts = () => <ConversationImageViewer model={model} binding={model.binding.value}>
      <Opener images={[{ src: "/diagram.png", alt: "Local diagram", path: "diagram.png" }]} />
    </ConversationImageViewer>;
    act(() => render(<Hosts />, host));
    act(() => host.querySelector<HTMLButtonElement>("#open-viewer")!.click());
    await shown.promise;
    const dialog = () => { const open = sheet(); expect(open?.open).toBe(true); return open!; };
    act(() => button(dialog(), t("viewer.noteWhole"))!.click());
    const text = dialog().querySelector("textarea")!;
    const expectNote = () => {
      expect(dialog().querySelector("textarea")?.value).toBe("Keep this note.");
      const style = dialog().querySelector<HTMLElement>(".image-viewer-box")?.style;
      expect(style && [style.left, style.top, style.width, style.height]).toEqual(["0%", "0%", "100%", "100%"]);
    };
    act(() => { text.value = "Keep this note."; text.dispatchEvent(new Event("input", { bubbles: true })); });
    const add = () => button(dialog(), t("viewer.addNote"));
    act(() => add()!.click());
    await cropStarted;
    act(() => transport.drop());
    expectNote();
    const pngBlob = new Blob(["png"], { type: "image/png" });
    expect(add()).toBeUndefined();

    const reconnect = signalArrival(() => model.connection.value === "connected" && data.canAttach.value ? true : undefined);
    try {
      await act(async () => {
        transport.open();
        transport.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", local_attachments: true, data_dir: "/temp/owner-a", owner: {
          state: "connected", info: { protocol_version: 5, instance_id: "i1", operation_epoch: "i1.0", capabilities: ["history.window", "events.named_request_fence"] },
        } });
        await reconnect.promise;
      });
    } finally { reconnect.dispose(); }
    const ready = domPublication(document.body, () => { const control = add(); return !!control && !control.disabled && !control.hasAttribute("aria-disabled"); });
    try { await act(async () => cropped(pngBlob)); await ready.promise; }
    finally { ready.dispose(); }
    expect(model.pageDrafts.get(target).images).toHaveLength(0);
    expectNote();
    blob.mockImplementation(callback => callback(pngBlob));
    const saved = signalArrival(() => model.pageDrafts.get(target).images[0]);
    try {
      act(() => add()!.click());
      expect(await saved.promise).toMatchObject({ note: expect.stringContaining("Keep this note.") });
    } finally { saved.dispose(); }
  } finally {
    shown.dispose(); act(() => render(null, host)); host.remove(); model.dispose(); data.stop();
    canvas.mockRestore(); decode.mockRestore(); blob.mockRestore();
  }
});

it("explains why a web image cannot take a note", async () => {
  const { model, binding } = viewerModel();
  const host = document.body.appendChild(document.createElement("div"));
  const shown = domPublication(document.body, () => sheet()?.open === true);
  try {
    act(() => render(<ConversationImageViewer model={model} binding={binding}><Opener images={[{ src: "https://example.com/chart.png", alt: "Chart" }]} /></ConversationImageViewer>, host));
    act(() => host.querySelector<HTMLButtonElement>("#open-viewer")!.click());
    await shown.promise;
    const dialog = sheet()!;
    for (const label of [t("viewer.markArea"), t("viewer.noteWhole")]) {
      const action = button(dialog, label)!;
      expect(action.getAttribute("aria-disabled")).toBe("true");
      expect(document.getElementById(action.getAttribute("aria-describedby")!)?.textContent).toBe(t("viewer.noLocalFile"));
    }
  } finally { shown.dispose(); act(() => render(null, host)); host.remove(); }
});

it("ends the viewer when another Thread is chosen and does not reopen it on return", async () => {
  const { model, binding } = viewerModel();
  const host = document.body.appendChild(document.createElement("div"));
  try {
    const show = (scope: typeof binding) => render(<ConversationImageViewer model={model} binding={scope}><Opener images={slides(2).map((_, i) => ({ src: `https://example.com/slide-${i + 1}.png`, alt: `Slide ${i + 1}` }))} /></ConversationImageViewer>, host);
    await act(async () => show(binding));
    await act(async () => { host.querySelector<HTMLButtonElement>("#open-viewer")!.click(); });
    expect(sheet()?.open).toBe(true);
    await act(async () => { show({ ...binding!, threadId: "other" }); });
    await closed();
    await act(async () => { show(binding); });
    await act(async () => { await Promise.resolve(); });
    expect(sheet()).toBeNull();
  } finally { act(() => render(null, host)); host.remove(); }
});

it("opens saved History image attachments in the viewer and moves through the images of that message", async () => {
  const ids = ["11111111-2222-3333-4444-555555555555", "66666666-7777-8888-9999-000000000000"];
  const capabilities = ["history.window", "attachment.list.page"];
  const { model, data } = await fixtureModel({ route: "conversation", threadId: "lead", pathBrowse: "available", operationEpoch: "e1", ownerResponds: () => true,
    capabilities, configure(db) {
      db.history.lead = [{ node_id: "saved-images", kind: "user", selection: { ordinal: 0 }, items: [
        { kind: "text", item_identity: "text", text: "Saved with images", text_complete: true },
        ...ids.map((id, i) => ({ kind: "attachment" as const, item_identity: `image-${i}`, attachment_id: id })),
      ] }];
    } });
  const host = document.body.appendChild(document.createElement("div"));
  const url = (id: string) => `/attachment-image/i1/e1/lead/${id}`;
  try {
    await act(async () => { render(<FixtureConversation model={model} panelCollapsed />, host); });
    await act(() => vi.dynamicImportSettled());
    const opener = host.querySelector<HTMLImageElement>(`img[src="${url(ids[0]!)}"]`)!.closest<HTMLButtonElement>("button.image-viewer-open")!;
    opener.focus();
    await act(async () => { opener.click(); });
    const dialog = sheet()!;
    expect(dialog.querySelector("h2")?.textContent).toBe("Image 1 of 2");
    expect(dialog.querySelector(".image-viewer-stage img")?.getAttribute("src")).toBe(url(ids[0]!));
    await act(async () => { button(dialog, t("viewer.next"))!.click(); });
    expect(dialog.querySelector("h2")?.textContent).toBe("Image 2 of 2");
    expect(dialog.querySelector(".image-viewer-stage img")?.getAttribute("src")).toBe(url(ids[1]!));
    // Saved attachments have no path the Thread can read, so they take no area notes.
    expect(button(dialog, t("viewer.markArea"))!.getAttribute("aria-disabled")).toBe("true");
    await act(async () => { dialog.dispatchEvent(new Event("cancel", { cancelable: true })); });
    await closed();
    expect(document.activeElement).toBe(opener);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});

it.each(["typed text", "notes only"] as const)("sends area notes with %s as text plus ordinary image attachments in note order and clears the draft", async mode => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true });
  const { model, data, t: transport, db } = f;
  let serial = 0;
  const original = db.answer.bind(db);
  db.answer = call => {
    if (call.command === "draft.submit") return { ok: true, result: { thread_id: "lead", message_id: "noted" } };
    if (call.command !== "draft.image") return original(call);
    const { action } = call.args as { action: { type: string } };
    if (action.type === "begin") return { ok: true, result: { type: "begun", upload_id: `transfer-${++serial}` } };
    if (action.type === "append") return { ok: true, result: { type: "appended", received_bytes: atob(encodedPng).length } };
    return { ok: true, result: { type: "committed", attachment: { id: `managed-${serial}`, path: `/core/managed/managed-${serial}.png` } } };
  };
  respondAsOwner(transport, db, () => true);
  const host = document.body.appendChild(document.createElement("div"));
  const lines = ["review/deck-v2/slide-02.png, area x 42-85% y 40-63%: Move the pilot milestone one week earlier.",
    "review/deck-v2/slide-03.png, area x 10-43% y 41-65%: Add the baseline beneath the pilot adoption rate."];
  try {
    act(() => render(<ConversationComposer model={model} binding={model.binding.value} allowImages />, host));
    const target = model.composerTarget()!;
    act(() => { model.pageDrafts.addNote(target, png("slide-02-x42-85-y40-63.png"), lines[0]!); model.pageDrafts.addNote(target, png("slide-03-x10-43-y41-65.png"), lines[1]!); });
    const region = host.querySelector<HTMLElement>(".area-notes")!;
    expect(document.getElementById(region.getAttribute("aria-labelledby")!)?.textContent).toBe("2 area notes");
    expect([...region.querySelectorAll(".area-note-line")].map(el => el.textContent)).toEqual(lines);
    expect(host.querySelector(".image-thumbnail-strip")).toBeNull();
    // Notes alone can be sent.
    expect(button(host, "Send")!.getAttribute("aria-disabled")).not.toBe("true");
    const typed = mode === "typed text" ? ["Please revise the launch deck."] : [];
    const box = host.querySelector("textarea")!;
    if (typed.length) act(() => { box.value = typed[0]!; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const sendDraft = vi.spyOn(model, "sendComposer");
    await act(async () => { button(host, "Send")!.click(); await sendDraft.mock.results[0]!.value; });
    const submit = transport.calls("draft.submit");
    expect(submit).toHaveLength(1);
    const text = [...typed, ...lines].join("\n\n");
    const start = new TextEncoder().encode(text).length;
    expect(submit[0]!.args).toMatchObject({ thread_id: "lead", draft: { text: `${text}￼￼`,
      attachments: [{ id: "managed-1", position: start, kind: "image" }, { id: "managed-2", position: start + 3, kind: "image" }] } });
    expect(transport.calls("message.send")).toHaveLength(0);
    expect(host.querySelector("textarea")!.value).toBe("");
    expect(host.querySelector(".area-notes")).toBeNull();
    expect(model.pageDrafts.get(target).images).toHaveLength(0);
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); data.stop(); }
});


it("sends, interrupts and crops from A's mounted host while B is selected", async () => {
  const { model, data, t: wire } = await fixtureModel({ route: "conversation", threadId: "broken", localAttachments: true,
    operationEpoch: "i1.0", ownerResponds: call => call.command !== "turn.interrupt" && call.command !== "message.send",
    configure(db) {
      db.details.lead = { ...db.details.lead!, turn_id: "a-turn" };
      db.details.broken = { ...db.details.broken!, turn_id: "b-turn" };
    },
  });
  const host = document.body.appendChild(document.createElement("div"));
  let ordinal = 0;
  const opened = data.openThread(data.threadContext("lead"), () => ++ordinal);
  if (!opened.ok) throw new Error("A was not admitted");
  const a = new ConversationBinding(opened.value, {
    data, scheduler: model.scheduler, bodies: new RetainedBodies(data.retainedBudget), translate: () => model.t.peek(), language: () => model.lang.peek(),
    historySupported: () => false, sends: () => [], connection: model.connection, retainedShellOutputs: model.retainedShellOutputs,
    shellSummary: () => "Shell", commit() {},
  });
  const b = model.binding.peek()!;
  const targetA = { thread: a.threadId }, targetB = { thread: b.threadId };
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined);
  const blob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => callback(new Blob(["png"], { type: "image/png" })));
  const ready = signalArrival(() => "turnId" in a.controls.value.interruptTurn && "turnId" in b.controls.value.interruptTurn ? true : undefined);
  try {
    model.pageDrafts.text(targetA, "A's own message");
    model.pageDrafts.text(targetB, "B's own message");
    await ready.promise;
    act(() => render(<>{[a, b].map(binding => <section key={binding.threadId} data-host={binding.threadId}>
      <ConversationHost model={model} binding={binding}>
        <Opener images={[{ src: "/diagram.png", alt: "Local diagram", path: "diagram.png" }]} />
        <ConversationComposer model={model} binding={binding} allowImages allowStop />
      </ConversationHost>
    </section>)}</>, host));
    const fromA = host.querySelector('[data-host="lead"]')!;
    expect(model.selectedId.peek()).toBe(targetB.thread);
    const interrupt = wire.request("turn.interrupt", () => true);
    act(() => button(fromA, t("composer.stop"))!.click());
    const stopped = await interrupt;
    expect(stopped.args).toEqual({ turn_id: "a-turn" });
    act(() => wire.ok(stopped.id, {}));

    const send = wire.request("message.send", () => true);
    act(() => button(fromA, t("composer.send"))!.click());
    const sent = await send;
    expect(sent.args).toMatchObject({ thread_id: targetA.thread, text: "A's own message" });
    const accepted = signalArrival(() => model.pageDrafts.get(targetA).text === "" ? true : undefined);
    try { act(() => wire.ok(sent.id, { message_id: "accepted-a", thread_id: targetA.thread })); await accepted.promise; }
    finally { accepted.dispose(); }

    act(() => fromA.querySelector<HTMLButtonElement>("#open-viewer")!.click());
    act(() => button(sheet()!, t("viewer.noteWhole"))!.click());
    const input = sheet()!.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => { input.value = "Use this image from A"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    const cropped = signalArrival(() => model.pageDrafts.get(targetA).images[0]);
    try {
      act(() => button(sheet()!, t("viewer.addNote"))!.click());
      expect(await cropped.promise).toMatchObject({ name: "diagram-x0-100-y0-100.png", note: expect.stringContaining("Use this image from A") });
    } finally { cropped.dispose(); }
    expect(model.pageDrafts.get(targetB)).toMatchObject({ text: "B's own message", images: [] });
    expect(model.selectedId.peek()).toBe(targetB.thread);
  } finally {
    ready.dispose(); act(() => render(null, host)); host.remove(); a.dispose(false); model.dispose(); data.stop();
    canvas.mockRestore(); decode.mockRestore(); blob.mockRestore();
  }
});

it("opens an inspector artifact in the selected Conversation viewer with the image-note action", async () => {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: true, pathBrowse: "available",
    capabilities: ["artifact.list.page"], ownerResponds: call => call.command !== "artifact.get" });
  const host = document.body.appendChild(document.createElement("div"));
  const at = "2026-12-17T00:00:00Z";
  const when = async (predicate: () => boolean, action: () => void) => {
    const pub = domPublication(host, predicate);
    try { act(action); await pub.promise; } finally { pub.dispose(); }
  };
  const opener = () => host.querySelector<HTMLButtonElement>(".media-body > .image-viewer-open");
  let closeHistory: (() => void) | undefined;
  try {
    await when(() => !!host.querySelector("[data-conversation-composer]"), () =>
      drawFixture(<OverlayHost><FixtureConversation model={f.model} /></OverlayHost>, host));
    const request = f.t.request("artifact.get", call => (call.args as {artifact_id?: string}).artifact_id === "chart");
    act(() => {
      closeHistory = f.model.artifacts.observeHistory(f.data.threadContext("lead"), "chart");
      f.model.openInPanel({kind: "artifact", id: "chart"});
    });
    const read = await request;
    await when(() => !!opener(), () => f.t.ok(read.id, { artifact_id: "chart", thread_id: "lead", created_at: at, updated_at: at,
      latest: { version: 1, title: "Launch chart", uri: "/work/chart.png", mime: "image/png", created_at: at }, versions: {items: []} }));
    await when(() => !!sheet()?.querySelector(".image-viewer-stage img"), () => opener()!.click());
    expect(sheet()!.querySelector(".image-viewer-stage img")?.getAttribute("src")).toBe("/artifact-file/i1/epoch-1/lead/chart/1");
    expect(button(sheet()!, t("artifact.download")), "the shown image can be saved here too").toBeTruthy();
    expect(button(sheet()!, t("viewer.noteWhole"))).toBeTruthy();
    await act(async () => { sheet()!.dispatchEvent(new Event("cancel", { cancelable: true })); });
    await closed();
    expect(document.activeElement).toBe(opener());
  } finally { drawFixture(null, host); closeHistory?.(); host.remove(); f.model.dispose(); f.data.stop(); }
});

it.each(["Cancel", "redraw"])("does not add an old crop or close the replacement note after %s", async replacement => {
  const { model, binding, target } = viewerModel();
  const host = document.body.appendChild(document.createElement("div"));
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D);
  const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined);
  let held!: BlobCallback;
  const started = new Promise<void>(resolve => {
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => { held = callback; resolve(); });
  });
  const press = (label: Parameters<typeof t>[0]) => act(() => button(sheet()!, t(label))!.click());
  const note = (value: string) => {
    const field = sheet()!.querySelector("textarea")!;
    act(() => { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  try {
    await act(async () => render(<ConversationImageViewer model={model} binding={binding}>
      <Opener images={[{ src: "/diagram.png", alt: "Diagram", path: "diagram.png" }]} />
    </ConversationImageViewer>, host));
    await act(async () => host.querySelector<HTMLButtonElement>("#open-viewer")!.click());
    const drag = (from: number, to: number) => act(() => {
      const surface = sheet()!.querySelector(".image-viewer-surface")!;
      for (const [type, at] of [["pointerdown", from], ["pointerup", to]] as const) {
        surface.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: "touch", clientX: at, clientY: at }));
      }
    });
    if (replacement === "Cancel") press("viewer.noteWhole");
    else {
      vi.spyOn(sheet()!.querySelector("img")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
      press("viewer.markArea");
      drag(10, 30);
    }
    note("Old note");
    press("viewer.addNote");
    await started;
    if (replacement === "Cancel") { press("viewer.cancelNote"); press("viewer.noteWhole"); }
    else drag(50, 80);
    note("Replacement note");
    await act(async () => held(new Blob(["png"], { type: "image/png" })));
    expect(model.pageDrafts.get(target).images).toHaveLength(0);
    expect(sheet()?.open).toBe(true);
    expect(sheet()?.querySelector("textarea")?.value).toBe("Replacement note");
  } finally {
    act(() => render(null, host)); host.remove();
    canvas.mockRestore(); decode.mockRestore(); vi.mocked(HTMLCanvasElement.prototype.toBlob).mockRestore();
  }
});
