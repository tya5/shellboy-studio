// @vitest-environment happy-dom
import { signalArrival } from "../../../test-support/signal-arrival";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fixtureConversation, settle } from "../../../ui-core/test/fixture";
import { formatRoute, type DesignContext, type Prefs } from "../../../ui-core/src";
import { DESIGNS } from "../../registry";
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
  const context: DesignContext = { model, prefs, designs: DESIGNS, setPrefs() {}, submitToken: async () => true };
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

it.each([false, true])("routes Branch/Rewind from the saved message with phone layout %s", async phone => {
  const { model, t, db } = await fixtureConversation({ nodes: copyNodes, lang: "ja" });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "ja", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, setPrefs() {}, submitToken: async () => true };
  const host = document.body.appendChild(document.createElement("div"));
  const layout = document.head.appendChild(document.createElement("style"));
  layout.textContent = `.shell { --thread-sidebar-mode: ${phone ? "drawer" : "inline"}; }`;
  const previousUrl = location.href;
  try {
    await act(async () => { render(<App context={context} />, host); await settle(t, db); });
    const translate = model.t.value;
    const row = [...host.querySelectorAll(".msg")].find(message => message.textContent?.includes("Verify the query plan.")) as HTMLElement;
    expect(row).toBeDefined();
    expect(buttonsNamed(row, translate("convo.copyMessage"))).toHaveLength(1);
    const trigger = buttonsNamed(row, translate("convo.messageMenu"))[0];
    const inline = row.querySelector<HTMLAnchorElement>(".msg-acts a.quiet");
    let link: HTMLAnchorElement;
    if (phone) {
      expect(inline).toBeNull();
      expect(trigger).toBeDefined();
      act(() => trigger!.click());
      const menuId = trigger!.getAttribute("aria-controls")!;
      const entries = document.getElementById(menuId)!.querySelectorAll<HTMLAnchorElement>('[role="menuitem"]');
      expect(entries).toHaveLength(1);
      link = entries[0]!;
    } else {
      expect(trigger).toBeUndefined();
      expect(inline).not.toBeNull();
      link = inline!;
    }
    expect(link.textContent?.trim()).toBe(translate("branches.fromHere"));
    const destination = formatRoute({ view: "branches", threadId: model.handle.peek()!.threadId, nodeId: "copy-user" });
    expect(link.getAttribute("href")).toBe(destination);
    await act(async () => {
      const navigated = new Promise<void>(resolve => addEventListener("hashchange", () => resolve(), { once: true }));
      link.click();
      await navigated;
    });
    expect(location.hash).toBe(destination);
    if (phone) expect(trigger?.getAttribute("aria-expanded")).toBe("false");
  } finally {
    act(() => render(null, host));
    layout.remove();
    host.remove();
    history.replaceState(null, "", previousUrl);
    model.dispose();
    model.data.stop();
  }
});
