import { fixtureReadSession } from "../../../data/test/read-session";
// @vitest-environment happy-dom
import { signal } from "@preact/signals-core";
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Link, Operations, type CallReply, type ConnectionState, type RescueState } from "../../../data/src";
import { translator, type AppModel } from "../../../ui-core/src";
import { GuideSourceEditor } from "../screens/GuideRegistration";
import { StudioStorage } from "../screens/StudioStorage";
import { OverlayHost } from "../system/components/OverlayHost";
import { buttonAccessibleName } from "./fixtures/accessible-name";

const t = translator("en");
const owner = (instance_id: string) => ({ state: "connected" as const, info: { instance_id, protocol_version: 92, capabilities: [] } });
const findButton = (root: ParentNode, label: string) => [...root.querySelectorAll("button")].find(node => buttonAccessibleName(node) === label)!;
const sheet = (host: HTMLElement) => host.querySelector<HTMLDialogElement>("dialog[open]")!;
const click = (button: HTMLButtonElement) => act(() => button.click());
const mount = (node: ComponentChildren) => {
  const host = document.body.appendChild(document.createElement("div"));
  act(() => render(<OverlayHost>{node}</OverlayHost>, host));
  return { host, close() { act(() => render(null, host)); host.remove(); } };
};

function commandSink() {
  const link = new Link({ start() {}, stop() {}, send() { throw new Error("Command sink does not open a transport"); } });
  const call = vi.spyOn(link, "call").mockImplementation(() => ({ promise: new Promise<CallReply>(() => {}), cancel() {} }));
  return { call, ops: new Operations(link, () => "fixture", undefined, undefined, fixtureReadSession) };
}

const accepted: CallReply = { ok: true, response: { ok: true, protocol_version: 92, operation_id: "exact-delete" } };
it.each([
  { condition: "empty", total: { count: 0, bytes: 0 } },
  { condition: "unavailable", total: null },
])("sends the exact Studio group and returns focus after a committed close ($condition)", async ({ condition, total }) => {
  const rescue = signal<RescueState | null>({ starting: false, closing: false, session: null, thread: null,
    problem: null, seed_problem: null, totals: { reports: null, rescue: { count: 1, bytes: 42 }, logs: null, guides: null } });
  let completeDelete: ((reply: CallReply) => void) | undefined;
  const call = vi.fn<AppModel["data"]["link"]["call"]>((_command, args) => ({
    promise: (args as { action: string }).action === "delete" ? new Promise(resolve => { completeDelete = resolve; }) : Promise.resolve(accepted),
    cancel() {},
  }));
  const { host, close } = mount(<StudioStorage model={{ t: signal(t), data: { connection: signal<ConnectionState>("open"), rescue, link: { call } } }} />);
  try {
    const opener = findButton(host, t("studioStorage.deleteGroup", { group: t("studioStorage.rescue") }));
    const heading = [...host.querySelectorAll("h2,h3")].find(node => node.textContent === t("studioStorage.title"))!;
    click(opener);
    expect(completeDelete).toBeUndefined();
    expect(document.activeElement).toBe(findButton(sheet(host), t("core.cancel")));
    click(findButton(sheet(host), t("studioStorage.delete")));
    expect(call).toHaveBeenLastCalledWith("bridge.studio_storage", { action: "delete", group: "rescue" }, { mutation: true });
    act(() => { rescue.value = { ...rescue.peek()!, totals: { ...rescue.peek()!.totals!, rescue: total } }; });
    // Deliver only the selected command's acknowledgement; WorkSheet commits the close and returns focus.
    await act(async () => { completeDelete!(accepted); });
    expect(sheet(host)).toBeNull();
    expect(document.activeElement).toBe(condition === "empty" ? opener : heading);
  } finally { close(); }
});

const detachedRefusal = "Rescue removal was refused";
it.each<{ outcome: string; reply: CallReply }>([
  { outcome: "success", reply: accepted },
  { outcome: "refusal", reply: { ok: false, error: { kind: "bridge", code: "busy", message: detachedRefusal } } },
])("keeps a reopened Studio confirmation independent of the dismissed delete's $outcome", async ({ reply }) => {
  const rescue = signal<RescueState | null>({ starting: false, closing: false, session: null, thread: null,
    problem: null, seed_problem: null, totals: { reports: null, rescue: { count: 1, bytes: 42 }, logs: { count: 2, bytes: 91 }, guides: null } });
  const cancelRequest = vi.fn();
  let completeRescue!: (reply: CallReply) => void;
  const call = vi.fn<AppModel["data"]["link"]["call"]>((_command, args) =>
    (args as { action: string }).action === "delete" && (args as { group: string }).group === "rescue"
      ? { promise: new Promise(resolve => { completeRescue = resolve; }), cancel: cancelRequest }
      : { promise: Promise.resolve(accepted), cancel() {} });
  const { host, close } = mount(<StudioStorage model={{ t: signal(t), data: { connection: signal<ConnectionState>("open"), rescue, link: { call } } }} />);
  try {
    const opener = findButton(host, t("studioStorage.deleteGroup", { group: t("studioStorage.rescue") }));
    click(opener);
    click(findButton(sheet(host), t("studioStorage.delete")));
    expect(call).toHaveBeenCalledWith("bridge.studio_storage", { action: "delete", group: "rescue" }, { mutation: true });
    click(findButton(sheet(host), t("core.cancel")));
    expect(sheet(host)).toBeNull();
    expect(cancelRequest).not.toHaveBeenCalled();
    click(findButton(host, t("studioStorage.deleteGroup", { group: t("studioStorage.logs") })));
    click(findButton(sheet(host), t("studioStorage.delete")));
    expect(call).not.toHaveBeenCalledWith("bridge.studio_storage", { action: "delete", group: "logs" }, expect.anything());
    click(findButton(sheet(host), t("core.cancel")));
    click(opener);
    await act(async () => { completeRescue(reply); });
    if (!reply.ok) expect(host.querySelector('[role="alert"]')?.textContent).toContain(detachedRefusal);
    expect(sheet(host)).not.toBeNull();
    expect(sheet(host).querySelector('[role="alert"]')).toBeNull();
    expect(findButton(sheet(host), t("studioStorage.delete")).getAttribute("aria-disabled")).toBeNull();
  } finally { close(); }
});

it("passes the selected Guide source and expected path through its Remove command boundary", () => {
  const source = { name: "handbook", path: "/docs/exact expected path", readOnly: false };
  const { call, ops } = commandSink();
  type Input = Parameters<typeof GuideSourceEditor>[0]["model"];
  const instance = signal("guide-core");
  const model: Input = { t: signal(t), lang: signal("en"), details: signal(undefined),
    data: { owner: signal(owner(instance.value)), pathBrowse: signal(undefined), availability: signal("connected"), connection: signal("open") },
    guideSources: { owner: () => instance.value, value: { rows: [source], error: undefined }, watchPicker: () => () => {} },
    ops };
  const { host, close } = mount(<GuideSourceEditor model={model} instance={instance.value} rows={[source]} />);
  try {
    click(findButton(host, t("guide.removeSource")));
    expect(call).not.toHaveBeenCalled();
    click(findButton(sheet(host), t("guide.removeSource")));
    expect(call).toHaveBeenCalledExactlyOnceWith("docs.source.remove", { name: source.name, expected_path: source.path }, expect.objectContaining({ selectedInstance: "guide-core", mutation: true }));
    const canSend = call.mock.calls[0]![2]!.canSend!;
    expect(canSend()).toBe(true);
    instance.value = "replacement";
    expect(canSend()).toBe(false);
  } finally { close(); }
});
