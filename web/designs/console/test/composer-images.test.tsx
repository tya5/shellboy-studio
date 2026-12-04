// @vitest-environment happy-dom
import "@preact/signals";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { ConversationComposer } from "../screens/ConversationComposer";
import { fixtureModel, settle } from "../../../ui-core/test/fixture";

it.each(["refused", "lost"] as const)("keeps the exact draft across navigation after an Add is %s", async failure => {
  const { model, data, t, db } = await fixtureModel({ route: "conversation", threadId: "lead", desktop: true });
  const host = document.createElement("div");
  document.body.append(host);
  const logs: string[] = [];
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/composer-image-limits/")) return Response.json({ file: 1024, request: 4096 });
    const name = (init.body as File).name;
    logs.push(name); urls.push(url);
    if (logs.length === 2) {
      if (failure === "lost") throw Error("reply lost");
      return Response.json({ status: "refused", reason: "Core refused this image" });
    }
    return Response.json({ status: "accepted" });
  });
  const mount = () => act(() => render(<ConversationComposer model={model} allowImages />, host));
  const unmount = () => act(() => render(null, host));
  const button = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const send = () => button("Send");
  const box = () => host.querySelector("textarea")!;
  try {
    mount();
    await act(async () => {
      const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
      Object.defineProperty(input, "files", { value: ["first.png", "second.png", "third.png", "remove.png"].map(name => new File(["bytes"], name, { type: "image/png" })) });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      box().value = "Keep this text"; box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.querySelectorAll(".image-thumbnail")).toHaveLength(4));
    act(() => { const remove = button("Remove remove.png"); remove.focus(); remove.click(); });
    expect(document.activeElement).toBe(button("Remove third.png"));
    expect(host.textContent).not.toContain("first.png");
    await act(async () => send().click());
    await vi.waitFor(() => expect(host.textContent).toContain(failure === "lost" ? "Unconfirmed" : "Core refused this image"));
    expect(logs).toEqual(["first.png", "second.png"]);
    expect(t.calls("message.send")).toHaveLength(0);
    unmount();
    act(() => model.applyRoute({ view: "conversation", threadId: "child" }));
    mount();
    expect(box().value).toBe("");
    expect(host.querySelectorAll(".image-thumbnail")).toHaveLength(0);
    unmount();
    act(() => model.applyRoute({ view: "conversation", threadId: "lead" }));
    mount();
    await act(async () => { await settle(t, db); });
    expect(box().value).toBe("Keep this text");
    expect(host.textContent).toContain("Attached");
    expect(host.textContent).toContain("Not processed");
    expect(button("Remove first.png")).toBeNull();
    if (failure === "lost") {
      expect(send().disabled).toBe(true);
      expect(button("Remove second.png")).toBeNull();
      expect(logs).toEqual(["first.png", "second.png"]);
    } else {
      expect(send().disabled).toBe(false);
      await act(async () => send().click());
      await vi.waitFor(() => expect(t.calls("message.send")).toHaveLength(1));
      expect(logs).toEqual(["first.png", "second.png", "second.png", "third.png"]);
      expect(t.calls("message.send")[0]).toMatchObject({ selected_instance: "i1", args: { thread_id: "lead", text: "Keep this text", deliver: "next" } });
    }
    expect(urls.every(url => url === "/composer-images/i1/lead")).toBe(true);
  } finally { unmount(); host.remove(); model.dispose(); data.stop(); vi.unstubAllGlobals(); }
});
