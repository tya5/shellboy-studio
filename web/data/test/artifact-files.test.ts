import { expect, it, vi } from "vitest";
import { ShellboyData } from "../src";
import { RetainedBudget } from "../src/retained-budget";
import { FakeTransport } from "./harness";

function fixture(request: typeof fetch) {
  const ownerContext = { endpoint: "ws://local.example/ws" };
  const data = new ShellboyData({ ownerContext, pageFiles: { request, download() { throw new Error("Unexpected download"); } }, retainedBudget: new RetainedBudget(), connect: () => new FakeTransport() });
  const local = data.threadContext("same");
  const target = { thread: { ...local, owner: { ...ownerContext } }, artifact_id: "artifact", version: 1 };
  return { files: data.artifactFiles, target, signal: new AbortController().signal };
}

it.each(["preview", "open"] as const)("refuses a foreign artifact %s without calling the content endpoint", async action => {
  const fetch = vi.fn(async () => new Response(null, { status: 200 }));
  const { files, target, signal } = fixture(fetch);
  await expect(files.artifactContent(target, action, signal)).rejects.toThrow(/different owner/);
  expect(fetch).not.toHaveBeenCalled();
});

it("refuses to reveal a foreign artifact without calling the reveal endpoint", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 204 }));
  const { files, target, signal } = fixture(fetch);
  await expect(files.revealArtifact(target, signal)).resolves.toBe("not_local");
  expect(fetch).not.toHaveBeenCalled();
});
