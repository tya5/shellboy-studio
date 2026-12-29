// @vitest-environment happy-dom
// Studio #618: one store for composer text on every screen, one record per open send.
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { render } from "../../../test/mounted-render";
import { ConversationComposer } from "../screens/ConversationComposer";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";

const encodedPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
const png = (name: string) => new File([Uint8Array.from(atob(encodedPng), ch => ch.charCodeAt(0))], name, { type: "image/png" });
const box = (host: HTMLElement) => host.querySelector("textarea")!;
const enter = (host: HTMLElement, text: string) => { box(host).value = text; box(host).dispatchEvent(new Event("input", { bubbles: true })); };
const button = (host: HTMLElement, label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

async function mount(options: { localAttachments?: boolean; allowImages?: boolean } = {}) {
  const f = await fixtureModel({ route: "conversation", threadId: "lead", localAttachments: options.localAttachments });
  const host = document.body.appendChild(document.createElement("div"));
  act(() => render(<ConversationComposer model={f.model} binding={f.model.binding.value} allowImages={options.allowImages} />, host));
  await act(async () => { await settle(f.t, f.db); });
  const dispose = () => { act(() => render(null, host)); host.remove(); f.model.dispose(); f.data.stop(); };
  return { ...f, host, dispose, label: (key: Parameters<typeof f.model.t.value>[0]) => f.model.t.value(key) };
}

it("keeps typing open while a plain send is open, and the next text outlives that send's acceptance", async () => {
  const { t, db, host, dispose, label } = await mount();
  try {
    act(() => enter(host, "First"));
    act(() => button(host, label("composer.send")).click());
    expect([box(host).value, box(host).readOnly]).toEqual(["", false]);
    act(() => enter(host, "Next"));
    await act(async () => { await settle(t, db); });
    expect(t.calls("message.send").map(call => (call.args as { text: string }).text)).toEqual(["First"]);
    expect(box(host).value).toBe("Next");
  } finally { dispose(); }
});

it("shows a draft's attachments without local attachment admission; only adding them needs it", async () => {
  const { t, host, dispose } = await mount({ localAttachments: true, allowImages: true });
  try {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, "files", { configurable: true, value: [png("shot.png")] });
    act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(host.querySelectorAll(".image-thumbnail")).toHaveLength(1);
    // A closed socket keeps the local attachment fact of the Core record, so the picker keeps its place (Studio issue 603).
    act(() => t.drop());
    expect([!!host.querySelector('input[type="file"]'), host.querySelectorAll(".image-thumbnail").length]).toEqual([true, 1]);
    // A hello without local attachment admission takes the picker away; the draft's attachments stay.
    act(() => { t.open(); t.push({ t: "hello", enrolled_owner: null, bridge_version: "0.0.1", local_attachments: false, data_dir: "/temp/owner-a",
      owner: { state: "connected", info: { protocol_version: 5, instance_id: "i1", operation_epoch: "epoch-1", capabilities: ["history.window"] } } }); });
    expect([host.querySelector('input[type="file"]'), host.querySelectorAll(".image-thumbnail").length]).toEqual([null, 1]);
  } finally { dispose(); }
});
