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
  expect(saved.target).toEqual({ instance: "owner", path: saved.path, intent: "open" });
  const legacy = bindFileLink(href, {}, "lead", details, "owner");
  expect(legacy.path).toBe("/current/src/survey.ts");
  expect(legacy.target?.path).toBe(legacy.path);
  expect(bindFileLink(href, {}, "other", details, "owner")).toEqual({ path: undefined, target: undefined });
  expect(bindFileLink("/plan.md", {}, "other", details, null)).toEqual({ path: "/plan.md", target: undefined });
});

it("turns accepted bridge results into exact reveal, download or refusal feedback", () => {
  const target = { instance: "owner", path: "/plan.md", intent: "open" } as const;
  const file = new Blob(["plan"]);
  expect(fileLinkFeedback(target, { kind: "opened" })).toEqual({
    kind: "success", outcome: "opened", path: target.path, reveal: { ...target, intent: "reveal" }, download: undefined,
  });
  expect(fileLinkFeedback(target, { kind: "open_failed_download", file, name: "plan.md" })).toEqual({
    kind: "success", outcome: "open_failed_download", path: target.path, reveal: undefined, download: { file, name: "plan.md" },
  });
  expect(fileLinkFeedback(target, { kind: "refused", reason: "native_completion_unconfirmed" })).toEqual({
    kind: "refusal", reason: "native_completion_unconfirmed",
  });
});

it("shows reveal only on the current open notice and leaves a refusal beside its link", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const model = {
    t: signal(translator("en")), selectedId: signal("lead"), details: signal<ThreadDetails | undefined>(details),
    data: { owner: signal<OwnerState>({ state: "connected", info: { instance_id: "owner", protocol_version: 95, capabilities: [] } }) },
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
    expect(firstReveal?.parentElement).toBe(status().parentElement);
    await click(firstReveal);
    expect(reveal()).toBeUndefined();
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
