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

it("copies saved Markdown and code separately without offering whole-message copy for an excerpt", async () => {
  const { model, t, db } = await fixtureConversation({ nodes: copyNodes });
  const prefs = signal<Prefs>({ design: "console", theme: "console", lang: "en", weights: { cached: 0.1, output: 5 } });
  const context: DesignContext = { model, prefs, designs: DESIGNS, setPrefs() {}, submitToken: async () => true };
  const host = document.body.appendChild(document.createElement("div"));
  const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  try {
    await act(async () => { render(<App context={context} />, host); await settle(t, db); });
    await vi.waitFor(() => expect(host.querySelector("pre code")?.textContent).toBe(code));
    const messages = [...host.querySelectorAll<HTMLButtonElement>('button[aria-label="Copy message"]')];
    const block = host.querySelector<HTMLButtonElement>('button[aria-label="Copy"]')!;
    expect(messages).toHaveLength(2);
    expect(host.textContent).toContain("This reply is incomplete.");
    await act(async () => { messages[0]!.click(); messages[1]!.click(); block.click(); });
    expect(write.mock.calls).toEqual([[instruction], [reply], [code]]);
  } finally {
    write.mockRestore();
    act(() => render(null, host));
    host.remove();
    model.dispose();
    model.data.stop();
  }
});
