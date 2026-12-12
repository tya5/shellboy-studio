/// <reference types="node" />

import { fileURLToPath } from "node:url";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { ArtifactObservation, Cancel, childPageKey, ReplyPages, ShellboyData } from "../src";
import { ownsThread } from "../src/owner-context";
import { PageRun } from "../src/page-run";
import { RetainedBudget } from "../src/retained-budget";
import { signalArrival } from "../../test-support/signal-arrival";
import { connectedWithHistory, FakeTransport, summary } from "./harness";

// Discover both direct and nested ThreadContext parameters, including re-exports
// and adapters in modules that aren't re-exported by the data barrel.
function exportedThreadAdapters(): string[] {
  const root = fileURLToPath(new URL("../src/", import.meta.url)).replaceAll("\\", "/");
  const files = ts.sys.readDirectory(root, [".ts"]);
  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, types: [], skipLibCheck: true, strict: true,
  });
  const checker = program.getTypeChecker();
  const carriesThread = (type: ts.Type, visited = new Set<ts.Type>()): boolean => {
    if (visited.has(type)) return false;
    visited.add(type);
    // A returned read receipt and a bound service are not input scopes.
    if (type.aliasSymbol?.name === "ThreadReadProvenance" || ((type.getSymbol()?.flags ?? 0) & ts.SymbolFlags.Class) !== 0) return false;
    if (type.isUnionOrIntersection()) return type.types.some(part => carriesThread(part, visited));
    if (type.getSymbol()?.name === "ThreadContext") return true;
    if (!(type.flags & ts.TypeFlags.Object) || type.getCallSignatures().length) return false;
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      const element = type.getNumberIndexType();
      return !!element && carriesThread(element, visited);
    }
    return type.getProperties().some(p => {
      const declaration = p.valueDeclaration ?? p.declarations?.[0];
      return declaration?.getSourceFile().fileName.startsWith(root) === true &&
        carriesThread(checker.getTypeOfSymbolAtLocation(p, declaration), visited);
    });
  };
  const found = new Set<string>();
  const inspect = (name: string, signatures: readonly ts.Signature[]) => {
    if (signatures.some(sig => sig.getParameters().some(param => {
      const declaration = param.valueDeclaration;
      return declaration && carriesThread(checker.getTypeOfSymbolAtLocation(param, declaration));
    }))) found.add(name);
  };
  for (const file of files) {
    const source = program.getSourceFile(file)!;
    const module = checker.getSymbolAtLocation(source);
    if (!module) continue;
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported;
      const declaration = symbol.valueDeclaration;
      if (!declaration?.getSourceFile().fileName.startsWith(root)) continue;
      const value = checker.getTypeOfSymbolAtLocation(symbol, declaration);
      inspect(exported.name, value.getCallSignatures());
      inspect(`${exported.name}.constructor`, value.getConstructSignatures());
      if (!(symbol.flags & ts.SymbolFlags.Class)) {
        if (ts.isVariableDeclaration(declaration)) {
          for (const member of value.getProperties()) {
            const field = member.valueDeclaration;
            if (field && (ts.isPropertyAssignment(field) || ts.isMethodDeclaration(field))) {
              inspect(`${exported.name}.${member.name}`, checker.getTypeOfSymbolAtLocation(member, field).getCallSignatures());
            }
          }
        }
        continue;
      }
      const instance = checker.getDeclaredTypeOfSymbol(symbol);
      for (const [prefix, type] of [[`${exported.name}.`, instance], [`${exported.name}.static.`, value]] as const) {
        for (const member of type.getProperties()) {
          const memberDeclaration = member.valueDeclaration;
          if (!memberDeclaration || ts.getCombinedModifierFlags(memberDeclaration) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue;
          inspect(prefix + member.name, checker.getTypeOfSymbolAtLocation(member, memberDeclaration).getCallSignatures());
        }
      }
    }
  }
  return [...found].sort();
}

it("every exported Thread adapter rejects a colliding foreign scope before dispatch", async () => {
  const t = new FakeTransport();
  const ownerContext = { endpoint: "ws://local.example/ws" };
  const data = new ShellboyData({ ownerContext, connect: () => t, retainedBudget: new RetainedBudget() });
  // Even the endpoint string is identical: the store binding is object identity.
  const thread = { owner: { ...ownerContext }, threadId: data.threadContext("same").threadId };
  const ops = data.operations;
  const artifacts = new ArtifactObservation(data);
  const replies = new ReplyPages(data);
  const pages = new PageRun<string>(data, id => id, "Unexpected continuation");
  const cancel = new Cancel();
  const signal = new AbortController().signal;
  const target = { thread, artifact_id: "artifact", version: 1 };
  const exportTarget = { thread, instance: "i1", epoch: "epoch" };
  const fetch = vi.fn(async () => new Response(null, { status: 204 }));
  const download = vi.fn();
  const pick = vi.fn(async () => { throw new Error("Unexpected picker"); });
  const load = vi.fn(async () => { throw new Error("Unexpected page load"); });
  const nextOrdinal = vi.fn(() => 0);
  const readRefusal = async (out: unknown) => expect(await out).toMatchObject({ ok: false, error: { kind: "not_applied" } });
  const cases: Record<string, () => unknown> = {
    "Operations.definitions": () => readRefusal(ops.definitions("schedule", thread)),
    "Operations.childList": () => readRefusal(ops.childList(thread, {})),
    "Operations.childCount": () => readRefusal(ops.childCount(thread, "exclude", undefined, {})),
    "Operations.threadSize": async () => {
      const size = ops.threadSize(thread, "i1", "epoch", cancel);
      await readRefusal(size.promise);
      expect(size.stop()).toBeUndefined();
    },
    "Operations.previewThreadTrim": () => readRefusal(ops.previewThreadTrim(thread, "i1", cancel)),
    "Operations.attachmentList": () => readRefusal(ops.attachmentList(thread)),
    "Operations.contextList": () => readRefusal(ops.contextList(thread, undefined, {})),
    "Operations.artifactList": () => readRefusal(ops.artifactList(thread)),
    "Operations.artifactHistory": () => readRefusal(ops.artifactHistory(thread, "artifact")),
    "Operations.artifactVersion": () => readRefusal(ops.artifactVersion(thread, "artifact", 1)),
    "Operations.threadGet": () => readRefusal(ops.threadGet(thread)),
    "Operations.instructionPage": () => readRefusal(ops.instructionPage(thread, "/AGENTS.md", "i1", undefined, cancel)),
    "Operations.layerFilePage": () => readRefusal(ops.layerFilePage(thread, { id: "agents", owner: "thread", source: { kind: "file", path: "/AGENTS.md" }, readOnly: true, launch: false, enabled: true }, "i1", undefined, cancel)),
    "Operations.instructionLayers": () => readRefusal(ops.instructionLayers(thread, undefined, {})),
    "Operations.historyWindow": () => readRefusal(ops.historyWindow(thread, { before: 0, after: 0 })),
    "Operations.historyGet": () => readRefusal(ops.historyGet(thread, { node_id: "node" })),
    "Operations.shellList": () => readRefusal(ops.shellList(thread, {})),
    "Operations.shellPlacement": () => readRefusal(ops.shellPlacement(thread, "execution")),
    "Operations.shellCommand": () => readRefusal(ops.shellCommand(thread, "execution")),
    "Operations.shellRead": () => readRefusal(ops.shellRead(thread, { execution_id: "execution" })),
    "Operations.usageGet": () => readRefusal(ops.usageGet(thread, {})),
    "Operations.compactList": () => readRefusal(ops.compactList(thread, { limit: 1 })),
    "Operations.threadWork": () => readRefusal(ops.threadWork(thread)),
    "Operations.threadBranches": () => readRefusal(ops.threadBranches(thread, {})),
    "Operations.threadRewindPreview": () => readRefusal(ops.threadRewindPreview(thread, { node_id: "node" })),
    "Operations.appsList": () => readRefusal(ops.appsList(thread)),
    "Operations.messageReceipt": () => readRefusal(ops.messageReceipt(thread, "message")),
    "Operations.messageGet": () => readRefusal(ops.messageGet("message", thread)),
    "Operations.askReplyBody": () => readRefusal(ops.askReplyBody(thread, "node", "i1", cancel)),
    "Operations.messageList": () => readRefusal(ops.messageList({ thread, side: "owed_by" })),
    "Operations.threadDeletePreview": () => readRefusal(ops.threadDeletePreview(thread)),
    "ShellboyData.openThread": () => readRefusal(data.openThread(thread, nextOrdinal)),
    "ShellboyData.trackChildTotals": () => expect(() => data.trackChildTotals(thread, "exclude")).toThrow(/owner/),
    "ShellboyData.trackParentChildren": () => expect(() => data.trackParentChildren(thread, "exclude")).toThrow(/owner/),
    "ShellboyData.loadMoreParentChildren": () => expect(data.loadMoreParentChildren(thread, "exclude")).resolves.toBeUndefined(),
    "PageRun.observe": () => expect(() => pages.observe(thread, load)).toThrow(/owner/),
    "ReplyPages.observe": () => expect(() => replies.observe(thread)).toThrow(/owner/),
    "ArtifactObservation.observeList": () => expect(() => artifacts.observeList(thread)).toThrow(/owner/),
    "ArtifactObservation.observeHistory": () => expect(() => artifacts.observeHistory(thread, "artifact")).toThrow(/owner/),
    "ArtifactFiles.artifactContent": async () => {
      for (const action of ["preview", "open"] as const)
        await expect(data.artifactFiles.artifactContent(target, action, signal)).rejects.toThrow(/owner/);
    },
    "ArtifactFiles.revealArtifact": () => expect(data.artifactFiles.revealArtifact(target, signal)).resolves.toBe("not_local"),
    "ThreadExporter.exportThread": async () => {
      for (const picker of [undefined, pick])
        await expect(data.threadExporter.exportThread(exportTarget, signal, { pick: picker, request: fetch, download })).resolves.toBe("failed");
    },
    ownsThread: () => expect(ownsThread(ownerContext, thread)).toBe(false),
  };
  expect(Object.keys(cases).sort()).toEqual(exportedThreadAdapters());
  vi.stubGlobal("fetch", fetch);
  data.start();
  try {
    t.open();
    t.push({ t: "hello", bridge_version: "test", owner: connectedWithHistory });
    const localParent = data.threadContext(thread.threadId);
    const key = childPageKey(localParent.threadId, "exclude");
    const ready = signalArrival(() => data.childLists.value.get(key)?.action === "more" ? true : undefined);
    t.onCall = call => queueMicrotask(() => {
      if (call.command === "thread.list" && (call.args as { parent?: string; cursor?: string }).parent === localParent.threadId && !(call.args as { cursor?: string }).cursor) {
        t.ok(call.id, { items: [summary("child", { parent_thread_id: localParent.threadId })], next_cursor: "more" });
      } else t.ownerError(call.id, "unexpected_dispatch");
    });
    const list = data.trackThreadList();
    const child = data.trackParentChildren(localParent, "exclude");
    try { await ready.promise; } finally { ready.dispose(); }
    const before = t.sent.length;
    for (const [name, run] of Object.entries(cases)) {
      try { await run(); }
      catch (cause) { throw new Error(`${name} did not reject its foreign scope`, { cause }); }
      expect(t.sent.length, name).toBe(before);
      for (const spy of [fetch, download, pick, load, nextOrdinal]) expect(spy, name).not.toHaveBeenCalled();
    }
    child.close();
    list.close();
  } finally {
    data.stop();
    vi.unstubAllGlobals();
  }
});
