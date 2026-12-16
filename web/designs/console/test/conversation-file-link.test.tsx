// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { OwnerState, ThreadDetails } from "../../../data/src";
import { translator } from "../../../ui-core/src";
import { render } from "../../../test/mounted-render";
import { bindFileLink, ConversationFileFeedback, ConversationFileLinks, fileLinkFeedback, type FileLinkPort } from "../screens/ConversationFileLink";
import { Markdown } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";

const details: ThreadDetails = { thread_id: "lead", title: "Lead", cwd: "/current", connection: "c", model: "m", shells_count: 0 };

it("binds saved cwd before exact selected-Thread fallback and discloses the admitted path", () => {
  const href = "src/survey.ts#L7";
  const saved = bindFileLink(href, { cwd: "/message-time" }, "lead", details, "owner");
  expect(saved.path).toBe("/message-time/src/survey.ts");
  expect(saved.target?.instance).toBe("owner");
  expect(saved.target?.path).toBe(saved.path);
  expect(saved.target?.intent).toBe("open");
  const legacy = bindFileLink(href, {}, "lead", details, "owner");
  expect(legacy.path).toBe("/current/src/survey.ts");
  expect(legacy.target?.path).toBe(legacy.path);
  expect(bindFileLink(href, {}, "other", details, "owner").target).toBeUndefined();
  expect(bindFileLink("/plan.md", {}, "other", details, null).path).toBe("/plan.md");
});

it("turns accepted bridge results into exact reveal, download or refusal feedback", () => {
  const target = { instance: "owner", path: "/plan.md", intent: "open" } as const;
  const file = new Blob(["plan"]);
  const opened = fileLinkFeedback(target, { kind: "opened" });
  if (opened.kind !== "success") throw new Error("Expected an accepted open");
  expect(opened.outcome).toBe("opened");
  expect(opened.reveal?.intent).toBe("reveal");
  expect(opened.reveal?.path).toBe(target.path);
  const download = fileLinkFeedback(target, { kind: "open_failed_download", file, name: "plan.md" });
  if (download.kind !== "success") throw new Error("Expected a fallback download");
  expect(download.outcome).toBe("open_failed_download");
  expect(download.download?.file).toBe(file);
  const refusal = fileLinkFeedback(target, { kind: "refused", reason: "native_completion_unconfirmed" });
  if (refusal.kind !== "refusal") throw new Error("Unconfirmed open must not download");
  expect(refusal.reason).toBe("native_completion_unconfirmed");
});

it("shows reveal only on the current open notice and leaves a refusal beside its link", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const model = {
    t: signal(translator("en")), selectedId: signal("lead"), details: signal<ThreadDetails | undefined>(details),
    connection: signal("connected" as const), longReader: signal(undefined), handle: signal(undefined),
    data: { sidebarOwner: signal("owner"), connectionGeneration: signal(1), pathBrowse: signal(undefined), owner: signal<OwnerState>({ state: "connected", info: { instance_id: "owner", protocol_version: 95, capabilities: [] } }) },
  };
  const perform = vi.fn<FileLinkPort["perform"]>(async (owner, path, intent) => {
    expect(owner).toBe("owner");
    if (path === "/saved/plan.md") return { kind: intent === "open" ? "opened" : "revealed" };
    expect(intent).toBe("open");
    return path === "/folder.ts" ? { kind: "revealed" } : { kind: "refused", reason: "missing_file" };
  });
  const click = (button?: HTMLButtonElement | null) => act(async () => { expect(button).toBeTruthy(); button!.click(); });
  const byTitle = (path: string) => host.querySelector<HTMLButtonElement>(`button[title="${path}"]`);
  const status = () => host.querySelector("[role=status]")!;
  const reveal = () => [...host.querySelectorAll("button")].find(button => button.textContent === model.t.peek()("fileLink.showInFolder"));
  try {
    act(() => render(<ConversationFileFeedback model={model} port={{ perform, save: vi.fn() }}>
      <ConversationFileLinks model={model} node={{ cwd: "/saved" }}>
        <Markdown text="[Plan](plan.md) [Folder](/folder.ts) [Missing](/missing.md)" copyLabel="Copy" copiedLabel="Copied" renderer={createRenderer} />
      </ConversationFileLinks>
    </ConversationFileFeedback>, host));
    expect(reveal()).toBeUndefined();
    await click(byTitle("/saved/plan.md"));
    expect(status().textContent).toContain("/saved/plan.md");
    const firstReveal = reveal();
    expect(firstReveal).toBeDefined();
    firstReveal!.focus();
    await click(firstReveal);
    expect(reveal()).toBeUndefined();
    expect(document.activeElement).toBe(status());
    await click(byTitle("/saved/plan.md"));
    await click(byTitle("/folder.ts"));
    expect(reveal()).toBeUndefined();
    expect(status().textContent).toContain("/folder.ts");
    await click(byTitle("/missing.md"));
    expect(byTitle("/missing.md")?.parentElement?.querySelector("[role=alert]")?.textContent).toContain(model.t.peek()("fileLink.missing_file"));
    expect(status().textContent).toContain("/folder.ts");
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});


it.each(["refusal", "focus elsewhere"] as const)("settles reveal after its origin retires: %s", async mode => {
  const host = document.body.appendChild(document.createElement("div"));
  const model = {
    t: signal(translator("en")), selectedId: signal("lead"), details: signal<ThreadDetails | undefined>(details),
    connection: signal("connected" as const), longReader: signal(undefined), handle: signal(undefined),
    data: { sidebarOwner: signal("owner"), connectionGeneration: signal(1), pathBrowse: signal(undefined), owner: signal<OwnerState>({ state: "connected", info: { instance_id: "owner", protocol_version: 95, capabilities: [] } }) },
  };
  let finish!: (result: Awaited<ReturnType<FileLinkPort["perform"]>>) => void;
  const pending = new Promise<Awaited<ReturnType<FileLinkPort["perform"]>>>(resolve => { finish = resolve; });
  const perform: FileLinkPort["perform"] = (instance, path, intent) => {
    expect(instance).toBe("owner");
    expect(path).toBe("/plan.md");
    return intent === "open" ? Promise.resolve({ kind: "opened" }) : pending;
  };
  const port = { perform, save: vi.fn() };
  const show = (showOrigin: boolean) => render(<ConversationFileFeedback model={model} port={port}>
    <button type="button">Other action</button>
    {showOrigin ? <ConversationFileLinks model={model} node={{}}><Markdown text="[Plan](/plan.md)"
      copyLabel="Copy" copiedLabel="Copied" renderer={createRenderer} /></ConversationFileLinks> : null}
  </ConversationFileFeedback>, host);
  const find = (title: string) => [...host.querySelectorAll("button")].find(button => button.textContent === title)!;
  const t = model.t.peek();
  try {
    act(() => show(true));
    await act(async () => find("Plan").click());
    const action = find(t("fileLink.showInFolder"));
    action.focus();
    act(() => action.click());
    act(() => show(false));
    expect(find("Plan")).toBeUndefined();
    const other = find("Other action");
    if (mode === "focus elsewhere") other.focus();
    await act(async () => {
      finish(mode === "refusal" ? { kind: "refused", reason: "reveal_failed" } : { kind: "revealed" });
      await pending;
    });
    const status = host.querySelector("[role=status]");
    expect(status?.textContent).toContain(t(mode === "refusal" ? "fileLink.reveal_failed" : "fileLink.revealed"));
    expect(status?.textContent).toContain("/plan.md");
    if (mode === "focus elsewhere") {
      expect(document.activeElement).toBe(other);
      expect(find(t("fileLink.showInFolder"))).toBeUndefined();
    }
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});
