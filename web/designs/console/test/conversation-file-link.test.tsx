// @vitest-environment happy-dom
import "@preact/signals";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/mounted-render";
import { CurrentSavedView, publicConversationFixture } from "./conversation-fixture";
import { ConversationFileFeedback, type FileLinkPort } from "../screens/ConversationFileLink";

it("binds accepted history to file intents and publishes one current success", async () => {
  const f = await publicConversationFixture({ nodes: [
    { node_id: "saved", kind: "assistant_response", cwd: "/message-time", items: [{ kind: "text", item_identity: "saved-text", text_complete: true,
      text: "[Source](./src/survey.ts#L7) ![Preview](src/survey.ts) `src/survey.ts`" }] },
    { node_id: "legacy", kind: "assistant_response", items: [{ kind: "text", item_identity: "legacy-text", text_complete: true,
      text: "[Plan](plan.md) [Missing](/missing.md)" }] },
  ] });
  const host = document.body.appendChild(document.createElement("div"));
  const file = new Blob(["plan"]);
  const save = vi.fn<FileLinkPort["save"]>();
  const perform = vi.fn<FileLinkPort["perform"]>(async (instance, path, intent) => {
    expect(instance).toBe("i1");
    if (path === "/message-time/./src/survey.ts") return { kind: intent === "open" ? "opened" : "revealed" };
    expect(intent).toBe("open");
    if (path === "/home/me/dev/shellboy/plan.md") return { kind: "open_failed_download", file, name: "plan.md" };
    expect(path).toBe("/missing.md");
    return { kind: "refused", reason: "missing_file" };
  });
  const pathButton = (path: string) => host.querySelector<HTMLButtonElement>(`button[title="${path}"]`)!;
  const reveal = () => [...host.querySelectorAll("button")].find(button => button.textContent === f.model.t.peek()("fileLink.showInFolder"));
  const outcome = () => host.querySelector("[data-file-outcome]")?.getAttribute("data-file-outcome");
  const click = (button: HTMLButtonElement) => act(async () => button.click());
  try {
    act(() => render(<ConversationFileFeedback model={f.model} port={{ perform, save }}>
      <CurrentSavedView fixture={f} />
    </ConversationFileFeedback>, host));
    await act(() => vi.dynamicImportSettled());
    expect(host.querySelector("img[alt=Preview]")).toBeNull();
    expect(reveal()).toBeUndefined();
    expect(perform).not.toHaveBeenCalled();
    await click(pathButton("/message-time/./src/survey.ts"));
    expect(outcome()).toBe("opened");
    await click(reveal()!);
    expect(outcome()).toBe("revealed");
    await click(pathButton("/home/me/dev/shellboy/plan.md"));
    expect(save).toHaveBeenCalledWith(file, "plan.md");
    expect(outcome()).toBe("open_failed_download");
    expect(host.querySelector("[data-file-outcome]")?.textContent).toContain("/home/me/dev/shellboy/plan.md");
    expect(host.querySelectorAll("[data-file-outcome]")).toHaveLength(1);
    await click(pathButton("/missing.md"));
    expect(pathButton("/missing.md").parentElement?.querySelector("[role=alert]")?.textContent?.trim()).toBe(f.model.t.peek()("fileLink.missing_file"));
    expect(outcome()).toBe("open_failed_download");
  } finally {
    act(() => render(null, host));
    host.remove();
    f.model.dispose();
    f.data.stop();
  }
});
