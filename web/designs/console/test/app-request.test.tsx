// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { AppRequest } from "../system/components/AppRequest";

it.each([true, false])("consumes the reviewed text only when submission is accepted (%s)", async accepted => {
  const host = document.body.appendChild(document.createElement("div"));
  const send = vi.fn(async () => accepted);
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
  try {
    act(() => render(<AppRequest title="Create" requestLabel="Request" cwdLabel="Folder" reviewLabel="Review"
      previewLabel="Preview" sendLabel="Send" prompt="Instructions" busy={false} disabled={false}
      blockedReason="Unavailable" requestReason="Enter request" folderReason="Choose folder"
      folders={[]} defaultCwd="/work" templates={[]} templatesLabel="Templates" filterLabel="Filter"
      listLabel="Folder list" manualLabel="Manual" initialDraft="Make a board" onSend={send} />, host));
    act(() => button("Review")!.click());
    await act(async () => { button("Send")!.click(); });
    expect(send.mock.calls).toEqual([["Instructions\n\nMake a board", "/work"]]);
    expect(host.querySelector("textarea")?.value).toBe(accepted ? "" : "Make a board");
    if (accepted) {
      expect(button("Send")).toBeUndefined();
      expect(button("Review")?.getAttribute("aria-disabled")).toBe("true");
    } else expect(button("Send")).toBeDefined();
  } finally { render(null, host); host.remove(); }
});
