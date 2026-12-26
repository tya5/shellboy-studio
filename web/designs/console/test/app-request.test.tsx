// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { AppRequestSettlement } from "../../../ui-core/src/app-request";
import { AppRequest } from "../system/components/AppRequest";
import { READY } from "../system/connection-status";

function mount(defaultCwd = "/work") {
  const host = document.body.appendChild(document.createElement("div"));
  let settle!: (result: AppRequestSettlement) => void;
  const send = vi.fn(() => new Promise<AppRequestSettlement>(done => { settle = done; }));
  const show = () => act(() => render(<AppRequest cancelLabel="Cancel" onCancel={() => undefined} title="Create" requestLabel="Request" cwdLabel="Folder" reviewLabel="Review"
    previewLabel="Preview" sendLabel="Send" prompt="Instructions" control={{ state: READY }}
    requestReason="Enter request" folderReason="Choose folder"
    formatAccepted={thread => `Accepted in ${thread}`} folderField={(cwd, change) => <input aria-label="Folder" value={cwd} onInput={event => change(event.currentTarget.value)} />} defaultCwd={defaultCwd}
    templates={[]} templatesLabel="Templates"
    initialDraft="Make a board" onSend={send} />, host));
  const button = (label: string) => [...host.querySelectorAll("button")].find(node => node.textContent === label);
  const input = () => host.querySelector("textarea")!;
  const close = () => act(() => render(null, host));
  const click = (label: string) => act(() => button(label)!.click());
  const submit = () => { click("Review"); click("Send"); };
  const accept = () => act(async () => settle({ kind: "accepted", thread: "original" }));
  show();
  return { host, send, show, close, input, click, submit, accept, button, settle: (value: AppRequestSettlement) => act(async () => settle(value)),
    cleanup: () => { close(); host.remove(); } };
}

it("refuses review until a working folder is entered", () => {
  const form = mount("");
  try {
    expect(form.button("Review")?.getAttribute("aria-disabled")).toBe("true");
    expect(form.host.textContent).toContain("Choose folder");
    form.click("Review");
    expect(form.button("Send")).toBeUndefined();
    expect(form.send).not.toHaveBeenCalled();
    act(() => {
      const folder = form.host.querySelector<HTMLInputElement>('input[aria-label="Folder"]')!;
      folder.value = "/work";
      folder.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(form.button("Send")).toBeUndefined();
    expect(form.send).not.toHaveBeenCalled();
    form.click("Review");
    expect(form.button("Send")).toBeDefined();
  } finally { form.cleanup(); }
});

it.each(["folder", "text"])("keeps the newer reviewed revision after a held acceptance (%s edit)", async edit => {
  const form = mount();
  try {
    form.submit();
    expect(form.send.mock.calls).toEqual([["Instructions\n\nMake a board", "/work"]]);
    if (edit === "folder") act(() => {
      const folder = form.host.querySelector<HTMLInputElement>('input[aria-label="Folder"]')!;
      folder.value = "/other";
      folder.dispatchEvent(new Event("input", { bubbles: true }));
    });
    else for (const value of ["Edit", "Make a board"]) act(() => {
      form.input().value = value;
      form.input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    form.click("Review");
    await form.accept();
    expect(form.input().value).toBe("Make a board");
    expect(form.button("Send")).toBeDefined();
    expect(form.host.querySelector('[role="status"]')?.textContent).toBe("Accepted in original");
    if (edit === "folder") expect(form.host.querySelector<HTMLInputElement>('input[aria-label="Folder"]')?.value).toBe("/other");
  } finally { form.cleanup(); }
});

it("consumes an unchanged accepted revision and never replays it into a new form", async () => {
  const form = mount();
  try {
    form.submit();
    await form.accept();
    expect(form.input().value).toBe("");
    expect(form.button("Send")).toBeUndefined();
    form.close(); form.show();
    expect(form.input().value).toBe("Make a board");
    expect(form.host.querySelector('[role="status"]')).toBeNull();
    form.submit();
    form.close(); form.show();
    await form.accept();
    expect(form.input().value).toBe("Make a board");
    expect(form.host.querySelector('[role="status"]')).toBeNull();
  } finally { form.cleanup(); }
});

it("keeps a partial submission and prevents repeating Create for the same review", async () => {
  const form = mount();
  try {
    form.submit();
    await form.settle({ kind: "partial", thread: "original", message: "Use the existing Thread original." });
    expect(form.input().value).toBe("Make a board");
    expect(form.host.querySelector('[role="alert"]')?.textContent).toBe("Use the existing Thread original.");
    expect(form.button("Send")?.getAttribute("aria-disabled")).toBe("true");
    form.click("Send");
    expect(form.send).toHaveBeenCalledTimes(1);
  } finally { form.cleanup(); }
});
