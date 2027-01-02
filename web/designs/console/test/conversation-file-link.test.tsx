// @vitest-environment happy-dom
import { screenData } from "./fixtures/screen-data";
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ShownFiles } from "../../../data/src";
import type { OwnerState, ThreadDetails } from "../../../data/src";
import { translator } from "../../../ui-core/src";
import { render } from "../../../test/mounted-render";
import { bindFileLink, ConversationFileFeedback, ConversationFileLinks, type FileLinkPort } from "../screens/ConversationFileLink";
import { Markdown } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";

const details: ThreadDetails = { thread_id: "lead", title: "Lead", cwd: "/current", connection: "c", model: "m", shells_count: 0 };

it("binds saved cwd before exact selected-Thread fallback and discloses the admitted path", () => {
  const href = "src/survey.ts#L7";
  const saved = bindFileLink(href, { cwd: "/message-time" }, "lead", details, "owner");
  expect(saved.path).toBe("/message-time/src/survey.ts");
  expect(saved.target?.instance).toBe("owner");
  expect(saved.target?.path).toBe(saved.path);
  const legacy = bindFileLink(href, {}, "lead", details, "owner");
  expect(legacy.path).toBe("/current/src/survey.ts");
  expect(legacy.target?.path).toBe(legacy.path);
  expect(bindFileLink(href, {}, "other", details, "owner").target).toBeUndefined();
  expect(bindFileLink("/plan.md", {}, "other", details, null).path).toBe("/plan.md");
});

function mountLinks(perform: FileLinkPort["perform"], save: FileLinkPort["save"] = vi.fn()) {
  const host = document.body.appendChild(document.createElement("div"));
  const model = {
    t: signal(translator("en")), selectedId: signal("lead"), details: signal<ThreadDetails | undefined>(details),
    connection: signal("connected" as const),
    data: screenData({ shownFiles: new ShownFiles(), revealPlatform: signal(undefined), sidebarOwner: signal("owner"), connectionGeneration: signal(1), pathBrowse: signal(undefined), owner: signal<OwnerState>({ state: "connected", info: { instance_id: "owner", protocol_version: 95, capabilities: [] } }) }),
  };
  const port = { perform, save };
  const scope = { threadId: "lead", longReader: signal(undefined), capture: (current: () => boolean) => current };
  const show = (plan: boolean) => act(() => render(<ConversationFileFeedback model={model} scope={scope} port={port}>
    <button type="button">Other action</button>
    <aside aria-label="Side panel"><button type="button">Panel action</button></aside>
    <ConversationFileLinks model={model} scope={scope} node={{ cwd: "/saved" }}>
      <Markdown text={plan ? "[Plan](plan.md) [Other](other.md)" : "[Other](other.md)"} copyLabel="Copy" copiedLabel="Copied" renderer={createRenderer} />
    </ConversationFileLinks>
  </ConversationFileFeedback>, host));
  const t = model.t.peek();
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => (node.getAttribute("aria-label") ?? node.textContent) === name);
  const click = (node?: HTMLButtonElement) => act(async () => { expect(node).toBeDefined(); node!.click(); });
  const escape = (node: HTMLElement, isComposing = false) => act(async () => {
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing }));
  });
  show(true);
  return { host, show, button, click, escape, t, status: () => host.querySelector('[role="status"]')?.textContent,
    dispose() { act(() => render(null, host)); host.remove(); } };
}

it("opens and reveals from separate actions without a success notice", async () => {
  const perform = vi.fn<FileLinkPort["perform"]>(async (_owner, _path, intent) => ({ kind: intent === "open" ? "opened" : "revealed" }));
  const f = mountLinks(perform);
  try {
    await f.click(f.button("Plan"));
    expect(f.status()).toBe("");
    await f.click(f.button(f.t("fileLink.showInFolder")));
    expect(perform.mock.calls.map(([instance, path, intent]) => [instance, path, intent])).toEqual([
      ["owner", "/saved/plan.md", "open"], ["owner", "/saved/plan.md", "reveal"],
    ]);
    expect(f.status()).toBe("");
    expect(f.button(f.t("fileLink.dismiss"))).toBeUndefined();
  } finally { f.dispose(); }
});

it("keeps a reveal failure until dismissal or the next action, without stealing focus", async () => {
  const f = mountLinks(async (_owner, _path, intent) => intent === "reveal" ? { kind: "refused", reason: "reveal_failed" } : { kind: "opened" });
  try {
    const folder = f.button(f.t("fileLink.showInFolder"))!;
    await f.click(folder);
    expect(f.status()).toContain(f.t("fileLink.reveal_failed"));
    expect(f.status()).toContain("/saved/plan.md");
    folder.focus();
    await f.escape(folder, true);
    expect(f.button(f.t("fileLink.dismiss"))).toBeDefined();
    await f.escape(folder);
    expect(f.status()).toBe("");
    expect(document.activeElement).toBe(folder);
    await f.click(folder);
    const close = f.button(f.t("fileLink.dismiss"))!;
    close.focus();
    await f.click(close);
    expect(f.status()).toBe("");
    expect(document.activeElement).toBe(folder);
    await f.click(folder);
    await f.click(f.button("Other"));
    expect(f.status()).toBe("");
  } finally { f.dispose(); }
});

it("dismisses the notice with Escape on the focused link", async () => {
  const f = mountLinks(async (_owner, _path, intent) => intent === "reveal" ? { kind: "refused", reason: "reveal_failed" } : { kind: "opened" });
  try {
    await f.click(f.button(f.t("fileLink.showInFolder")));
    const link = f.button("Plan")!;
    link.focus();
    await f.escape(link);
    expect(f.status()).toBe("");
  } finally { f.dispose(); }
});

it("leaves the notice when Escape comes from focus outside the file action", async () => {
  const f = mountLinks(async () => ({ kind: "refused", reason: "reveal_failed" }));
  try {
    await f.click(f.button(f.t("fileLink.showInFolder")));
    for (const name of ["Other action", "Panel action"]) {
      const outside = f.button(name)!;
      outside.focus();
      await f.escape(outside);
      expect(f.status()).toContain(f.t("fileLink.reveal_failed"));
    }
    const close = f.button(f.t("fileLink.dismiss"))!;
    close.focus();
    await f.escape(close);
    expect(f.status()).toBe("");
  } finally { f.dispose(); }
});

it("admits another reveal while the previous one is pending and shows only the latest failure", async () => {
  type Result = Awaited<ReturnType<FileLinkPort["perform"]>>;
  const pending = new Map<string, { reply: Promise<Result>; finish: (result: Result) => void }>();
  const f = mountLinks((_owner, path) => {
    let finish!: (result: Result) => void;
    const reply = new Promise<Result>(resolve => { finish = resolve; });
    pending.set(path, { reply, finish });
    return reply;
  });
  const refuse = (path: string) => act(async () => {
    const request = pending.get(path);
    expect(request).toBeDefined();
    request!.finish({ kind: "refused", reason: "reveal_failed" });
    await request!.reply;
  });
  try {
    const folders = [...f.host.querySelectorAll<HTMLButtonElement>('button[aria-label]')].filter(button => button.getAttribute("aria-label") === f.t("fileLink.showInFolder"));
    await f.click(folders[0]);
    await f.click(folders[1]);
    await refuse("/saved/other.md");
    expect(f.status()).toContain("/saved/other.md");
    await refuse("/saved/plan.md");
    expect(f.status()).toContain("/saved/other.md");
  } finally { f.dispose(); }
});

it.each([false, true])("settles a detached reveal failure without moving focus (new action: %s)", async intervenes => {
  let finish!: (result: Awaited<ReturnType<FileLinkPort["perform"]>>) => void;
  const pending = new Promise<Awaited<ReturnType<FileLinkPort["perform"]>>>(resolve => { finish = resolve; });
  const f = mountLinks(async (_owner, _path, intent) => intent === "reveal" ? pending : { kind: "opened" });
  try {
    await f.click(f.button(f.t("fileLink.showInFolder")));
    f.show(false);
    expect(f.button("Plan")).toBeUndefined();
    const other = f.button("Other action")!;
    other.focus();
    if (intervenes) await f.click(f.button("Other"));
    await act(async () => { finish({ kind: "refused", reason: "reveal_failed" }); await pending; });
    if (intervenes) expect(f.status()).toBe("");
    else expect(f.status()).toContain("/saved/plan.md");
    expect(document.activeElement).toBe(other);
  } finally { f.dispose(); }
});

it("keeps an open refusal inline but reports a failed native open with its download fallback", async () => {
  const save = vi.fn<FileLinkPort["save"]>();
  const file = new Blob(["plan"]);
  const f = mountLinks(async (_owner, path) => path.endsWith("/plan.md")
    ? { kind: "refused", reason: "native_completion_unconfirmed" }
    : { kind: "open_failed_download", file, name: "other.md" }, save);
  try {
    await f.click(f.button("Plan"));
    expect(f.host.querySelector('[role="alert"]')?.textContent).toContain(f.t("fileLink.native_completion_unconfirmed"));
    expect(f.status()).toBe("");
    expect(save).not.toHaveBeenCalled();
    await f.click(f.button("Other"));
    expect(save).toHaveBeenCalledWith(file, "other.md");
    expect(f.status()).toContain(f.t("fileLink.open_failed_download"));
  } finally { f.dispose(); }
});
