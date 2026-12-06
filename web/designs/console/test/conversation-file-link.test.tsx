// @vitest-environment happy-dom
import "@preact/signals";
import { signal } from "@preact/signals-core";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { OwnerState, ThreadDetails } from "../../../data/src";
import { translator } from "../../../ui-core/src";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "../../../test/mounted-render";
import { ConversationFileLinks } from "../screens/ConversationFileLink";
import { Markdown } from "../system/components/Message";
import { createRenderer } from "../system/components/Message/markdown";

it.each(["recorded", "legacy", "missing"] as const)("binds an explicit saved file destination to the right folder: %s", async mode => {
  const host = document.body.appendChild(document.createElement("div"));
  const model = {
    data: { owner: signal<OwnerState>({ state: "connected", info: { protocol_version: 95, instance_id: "selected", capabilities: [] } }) },
    selectedId: signal("lead"),
    details: signal<ThreadDetails | undefined>(mode === "missing" ? undefined : { thread_id: "lead", title: "Lead", cwd: "/current", connection: "c", model: "m", shells_count: 0 }),
    t: signal(translator("en")),
  };
  const fetchFile = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchFile);
  try {
    act(() => render(<ConversationFileLinks model={model} cwd={mode === "recorded" ? "/message-time" : undefined}>
      <Markdown text={'[**Source**](src/survey.ts#L7) ![Preview](src/survey.ts) `src/survey.ts`'} copyLabel="Copy" copiedLabel="Copied" renderer={createRenderer} />
    </ConversationFileLinks>, host));
    expect(host.querySelector("img, a")).toBeNull();
    const link = host.querySelector("button");
    if (mode === "missing") {
      expect(link).toBeNull();
      expect(fetchFile).not.toHaveBeenCalled();
      return;
    }
    const path = `${mode === "recorded" ? "/message-time" : "/current"}/src/survey.ts`;
    expect(link?.title).toBe(path);
    expect(link?.textContent).toBe("Source");
    expect(fetchFile).not.toHaveBeenCalled();
    fetchFile.mockImplementationOnce(async (endpoint, init) => {
      expect(endpoint).toBe("/file-link");
      expect(JSON.parse(String(init?.body))).toEqual({ instance: "selected", path, intent: "open" });
      return Response.json({ kind: "revealed" });
    });
    const status = () => host.querySelector("[role=status]")?.textContent;
    const label = model.t.peek()("fileLink.revealed");
    const published = domPublication(host, () => status() === label);
    try {
      await act(async () => link!.click());
      await published.promise;
      expect(fetchFile).toHaveBeenCalledTimes(1);
      expect(status()).toBe(label);
    } finally { published.dispose(); }
  } finally {
    act(() => render(null, host));
    host.remove();
    vi.unstubAllGlobals();
  }
});
