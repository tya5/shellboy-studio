// @vitest-environment happy-dom
import { waitForCondition } from "../../../test-support/wait-for-condition.mjs";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fixtureConversation } from "../../../ui-core/test/fixture";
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

const buttonsNamed = (surface: HTMLElement, name: string) => [...surface.querySelectorAll("button")]
  .filter(button => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name);

it("copies exact saved Markdown and fence contents, and uses the full read for multipart replies", async () => {
  const { model, db } = await fixtureConversation({ nodes: [...copyNodes, multiNode], lang: "ja", ownerResponds: () => true });
  db.bodies.multipart = full;
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "ja", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, setPrefs() {}, submitToken: async () => true };
  const host = document.body.appendChild(document.createElement("div"));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  try {
    act(() => render(<App context={context} />, host));
    const message = (contents: string) => [...host.querySelectorAll<HTMLElement>(".msg")].find(row => row.textContent?.includes(contents))!;
    const translate = model.t.value;
    const messageCopy = translate("convo.copyMessage");
    const copy = async (button: HTMLButtonElement | undefined, text: string) => {
      expect(button).toBeDefined();
      write.mockClear();
      await act(async () => { button!.click(); });
      expect(write.mock.calls).toEqual([[text]]);
    };
    const savedReply = await waitForCondition("saved reply displays its code", () => {
      const row = message("That is the complete example.");
      return row?.querySelector("pre code")?.textContent === code ? row : undefined;
    });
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
    act(() => show!.click());
    const combined = await waitForCondition("full multipart reply committed", () => {
      const row = message("First saved part.");
      return row?.textContent?.includes("Second saved part.") ? row : undefined;
    });
    const copies = buttonsNamed(combined, messageCopy);
    expect(copies).toHaveLength(1);
    await copy(copies[0], full);
  } finally {
    write.mockRestore();
    act(() => render(null, host));
    host.remove();
    model.dispose();
    model.data.stop();
  }
});
