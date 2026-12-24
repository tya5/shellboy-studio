// @vitest-environment happy-dom
import { signalArrival } from "../../../test-support/signal-arrival";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fixtureConversation } from "../../../ui-core/test/fixture";
import { translator, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
import { SavedMessageView } from "../screens/ConversationSurfaceView";
import { OverlayHost } from "../system/components/OverlayHost";
import { App } from "../screens/App";
import { code, copyNodes, instruction, reply } from "./message-copy-fixture";

const multiNode = {
  node_id: "multipart", kind: "assistant_response" as const,
  items: [
    { kind: "text" as const, item_identity: "first", text: "First **saved part**.", text_complete: true },
    { kind: "text" as const, item_identity: "second", text: "Second *saved part*.", text_complete: true },
  ],
};
const full = "First **saved part**.\n\nSecond *saved part*.\n";

const buttonsNamed = (surface: HTMLElement, name: string) => [...surface.querySelectorAll("button")]
  .filter(button => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name);

it("copies exact saved Markdown and fence contents, and uses the full read for multipart replies", async () => {
  const { model, t } = await fixtureConversation({ nodes: [...copyNodes, multiNode], lang: "ja", ownerResponds: () => true });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "ja", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, updatePrefs() {}, submitToken: async () => true };
  const host = document.body.appendChild(document.createElement("div"));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  const published = signalArrival(() => model.longReader.value?.acceptedView.current.rows.some(row => row.node_id === 'multipart') ? true : undefined);
  try {
    act(() => render(<App context={context} />, host));
    await act(async () => { await published.promise; });
    await act(() => vi.dynamicImportSettled());
    const message = (contents: string) => [...host.querySelectorAll<HTMLElement>(".msg")].find(row => row.textContent?.includes(contents))!;
    const translate = model.t.value;
    const messageCopy = translate("convo.copyMessage");
    const copy = async (button: HTMLButtonElement | undefined, text: string) => {
      expect(button).toBeDefined();
      write.mockClear();
      await act(async () => { button!.click(); });
      expect(write.mock.calls).toEqual([[text]]);
    };
    const savedReply = message("That is the complete example.");
    expect(savedReply?.querySelector("pre code")?.textContent).toBe(code);
    await copy(buttonsNamed(savedReply, messageCopy)[0], reply);
    await copy(buttonsNamed(savedReply, translate("code.copy"))[0], code);
    await copy(buttonsNamed(message("Verify the query plan."), messageCopy)[0], instruction);
    expect(buttonsNamed(message("This reply is incomplete."), messageCopy)).toHaveLength(0);

    const first = message("First saved part.");
    const second = message("Second saved part.");
    expect(buttonsNamed(first, messageCopy)).toHaveLength(0);
    expect(buttonsNamed(second, messageCopy)).toHaveLength(0);
    const [show] = buttonsNamed(first, translate("convo.fullMessage"));
    expect(show).toBeDefined();
    const loadBody = vi.spyOn(model, 'loadBody');
    const body = t.request('history.read', call => (call.args as { node_id: string }).node_id === 'multipart');
    act(() => show!.click());
    const read = await body;
    const completion = loadBody.mock.results[0]?.value;
    expect(completion).toBeInstanceOf(Promise);
    await act(async () => {
      t.ok(read.id, { node_id: 'multipart', kind: 'assistant_response', text: full });
      await completion;
    });
    const combined = message("First saved part.");
    expect(combined.textContent).toContain("Second saved part.");
    const copies = buttonsNamed(combined, messageCopy);
    expect(copies).toHaveLength(1);
    await copy(copies[0], full);
  } finally {
    published.dispose();
    write.mockRestore();
    act(() => render(null, host));
    host.remove();
    model.dispose();
    model.data.stop();
  }
});

it.each([false, true])("exposes the saved Branch/Rewind point and preserves Copy (phone=%s)", async phone => {
  const t = translator("ja");
  const host = document.body.appendChild(document.createElement("div"));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  try {
    const show = (narrow: boolean) => act(() => render(<OverlayHost><SavedMessageView t={t} phone={narrow} threadId="lead" nodeId="copy-user"
      bot={false} who="Lead" text={instruction} copyMessage={t("convo.copyMessage")}
      copyLabel={t("code.copy")} copiedLabel={t("code.copied")} /></OverlayHost>, host));
    show(phone);
    const row = host.querySelector(".msg");
    const [copy] = buttonsNamed(host, t("convo.copyMessage"));
    expect(copy?.closest(".msg-acts")).not.toBeNull();
    await act(async () => { copy!.click(); });
    expect(write.mock.calls).toEqual([[instruction]]);

    const [trigger] = buttonsNamed(host, t("convo.messageMenu"));
    const inline = host.querySelector<HTMLAnchorElement>(`.msg-acts a[aria-label="${t("branches.fromHere")}"]`);
    let action = inline;
    if (phone) {
      expect(inline).toBeNull();
      expect(trigger).toBeDefined();
      act(() => trigger!.click());
      const menu = document.getElementById(trigger!.getAttribute("aria-controls")!);
      action = [...(menu?.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]') ?? [])]
        .find(link => link.textContent?.trim() === t("branches.fromHere")) ?? null;
    } else {
      expect(trigger).toBeUndefined();
    }
    expect(action?.textContent?.trim() || action?.getAttribute("aria-label")).toBe(t("branches.fromHere"));
    expect(action?.getAttribute("href")).toBe("#/branches/lead/copy-user");
    if (phone) {
      const openMenuId = trigger!.getAttribute("aria-controls")!;
      show(false);
      expect(document.getElementById(openMenuId)).toBeNull();
      expect(buttonsNamed(host, t("convo.messageMenu"))[0]).toBeUndefined();
      expect(host.querySelector(`.msg-acts a[aria-label="${t("branches.fromHere")}"]`)?.getAttribute("href")).toBe("#/branches/lead/copy-user");
      show(true);
      const [newTrigger] = buttonsNamed(host, t("convo.messageMenu"));
      expect(newTrigger?.getAttribute("aria-expanded")).toBe("false");
      expect(host.querySelector('[role="menu"]')).toBeNull();
      expect(host.querySelector(".msg")).toBe(row);
      expect(buttonsNamed(host, t("convo.copyMessage"))[0]).toBe(copy);
    }
  } finally {
    write.mockRestore();
    act(() => render(null, host));
    host.remove();
  }
});
