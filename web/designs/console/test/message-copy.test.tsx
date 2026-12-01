// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fixtureConversation, settle } from "../../../ui-core/test/fixture";
import type { DesignContext, Prefs } from "../../../ui-core/src";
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

it("copies exact saved Markdown and fence contents, and uses the full read for multipart replies", async () => {
  const { model, t, db } = await fixtureConversation({ nodes: [...copyNodes, multiNode] });
  db.bodies.multipart = full;
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, setPrefs() {}, submitToken: async () => true };
  const host = document.body.appendChild(document.createElement("div"));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(t, db); });
    await vi.waitFor(() => expect(host.querySelector("pre code")?.textContent).toBe(code));
    const message = (contents: string) => [...host.querySelectorAll<HTMLElement>(".msg")].find(row => row.textContent?.includes(contents))!;
    const copySelector = 'button[aria-label="Copy message"]';
    const copy = async (button: HTMLButtonElement | null, text: string) => {
      expect(button).not.toBeNull();
      write.mockClear();
      await act(async () => { button!.click(); });
      expect(write.mock.calls).toEqual([[text]]);
    };
    const savedReply = message("That is the complete example.");
    await copy(savedReply.querySelector(copySelector), reply);
    await copy(savedReply.querySelector('button[aria-label="Copy"]'), code);
    await copy(message("Verify the query plan.").querySelector(copySelector), instruction);
    expect(message("This reply is incomplete.").querySelector(copySelector)).toBeNull();

    const first = message("First saved part.");
    const second = message("Second saved part.");
    expect(first.querySelector(copySelector)).toBeNull();
    expect(second.querySelector(copySelector)).toBeNull();
    const show = [...first.querySelectorAll("button")].find(button => button.textContent === "Show the full message");
    expect(show).toBeDefined();
    await act(async () => { show!.click(); await settle(t, db); });
    const combined = message("First saved part.");
    expect(combined.textContent).toContain("Second saved part.");
    expect(combined.querySelectorAll(copySelector)).toHaveLength(1);
    await copy(combined.querySelector(copySelector), full);
  } finally {
    write.mockRestore();
    act(() => render(null, host));
    host.remove();
    model.dispose();
    model.data.stop();
  }
});
