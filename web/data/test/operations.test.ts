import { fixtureSource, fixtureReadSession, fixtureThread } from "./read-session";
import { describe, expect, it } from "vitest";
import { Link } from "../src/link";
import { Cancel, memoryReadIssue, Operations, type ArchiveResult, type ListQuery } from "../src/operations";
import { details, FakeTransport, FakeOwnerDb, flush, summary } from "./harness";

function setup() {
  const t = new FakeTransport();
  const link = new Link(t);
  link.start();
  t.open();
  let n = 0, receipt = 0;
  const mutations = new Set(["config.set", "credentials.set", "credentials.clear", "layer.remove", "layer.update", "message.send", "message.reply", "message.cancel", "owner.shutdown", "run.retry", "run.stop", "schedule.enable", "schedule.disable", "schedule.remove", "service.start", "service.stop", "shell.background", "shell.stop", "thread.archive", "thread.create", "thread.delete", "thread.delete_set", "thread.fork", "thread.rewind", "thread.set", "thread.tag", "thread.unarchive", "turn.interrupt"]);
  t.onCall = call => { if (mutations.has(call.command) && call.operation_id === undefined) t.announce(call.id, `i1:fixture-${++receipt}`); };
  return { t, ops: new Operations(link, () => `uuid-${++n}`, () => true, undefined, fixtureReadSession) };
}

describe("Operations", () => {
  it("dispatches only the count query and rejects non-count envelopes", async () => {
    const { t, ops } = setup();
    for (const [state, result, expected] of [
      [undefined, { items: [], total: 2 }, { ok: true, value: 2 }],
      ["running", { items: [], total: 0 }, { ok: true, value: 0 }],
      [undefined, { items: [], filters: {}, limit: 50 }, { ok: false, error: { kind: "invalid_response" } }],
      ["running", { items: [summary("child")], total: 1 }, { ok: false, error: { kind: "invalid_response" } }],
      ["running", { items: [], total: 1, next_cursor: "next" }, { ok: false, error: { kind: "invalid_response" } }],
    ] as const) {
      const sent = t.request("thread.list", () => true);
      const pending = ops.childCount(fixtureThread("parent"), "only", state, { selectedInstance: "i1" });
      const call = await sent;
      expect(call.selected_instance).toBe("i1");
      expect(call.args).toEqual({ parent: "parent", archived: "only", count_only: true, ...(state && { state }) });
      t.okRaw(call.id, result);
      await expect(pending).resolves.toMatchObject(expected);
    }
  });

  it("builds every layer update and removal from one target, naming the registration only when the row has one", async () => {
    const { t, ops } = setup();
    const saved = { id: "policy", owner: "user", registration: "R1", source: { kind: "text", text: "x" }, readOnly: false, launch: false, enabled: true } as const;
    const project = { id: "agents", owner: "user", thread: "t", source: { kind: "file", path: "/work/AGENTS.md" }, readOnly: true, launch: false, enabled: true } as const;
    const dispatch = { selectedInstance: "i1", canSend: () => true, onSent() {} };
    for (const [change, command, args] of [
      [{ kind: "toggle", row: saved, enabled: false }, "layer.update", { id: "policy", owner: "user", registration_id: "R1", enabled: false }],
      [{ kind: "edit", row: saved, source: { kind: "text", text: "y" } }, "layer.update", { id: "policy", owner: "user", registration_id: "R1", text: "y" }],
      [{ kind: "remove", row: saved }, "layer.remove", { id: "policy", owner: "user", registration_id: "R1" }],
      [{ kind: "toggle", row: project, enabled: false }, "layer.update", { id: "agents", owner: "user", thread_id: "t", enabled: false }],
    ] as const) {
      const sent = t.request(command, () => true);
      void ops.writeInstruction(change, dispatch);
      expect((await sent).args).toEqual(args);
    }
  });

  it.each(["io_failed", "thread_not_found"] as const)("preserves the exact selected-owner Archive refusal %s", async code => {
    const { t, ops } = setup();
    const sent = t.request("thread.archive", () => true);
    const pending = ops.threadArchive(["one"], {}, undefined, { selectedInstance: "i1", canSend: () => true, onSent() {} });
    const call = await sent;
    expect(call.selected_instance).toBe("i1");
    expect(call.args).toEqual({ thread_ids: ["one"] });
    t.ownerError(call.id, code, "Fixture refusal");
    await expect(pending).resolves.toMatchObject({ ok: false, error: { kind: "owner", code, diagnosticText: "Fixture refusal" } });
  });

  it("qualifies Trim facts and settles only the confirmed Thread and marker", async () => {
    const { t, ops } = setup();
    const marker = "b".repeat(64);
    const previewCall = t.request("thread.prune", packet => {
      const args = packet.args as { thread_id: string; dry_run?: boolean };
      return packet.selected_instance === "i1" && args.thread_id === "trim-target" && args.dry_run === true;
    });
    const pending = ops.previewThreadTrim(fixtureThread("trim-target"), "i1", new Cancel());
    const facts = { thread_id: "trim-target", before_node_id: null, dry_run: true,
      preview_marker: marker, gc_job_id: null, source_nodes: 2, source_node_ids: ["node-a", "node-b"],
      source_time_span: { first: "2026-11-01T00:00:00Z", last: "2026-11-02T00:00:00Z" }, releasable_payload_bytes: 321, replacements: { summaries: 1, spills: 1 },
      shared_replacements_kept: { summaries: 1, spills: 0 }, protected_source_nodes_kept: 3,
      spill_retrieval_lost: true };
    t.ok((await previewCall).id, facts);
    const accepted = await pending;
    expect(accepted).toMatchObject({ ok: true, value: { threadId: "trim-target", marker,
      sourceIds: ["node-a", "node-b"], logicalBytes: 321, spills: 1, protectedSources: 3, spillRetrievalLost: true } });
    if (!accepted.ok) throw new Error(accepted.error.diagnosticText);
    t.onCall = call => { if (call.command === "thread.prune") t.announce(call.id, "i1:trim"); };
    for (const [returned, valid] of [["c".repeat(64), false], [marker, true]] as const) {
      const confirmCall = t.request("thread.prune", packet => {
        const args = packet.args as { thread_id: string; preview_marker?: string };
        return packet.selected_instance === "i1" && args.thread_id === "trim-target" && args.preview_marker === marker;
      });
      const settled = ops.confirmThreadTrim(accepted.value, { selectedInstance: "i1", canSend: () => true, onSent() {} });
      t.ok((await confirmCall).id, { ...facts, dry_run: false, preview_marker: returned, gc_job_id: "gc-fixture" });
      await expect(settled).resolves.toMatchObject(valid ? { ok: true, value: { gcJobId: "gc-fixture" } } : { ok: false, error: { kind: "invalid_response" } });
    }
  });

  it.each([
    ["run", { accepted: true, state: "started" }, { accepted: true, state: "reverting", target_space: "retained" }],
    ["revert", { accepted: true, state: "reverting", target_space: "retained" }, { accepted: true, state: "running" }],
    ["cancel", { cancelled: true, source_space: "active" }, { accepted: true, state: "started" }],
  ] as const)("decodes the %s settlement and rejects an adjacent action's receipt", async (action, valid, wrong) => {
    const { t, ops } = setup();
    for (const [response, accepted] of [[valid, true], [wrong, false]] as const) {
      const call = t.request("index.shrink", packet => {
        const args = packet.args as { revert?: boolean; cancel?: boolean; requeue?: string };
        return packet.selected_instance === "i1" && args.revert === (action === "revert") && args.cancel === (action === "cancel") && args.requeue === (action === "revert" ? "paused" : undefined);
      });
      const result = ops.changeIndexShrink(action === "revert" ? { revert: "paused" } : action, { selectedInstance: "i1", canSend: () => true, onSent() {} });
      const request = await call;
      t.ok(request.id, response);
      await expect(result).resolves.toMatchObject(accepted ? { ok: true, value: { kind: action } } : { ok: false, error: { kind: "invalid_response" } });
    }
  });

  it("bounds artifact pages and rejects mismatched Thread and version identities", async () => {
    const { t, ops } = setup();
    const at = "2026-11-21T00:00:00Z";
    const identity = { artifact_id: "report", thread_id: "a", created_at: at, updated_at: at };
    const latest = { version: 2, title: "Report", uri: "/fixture/report.md", mime: "text/markdown", created_at: at };
    const row = { ...identity, latest };
    const list = ops.artifactList(fixtureThread("a"), "opaque");
    expect(t.calls()[0]).toMatchObject({ command: "artifact.list", args: { thread_id: "a", cursor: "opaque", limit: 32 } });
    expect(t.calls()[0]!.operation_id).toBeUndefined();
    t.ok(t.calls()[0]!.id, { items: [row], next_cursor: null });
    await expect(list).resolves.toEqual({ ok: true, source: { ...fixtureSource, thread: fixtureThread("a") }, ownerOperationId: "op", value: { items: [row], limit: 32, filters: { thread_id: "a" } } });
    const duplicate = ops.artifactList(fixtureThread("a"));
    t.ok(t.calls()[1]!.id, { items: [row, row] });
    await expect(duplicate).resolves.toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    const history = ops.artifactHistory(fixtureThread("a"), "report");
    t.ok(t.calls()[2]!.id, { ...row, thread_id: "b", versions: { items: [] } });
    await expect(history).resolves.toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    const selected = ops.artifactVersion(fixtureThread("a"), "report", 1);
    expect(t.calls()[3]).toMatchObject({ command: "artifact.get", args: { artifact_id: "report", version: 1 } });
    t.ok(t.calls()[3]!.id, { ...identity, version: latest });
    await expect(selected).resolves.toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });

  it("preserves encoded archive/unarchive boolean descendants without narrowing unknown replies", async () => {
    // Core #292 real-producer fixture: changed/already/not_found arrays and a boolean mode.
    for (const verb of ["archive", "unarchive"] as const) {
      for (const descendants of [false, true]) {
        const encoded = JSON.stringify({
          [verb === "archive" ? "archived" : "unarchived"]: ["synthetic-root"],
          already: [], not_found: ["synthetic-missing"], descendants,
        });
        const { t, ops } = setup();
        const pending = verb === "archive"
          ? ops.threadArchive(["synthetic-root"], { descendants })
          : ops.threadUnarchive(["synthetic-root"], { descendants });
        t.ok(t.calls()[0]!.id, JSON.parse(encoded));
        const out = await pending;
        expect(out.ok).toBe(true);
        if (out.ok) {
          const mode: boolean | undefined = out.value.descendants;
          expect(mode).toBe(descendants);
        }
      }
    }
    const known: ArchiveResult = { descendants: true };
    expect(known.descendants).toBe(true);
    // Missing is optional; malformed wire fields stay unknown at the generic decoder boundary.
    for (const raw of [{}, { descendants: null }, { descendants: "unknown" }]) {
      const { t, ops } = setup();
      const pending = ops.threadArchive(["synthetic-root"]);
      t.ok(t.calls()[0]!.id, raw);
      const out = await pending;
      expect(out.ok).toBe(true);
      if (out.ok) expect(out.value).toEqual(raw);
    }
  });

  it("thread list: sends the owner's argument names and decodes a page", async () => {
    const { t, ops } = setup();
    const p = ops.threadList({ limit: 5, archived: "only", query: "q" });
    expect(t.calls()[0]).toMatchObject({ command: "thread.list", args: { limit: 5, archived: "only", query: "q" } });
    expect(t.calls()[0]!.operation_id).toBeUndefined();
    t.ok(t.calls()[0]!.id, { items: [summary("a")], next_cursor: "c1" });
    expect(await p).toEqual({ ok: true, source: fixtureSource, ownerOperationId: "op", value: { items: [summary("a")], limit: 5, filters: {}, next_cursor: "c1" } });
  });

  it("thread list: each form Studio sends accepts the filters Core echoes for it", async () => {
    // Echoes as Core 3b7af25 (protocol 133) answers them; the exact-IDs read reflects only its IDs.
    const forms: [ListQuery, Record<string, unknown>][] = [
      [{ roots: true, order: "created", limit: 50 }, { archived: "exclude", order: "created", roots: true }],
      [{ roots: true, archived: "only", order: "created", limit: 50 }, { archived: "only", order: "created", roots: true }],
      [{ thread_ids: ["a"] }, { thread_ids: ["a"] }],
      [{ query: "q", order: "created", limit: 50 }, { archived: "exclude", order: "created", query_omitted: true }],
      [{ awaiting: "human", archived: "include", order: "created", limit: 50 }, { archived: "include", awaiting_omitted: true, order: "created" }],
      [{ tags: ["t"], cwd: "/tmp", order: "created", limit: 50 }, { archived: "exclude", cwd_omitted: true, order: "created", tags_omitted: true }],
    ];
    for (const [args, filters] of forms) {
      const { t, ops } = setup();
      const p = ops.threadList(args);
      t.okRaw(t.calls()[0]!.id, { items: [summary("a")], limit: 50, filters, read_sequence: 3 });
      expect(await p).toMatchObject({ ok: true, value: { items: [summary("a")], limit: 50, filters } });
    }
  });

  it("public history capture contains toJSON and getter failures as Outcomes", async () => {
    const { t, ops } = setup();
    const toJson = { thread_id: "a", revision: 1, total: 0, items: [] as unknown[] };
    Object.defineProperty(toJson, "toJSON", { value: () => { throw new Error("secret getter text"); } });
    const first = ops.historyWindow(fixtureThread("a"), {  });
    t.okRaw(t.calls()[0]!.id, toJson);
    await expect(first).resolves.toMatchObject({ ok: true });

    const second = ops.historyWindow(fixtureThread("a"), {  });
    const raw = { thread_id: "a", revision: 1, total: 0, items: [] as unknown[] } as { thread_id: string; revision: number; total: number; items: unknown[]; revision_text?: string };
    Object.defineProperty(raw, "revision_text", { get: () => { throw new Error("private getter text"); }, enumerable: true });
    t.okRaw(t.calls()[1]!.id, raw);
    await expect(second).resolves.toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });

  it("public history capture reads text and ordinal once and isolates caller mutation", async () => {
    const { t, ops } = setup(); let textReads = 0; let ordinalReads = 0; let externalText = "short";
    const item = { node_id: "n", kind: "assistant_response", selection: {} as { ordinal?: number }, provenance: { message: { expect_reply: false, reply_to: "prior" } }, items: [{ kind: "text", item_identity: "body", text_complete: true, text: "short" }] };
    Object.defineProperty(item.selection, "ordinal", { enumerable: true, get: () => { ordinalReads++; return 0; } });
    Object.defineProperty(item.items[0], "text", { enumerable: true, get: () => { textReads++; return textReads <= 2 ? externalText : "x".repeat(20000); }, set: (value: string) => { externalText = value; } });
    const pending = ops.historyWindow(fixtureThread("a"), {  }); t.okRaw(t.calls()[0]!.id, { thread_id: "a", revision: 1, total: 1, items: [item] });
    const out = await pending; expect(out.ok).toBe(true); expect(textReads).toBe(1); expect(ordinalReads).toBe(1);
    if (out.ok) { const result = out.value.items[0]!; expect(result.items?.[0]).toMatchObject({ text: "short" }); item.items[0]!.text = "caller mutation"; expect(result.items?.[0]).toMatchObject({ text: "short" }); expect(Object.isFrozen(result)).toBe(true); expect(Object.isFrozen(result.provenance?.message)).toBe(true); expect(() => { result.node_id = "changed"; }).toThrow(); expect(() => { if(result.provenance?.message && "reply_to" in result.provenance.message) result.provenance.message.reply_to = "changed"; }).toThrow(); }
  });

  it("public history capture rejects the first oversized value with a body-free bound error", async () => {
    const { t, ops } = setup(); let reads = 0;
    const item = { node_id: "n", kind: "assistant_response", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "body", text_complete: true, text: "short" }] };
    Object.defineProperty(item.items[0], "text", { enumerable: true, get: () => { reads++; return "x".repeat(20000); } });
    const pending = ops.historyWindow(fixtureThread("a"), {  }); t.okRaw(t.calls()[0]!.id, { thread_id: "a", revision: 1, total: 1, items: [item] });
    await expect(pending).resolves.toMatchObject({ ok: false, error: { kind: "invalid_response", diagnosticText: "invalid-input" } }); expect(reads).toBe(1);
  });

  it("public Work capture never invokes metadata toJSON", async () => {
    const { t, ops } = setup(); let calls = 0; const metadata = { value: "kept" };
    Object.defineProperty(metadata, "toJSON", { enumerable: false, get: () => { calls++; throw new Error("must not run"); } });
    const pending = ops.threadWork(fixtureThread("selected"));
    t.okRaw(t.calls("status")[0]!.id, { limit: 200, filters: { all: false, state: ["starting", "running", "stopping", "accepted", "held"], thread_id: "selected" },
      items: [{ kind: "run", id: "r", thread_id: "selected", state: "live", metadata }] });
    const out = await pending; expect(out.ok).toBe(true); expect(calls).toBe(0);
  });

  it("message.get reads held_by for the exact message in the source Thread", async () => {
    const { t, ops } = setup();
    const pending = ops.messageGet("own-1", fixtureThread("thread-1"));
    expect(t.calls()[0]).toMatchObject({ command: "message.get", args: { message_id: "own-1", source_thread_id: "thread-1" } });
    t.ok(t.calls()[0]!.id, { message_id: "own-1", thread_id: "thread-1", delivery_status: "pending", held_by: { kind: "foreground_shell", execution_id: "exec-1" } });
    await expect(pending).resolves.toMatchObject({ ok: true, value: { message_id: "own-1", thread_id: "thread-1", held_by: { kind: "foreground_shell", execution_id: "exec-1" } } });
    const mismatch = ops.messageGet("own-1", fixtureThread("thread-1"));
    t.ok(t.calls()[1]!.id, { message_id: "other", thread_id: "thread-1", delivery_status: "pending" });
    await expect(mismatch).resolves.toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });

  it("Core fixture refuses observed windows over 128 nodes", () => {
    const db = new FakeOwnerDb();
    db.history.thread = Array.from({ length: 200 }, (_, ordinal) => ({ node_id: `n${ordinal}`, selection: { ordinal } }));
    const refused = db.answer({ t: "call", id: 1, command: "history.window", args: { thread_id: "thread", before: 199, after: 0, include_observation: true } });
    expect(refused).toMatchObject({ ok: false, code: "input_limit" });
    const plain = db.answer({ t: "call", id: 2, command: "history.window", args: { thread_id: "thread", before: 199, after: 0 } });
    expect(plain.ok).toBe(true);
  });

  it("history.window fails closed when capability was not advertised", async () => {
    const t = new FakeTransport();
    const link = new Link(t);
    link.start(); t.open();
    const ops = new Operations(link, () => "unsupported-owner", undefined, undefined, fixtureReadSession);
    const result = await ops.historyWindow(fixtureThread("a"), { before: 0, after: 0 });
    expect(result).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    expect(t.calls("history.window")).toHaveLength(0);
    link.stop();
  });

  it.each([
    ["omitted", undefined, true],
    ["the Core pair shape", [{ message_id: "duty", blocking_message_id: "question" }], true],
    ["a non-array", { message_id: "duty", blocking_message_id: "question" }, false],
    ["a null entry", [null], false],
    ["a pair without its blocking ask", [{ message_id: "duty" }], false],
    ["a pair with an empty ID", [{ message_id: "", blocking_message_id: "question" }], false],
  ])("thread get decodes pending_replies.awaiting_own_ask given %s", async (_case, awaiting, ok) => {
    const { t, ops } = setup();
    const read = ops.threadGet(fixtureThread("a"));
    const pending_replies = { owed_by: { count: 1, exact: true }, asked_by: { count: 0, exact: true }, ...(awaiting !== undefined && { awaiting_own_ask: awaiting }) };
    t.ok(t.calls("thread.get")[0]!.id, details("a", { pending_replies }));
    const outcome = await read;
    if (ok) expect(outcome).toMatchObject({ ok: true, value: { pending_replies } });
    else expect(outcome).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });

  it.each([
    [{ node_id: "answer" }, true],
    [{ node_id: "answer", turn_id: "turn" }, true],
    [{ node_id: "answer", turn_id: "" }, false],
    [{ node_id: "answer", turn_id: 42 }, false],
    [{ node_id: "answer", turn_id: null }, false],
  ])("thread get validates the optional saved answer Turn ID: %j", async (last_end_message, ok) => {
    const { t, ops } = setup();
    const read = ops.threadGet(fixtureThread("a"));
    t.ok(t.calls("thread.get")[0]!.id, details("a", { last_end_message }));
    expect(await read).toMatchObject(ok
      ? { ok: true, value: { last_end_message } }
      : { ok: false, error: { kind: "invalid_response" } });
  });

  it("thread get reads the last reported selection only in Core's shape", async () => {
    const read = async (last_reported_selection: unknown) => {
      const { t, ops } = setup();
      const outcome = ops.threadGet(fixtureThread("a"));
      t.ok(t.calls("thread.get")[0]!.id, details("a", { last_reported_selection }));
      return (await outcome).ok;
    };
    for (const selection of [undefined, {}, { model: "opus", model_name: "Opus 5.5", effort: "high" }, { effort: "high" }])
      expect(await read(selection), JSON.stringify(selection)).toBe(true);
    for (const selection of [null, "opus", { model: 1 }, { model_name: "Opus 5.5" }, { model: "opus", effort: 2 }])
      expect(await read(selection), JSON.stringify(selection)).toBe(false);
  });

  it("thread get and current positional history read", async () => {
    const { t, ops } = setup();
    const g = ops.threadGet(fixtureThread("a"));
    const h = ops.historyWindow(fixtureThread("a"), { before: 0, after: 0 });
    expect(t.calls().map((c) => [c.command, c.args])).toEqual([
      ["thread.get", { thread_id: "a" }],
      ["history.window", { thread_id: "a", before: 0, after: 0 }],
    ]);
    t.ok(t.calls()[0]!.id, details("a"));
    t.ok(t.calls()[1]!.id, { thread_id: "a", revision: 1, total: 1, items: [{ node_id: "n1", selection: { ordinal: 0 } }] });
    expect(await g).toMatchObject({ ok: true, value: { thread_id: "a" } });
    expect(await h).toMatchObject({ ok: true, value: { thread_id: "a", revision: 1, total: 1, items: [{ node_id: "n1" }] } });
    expect(t.calls("history.window")).toHaveLength(1);
    expect(t.calls("history.list")).toHaveLength(0);
  });

  it("history.window accepts only the typed available or response-budget deferred states", async () => {
    const cases = [
      { node_id: "n1", selection: { ordinal: 0 }, items: [{ kind: "text", item_identity: "n1/body", text: "body", text_complete: true }] },
      { node_id: "n1", selection: { ordinal: 0 }, items: null, items_unavailable_reason: "response_budget" },
    ];
    for (const node of cases) {
      const { t, ops } = setup();
      const pending = ops.historyWindow(fixtureThread("a"), { before: 0, after: 0 });
      t.ok(t.calls()[0]!.id, { thread_id: "a", revision: 1, total: 1, items: [node] });
      expect((await pending).ok).toBe(true);
    }
    for (const reason of ["pruned", "source_budget", "opaque"] as const) {
      const { t, ops } = setup();
      const pending = ops.historyWindow(fixtureThread("a"), { before: 0, after: 0 });
      t.ok(t.calls()[0]!.id, { thread_id: "a", revision: 1, total: 1, items: [{ node_id: "n1", selection: { ordinal: 0 }, items: null, items_unavailable_reason: reason }] });
      expect((await pending).ok).toBe(false);
    }
  });

  it("owner errors carry code, message and hint", async () => {
    const { t, ops } = setup();
    const p = ops.threadGet(fixtureThread("zzz"));
    t.push({
      t: "result",
      id: t.calls()[0]!.id,
      response: { protocol_version: 5, operation_id: "o", ok: false, error: { code: "not_found", message: "no", hint: "list" } },
    });
    expect(await p).toEqual({ ok: false, source: { ...fixtureSource, thread: fixtureThread("zzz") }, ownerOperationId: "o", error: { kind: "owner", code: "not_found", diagnosticText: "no", hint: "list" } });
  });

  it("rejects undecodable results loudly instead of passing them on", async () => {
    const { t, ops } = setup();
    const a = ops.threadList();
    const b = ops.threadGet(fixtureThread("a"));
    const c = ops.runStop("r");
    t.ok(t.calls()[0]!.id, { items: [{ title: "no id" }] });
    t.ok(t.calls()[1]!.id, "string");
    t.push({ t: "result", id: t.calls()[2]!.id, response: { protocol_version: 5, operation_id: "o", ok: true } });
    for (const r of await Promise.all([a, b, c])) expect(r).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });

  it("fresh mutations omit browser IDs, preserve explicit replay IDs, and report announcements", async () => {
    const { t, ops } = setup();
    const send = ops.messageSend({ thread_id: "a", text: "hi", deliver: "complete" });
    const stop = ops.runStop("run-1");
    const retry = ops.runRetry("run-1", "mine");
    const arch = ops.threadArchive(["a", "b"], { descendants: true });
    const cmds = t.calls();
    expect(cmds.map((c) => [c.command, c.operation_id])).toEqual([
      ["message.send", undefined],
      ["run.stop", undefined],
      ["run.retry", "mine"],
      ["thread.archive", undefined],
    ]);
    expect(cmds.filter(c => c.operation_id === undefined).map(c => t.announcedIds.get(c.id))).toEqual(["i1:fixture-1", "i1:fixture-2", "i1:fixture-3"]);
    expect(cmds[0]!.args).toEqual({ thread_id: "a", text: "hi", deliver: "complete" }); // bridge sets human/sender_label
    expect(cmds[3]!.args).toEqual({ thread_ids: ["a", "b"], descendants: true });
    for (const c of cmds) t.ok(c.id, c.command === "message.send" ? {message_id:"accepted-message",thread_id:"a"} : { done: true });
    await flush();
    expect(await send).toEqual({ ok: true, ownerOperationId: "op", value: {message_id:"accepted-message",thread_id:"a"}, operationId: "i1:fixture-1" });
    expect(await retry).toMatchObject({ operationId: "mine" });
    expect(await stop).toMatchObject({ ok: true });
    expect(await arch).toMatchObject({ ok: true });
  });

  it("uses MessageAccepted for Ask results and a distinct MessageReplied rule", async () => {
    const { t, ops } = setup();
    const accepted = {
      message_id: "accepted-id", thread_id: "asking-thread", delivery_status: "held",
      assignment: "pending", expect_reply: true,
    };
    const sending = ops.messageSend({ thread_id: accepted.thread_id, text: "ask-compatible" });
    expect(t.calls()[0]).toMatchObject({ command: "message.send" });
    t.ok(t.calls()[0]!.id, accepted);
    await expect(sending).resolves.toMatchObject({ ok: true, value: accepted });

    const routed = ops.messageReply("request-id", "answer");
    expect(t.calls()[1]).toMatchObject({ command: "message.reply", args: { message_id: "request-id", text: "answer" } });
    const nested = { ...accepted, message_id: "answer-id", thread_id: "asking-thread" };
    t.ok(t.calls()[1]!.id, { message_id: "answer-id", reply_to: "request-id", delivery: nested });
    await expect(routed).resolves.toMatchObject({ ok: true, value: { message_id: "answer-id", reply_to: "request-id", delivery: nested } });

    const standalone = ops.messageReply("old-request", "standalone");
    t.ok(t.calls()[2]!.id, { message_id: "answer-standalone", reply_to: "old-request" });
    await expect(standalone).resolves.toMatchObject({ ok: true, value: { message_id: "answer-standalone", reply_to: "old-request" } });

    for (const invalid of [
      { message_id: "a" }, { message_id: "a", reply_to: "" },
      { message_id: "a", reply_to: "r", delivery: null },
      { message_id: "a", reply_to: "r", delivery: { message_id: "m" } },
    ]) {
      const bad = ops.messageReply("r", "text");
      t.ok(t.calls().at(-1)!.id, invalid);
      await expect(bad).resolves.toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    }
  });

  it("tag calls: tag edits are mutations, the name lists and filters are plain reads", async () => {
    const { t, ops } = setup();
    const tag = ops.threadTag({ thread_ids: ["a"], add: ["x"] });
    const tags = ops.threadTags({ limit: 200 });
    const cwds = ops.threadCwds({ limit: 200, cursor: "c" });
    const list = ops.threadList({ limit: 100, tags: ["x", "y"], cwd: "/w" });
    const cmds = t.calls();
    expect(cmds.map((c) => [c.command, c.operation_id])).toEqual([["thread.tag", undefined], ["thread.tags", undefined], ["thread.cwds", undefined], ["thread.list", undefined]]);
    expect(t.announcedIds.get(cmds[0]!.id)).toBe("i1:fixture-1");
    expect(cmds[0]!.args).toEqual({ thread_ids: ["a"], add: ["x"] });
    expect(cmds[3]!.args).toEqual({ limit: 100, tags: ["x", "y"], cwd: "/w" });
    t.ok(cmds[0]!.id, { changed: ["a"], unchanged: [], not_found: [], add: ["x"], remove: [] });
    t.ok(cmds[1]!.id, { items: ["x", "y"], next_cursor: "n" });
    t.ok(cmds[2]!.id, { items: 5 });
    t.ok(cmds[3]!.id, { items: [{ thread_id: "a", title: "A", state: "idle", tags: ["x", 3] }] });
    await flush();
    expect(await tag).toMatchObject({ ok: true, value: { changed: ["a"] } });
    expect(await tags).toEqual({ ok: true, source: fixtureSource, ownerOperationId: "op", value: { items: ["x", "y"], limit: 200, filters: {}, next_cursor: "n" } });
    expect(await cwds).toMatchObject({ ok: false });
    expect(await list).toMatchObject({ ok: false });
  });

  it("a known-ID lost reply stays uncertain and checks only that receipt", async () => {
    const { t, ops } = setup();
    const first = ops.messageSend({ thread_id: "a", text: "hi" });
    const call = t.calls("message.send")[0]!;
    const operationId = t.announcedIds.get(call.id)!;
    t.drop();
    const out = await first;
    expect(out).toMatchObject({ ok: false, error: { kind: "unconfirmed", operationId }, operationId });
    t.open();
    const lookup = ops.operationGet(operationId);
    expect(t.calls("operation.get")[0]).toMatchObject({ args: { operation_id: operationId } });
    t.ownerError(t.calls("operation.get")[0]!.id, "busy", "receipt unavailable");
    expect(await lookup).toMatchObject({ ok: false });
    expect(t.calls("message.send")).toHaveLength(1);
  });

  it.each([
    ["completed", { result: { thread_id: "a", message_id: "m" } }, { ok: true, value: { message_id: "m" } }],
    ["failed", { error: { code: "invalid_argument", message: "refused" } }, { ok: false, error: { kind: "not_applied", diagnosticText: "refused" } }],
  ] as const)("a receipt an earlier instance saved settles a send (%s)", async (state, outcome, expected) => {
    const { t, ops } = setup();
    const settled = ops.sendReceipt("earlier-send", "a");
    t.ok(t.calls("operation.get")[0]!.id, { operation_id: "earlier-send", instance_id: "earlier", created_at: "now", current_instance: false, state,
      outcome, result_uncertain: false, result_expired: false, replay_policy: "return_saved_outcome", targets: {} });
    expect(await settled).toMatchObject(expected);
  });

  it("operation.get looks a receipt up", async () => {
    const { t, ops } = setup();
    const p = ops.operationGet("uuid-1");
    expect(t.calls()[0]).toMatchObject({ command: "operation.get", args: { operation_id: "uuid-1" } });
    t.ok(t.calls()[0]!.id, { operation_id: "uuid-1", instance_id: "instance-1", created_at: "2026-11-25T00:00:00Z", current_instance: true, state: "completed", outcome: { message_id: "m" }, result_uncertain: false, result_expired: false, replay_policy: "return_saved_outcome", targets: { message_id: "m" } });
    expect(await p).toMatchObject({ ok: true, value: { replay_policy: "return_saved_outcome", outcome: { message_id: "m" } } });
    const nulls = ops.operationGet("uuid-4");
    t.ok(t.calls()[1]!.id, { operation_id: "uuid-4", instance_id: "i", created_at: "now", current_instance: true, state: "completed", outcome: null, result_uncertain: false, result_expired: false, replay_policy: "do_not_reexecute", targets: {}, downstream: { kind: "compact", state: "completed", ended_at: null, result_uncertain: null } });
    expect(await nulls).toMatchObject({ ok: true, value: { downstream: { kind: "compact", ended_at: null } } });
    const malformed = ops.operationGet("uuid-2");
    t.ok(t.calls()[2]!.id, { operation_id: "uuid-2", instance_id: "i", created_at: "now", current_instance: true, state: "pending", outcome: null, result_uncertain: false, result_expired: false, replay_policy: "execute_again", targets: {} });
    expect(await malformed).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    const wrongIdentity = ops.operationGet("uuid-3");
    t.ok(t.calls()[3]!.id, { operation_id: "other", instance_id: "i", created_at: "now", current_instance: true, state: "pending", outcome: null, result_uncertain: false, result_expired: false, replay_policy: "do_not_reexecute", targets: {} });
    expect(await wrongIdentity).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });
});

describe("Operations added for the presentation", () => {
  it.each(["/recorded/project", undefined])("history.read preserves the optional node cwd: %s", async cwd => {
    const { t, ops } = setup();
    const body = ops.historyGet(fixtureThread("thread"), { node_id: "n" });
    t.ok(t.calls("history.read")[0]!.id, {
      node_id: "n", kind: "assistant_response", text: "full",
      ...(cwd === undefined ? {} : { cwd }),
    });
    const result = await body;
    if (!result.ok) throw new Error(result.error.diagnosticText);
    expect(Object.hasOwn(result.value, "cwd")).toBe(cwd !== undefined);
    expect(result.value.cwd).toBe(cwd);
  });

  it("history.read, shell.list and shell.read decode what the owner returns", async () => {
    const { t, ops } = setup();
    const body = ops.historyGet(fixtureThread("thread"), { node_id: "n" });
    t.ok(t.calls("history.read")[0]!.id, { node_id: "n", kind: "user", text: "full" });
    expect(await body).toMatchObject({ ok: true, value: { text: "full" } });
    const list = ops.shellList(fixtureThread("a"), { limit: 5 });
    t.ok(t.calls("shell.list")[0]!.id, { items: [{ execution_id: "e", thread_id: "a", state: "exited", exit_code: 0 }, { execution_id: "f", thread_id: "a", state: "running", foreground: true }], next_cursor: null });
    expect(await list).toMatchObject({ ok: true, value: { items: [{ execution_id: "e" }, { execution_id: "f", foreground: true }] } });
    const read = ops.shellRead(fixtureThread("thread"), { execution_id: "e" });
    t.ok(t.calls("shell.read")[0]!.id, { execution_id: "e", text: "out", output_complete: true });
    expect(await read).toMatchObject({ ok: true, value: { text: "out" } });
  });

  it.each([[4, 7, true], [5, 7, false], [4, 8, false]])("maps only valid UTF-8 stderr boundaries (%s..%s)", async (start, end, valid) => {
    const { t, ops } = setup();
    const read = ops.shellRead(fixtureThread("thread"), { execution_id: "e", segments: true });
    t.ok(t.calls("shell.read")[0]!.id, { execution_id: "e", text: "\u{1f4a5}\u65e5", segments: [
      { stream: "stderr", start_byte: start, end_byte: end },
    ] });
    const out = await read;
    expect(out.ok && out.value.stderr).toEqual(valid ? [{ start: 2, end: 3 }] : undefined);
  });

  it("thread.create omits a client ID and returns the Core announcement", async () => {
    const { t, ops } = setup();
    const made = ops.threadCreate({ cwd: "/w" });
    const call = t.calls("thread.create")[0]!;
    expect(call.operation_id).toBeUndefined();
    expect(t.announcedIds.get(call.id)).toBe("i1:fixture-1");
    t.ok(call.id, details("a"));
    expect(await made).toMatchObject({ ok: true, value: { thread_id: "a" }, operationId: "i1:fixture-1" });
  });

  it("refuses a wrong identity on exact Thread detail, previews, usage, and message receipts", async () => {
    const { t, ops } = setup();
    const context = fixtureThread("selected");
    const message = { message_id: "m", delivery_status: "pending" };
    const cases = [
      ["thread.get", () => ops.threadGet(context), details("selected")],
      ["thread.rewind", () => ops.threadRewindPreview(context, { node_id: "n" }), { dry_run: true }],
      ["thread.delete_preview", () => ops.threadDeletePreview(context), { selection: {}, blockers: {} }],
      ["usage.get", () => ops.usageGet(context, { group_by: "day" }), { items: [] }],
      ["message.get", () => ops.messageReceipt(context, "m"), message],
      ["message.get", () => ops.messageGet("m", context), message],
    ] as const;
    for (const [command, read, fact] of cases) {
      for (const thread_id of ["other", "selected"]) {
        const sent = t.request(command, () => true);
        const pending = read();
        t.okRaw((await sent).id, { ...fact, thread_id });
        expect(await pending, command).toMatchObject(thread_id === "selected"
          ? { ok: true } : { ok: false, error: { kind: "invalid_response" } });
      }
    }
  });

  it("checks the Thread reported by a History window or family, not a member's identity", async () => {
    const { t, ops } = setup();
    const context = fixtureThread("selected");
    for (const thread_id of ["other", "selected"]) {
      const sentWindow = t.request("history.window", () => true);
      const window = ops.historyWindow(context, {});
      t.okRaw((await sentWindow).id, { thread_id, revision: 1, total: 0, items: [] });
      const sentFamily = t.request("thread.branches", () => true);
      const family = ops.threadBranches(context, {});
      t.okRaw((await sentFamily).id, { thread_id, root_thread_id: "ancestor", limit: 200, filters: { thread_id: "selected" },
        items: [{ thread_id: "ancestor", selection_revision: 1 }] });
      for (const result of [await window, await family]) expect(result).toMatchObject(thread_id === "selected"
        ? { ok: true } : { ok: false, error: { kind: "invalid_response" } });
    }
  });

  it("checks returned child parent and shell, compaction, and app rows before accepting their page", async () => {
    const { t, ops } = setup();
    const context = fixtureThread("selected");
    for (const thread_id of ["other", "selected"]) {
      const metadata = { limit: 5, filters: { thread_id: "selected" } };
      const cases = [
        ["thread.list", () => ops.childList(context, {}), { limit: 5, filters: {}, items: [summary("child", { parent_thread_id: thread_id })] }],
        ["shell.list", () => ops.shellList(context, {}), { ...metadata, items: [{ thread_id, execution_id: "exec", state: "running" }] }],
        ["compact.list", () => ops.compactList(context, { limit: 5 }), { ...metadata, items: [{ thread_id }], more: false, coverage: {}, period: {} }],
        ["apps.list", () => ops.appsList(context), { apps: [{ name: "app", thread: thread_id }] }],
      ] as const;
      for (const [command, read, fact] of cases) {
        const sent = t.request(command, () => true);
        const pending = read();
        t.okRaw((await sent).id, fact);
        expect(await pending, command).toMatchObject(thread_id === "selected"
          ? { ok: true } : { ok: false, error: { kind: "invalid_response" } });
      }
    }
  });

  it.each(["shellPlacement", "shellCommand"] as const)("%s requires shell.get to identify the selected Thread and execution", async projection => {
    const { t, ops } = setup();
    const thread = fixtureThread("selected");
    for (const identity of [
      { execution_id: "exec", thread_id: "other" },
      { execution_id: "other", thread_id: "selected" },
      { execution_id: "exec" },
    ]) {
      const sent = t.request("shell.get", () => true);
      const result = ops[projection](thread, "exec");
      const call = await sent;
      expect(call.args).toEqual({ execution_id: "exec" });
      t.ok(call.id, { ...identity, state: "running", foreground: true, command: "echo fixture" });
      expect(await result).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    }
  });

  it("an undecodable shell entry is a loud invalid_response", async () => {
    const { t, ops } = setup();
    const list = ops.shellList(fixtureThread("a"), {  });
    t.ok(t.calls("shell.list")[0]!.id, { items: [{ nope: 1 }] });
    expect(await list).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    const typed = ops.shellList(fixtureThread("a"), {  });
    t.ok(t.calls("shell.list")[1]!.id, { items: [{ execution_id: "e", state: "running", foreground: "yes" }] });
    expect(await typed).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });
});

describe("Reads for Analytics and Settings", () => {
  it("send the owner's argument names and never an operation id", async () => {
    const { t, ops } = setup();
    void ops.usageGet(undefined, { group_by: "day", timezone: "+09:00", since: "s", until: "u", limit: 168 });
    void ops.compactList(fixtureThread("a"), { limit: 50 });
    void ops.storageStatus();
    void ops.indexStatus();
    void ops.memoryStatus();
    void ops.modelList();
    // Four on the wire at once; the rest go out as replies arrive.
    for (const c of t.calls().slice(0, 4)) t.ok(c.id, {});
    await flush();
    expect(t.calls().map((c) => [c.command, c.args])).toEqual([
      ["usage.get", { group_by: "day", timezone: "+09:00", since: "s", until: "u", limit: 168 }],
      ["compact.list", { thread_id: "a", limit: 50 }],
      ["storage.status", {}],
      ["index.status", {}],
      ["status", { memory: true }],
      ["model.list", {}],
    ]);
    expect(t.calls().every((c) => c.operation_id === undefined)).toBe(true);
  });
  it("rejects wrong types for cache limits, retained bytes, and process metrics while preserving explicit nulls", async () => {
    const valid = () => ({ accounting: "bounded cache accounting", caches: { body: { limit_bytes: 4096, retained_bytes: null, entries: null, unavailable_reason: "Not provided" } },
      process: { platform: "test", observed_at: "now", metrics: { private_bytes: { bytes: null, unavailable_reason: "Not provided" } } } });
    for (const mutate of [
      (v: ReturnType<typeof valid>) => { v.caches.body.limit_bytes = "4096" as never; },
      (v: ReturnType<typeof valid>) => { v.caches.body.retained_bytes = "0" as never; },
      (v: ReturnType<typeof valid>) => { v.process.metrics.private_bytes.bytes = "12" as never; },
    ]) {
      const { t, ops } = setup();
      const read = ops.memoryStatus(); const value = valid(); mutate(value);
      t.ok(t.calls("status")[0]!.id, value);
      expect(await read).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
    }
    const { t, ops } = setup(); const value = valid(); const read = ops.memoryStatus(); t.ok(t.calls("status")[0]!.id, value);
    expect(await read).toMatchObject({ ok: true, value: { caches: [{ name: "body", retained: undefined, reason: "Not provided" }], metrics: [{ name: "private_bytes", bytes: undefined, reason: "Not provided" }] } });
  });

  it("memory status classifies unsupported and malformed responses at the data boundary", async () => {
    const unsupported = setup();
    const first = unsupported.ops.memoryStatus();
    const call = unsupported.t.calls("status")[0]!;
    expect(call.args).toEqual({ memory: true });
    unsupported.t.ownerError(call.id, "invalid_argument", "unknown field `memory` in the arguments of `status`", { reason: "unknown_field", name: "memory", command: "status", request_may_have_been_applied: false });
    expect(await first).toMatchObject({ ok: false, error: { kind: "owner", code: "invalid_argument" } });

    const disconnected = setup();
    const lost = disconnected.ops.memoryStatus();
    disconnected.t.ownerError(disconnected.t.calls("status")[0]!.id, "app_not_running", "Cannot connect to the owner of this data directory");
    expect(await lost).toMatchObject({ ok: false, error: { kind: "owner", code: "app_not_running" } });

    const malformed = setup();
    const second = malformed.ops.memoryStatus();
    malformed.t.ok(malformed.t.calls("status")[0]!.id, {});
    expect(await second).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });

  it("preserves unrelated memory read errors instead of calling them invalid responses", async () => {
    const { t, ops } = setup();
    const result = ops.memoryStatus();
    t.push({ t: "result", id: t.calls("status")[0]!.id, error: { code: "busy", message: "synthetic" } });
    expect(await result).toEqual({ ok: false, source: fixtureSource, error: { kind: "busy", diagnosticText: "synthetic" } });
  });

  it("recognizes only a definite owner admission refusal as owner busy", () => {
    const error = { kind: "owner", code: "invalid_state", diagnosticText: "synthetic" } as const;
    const details = { phase: "admission", request_may_have_been_applied: false };
    expect(memoryReadIssue({ ...error, details })).toBe("owner_busy");
    expect(memoryReadIssue({ ...error, details: { ...details, request_may_have_been_applied: true } })).toBeUndefined();
    expect(memoryReadIssue({ ...error, details: { phase: "admission" } })).toBeUndefined();
    expect(memoryReadIssue({ ...error, details: { ...details, phase: "execution" } })).toBeUndefined();
  });

  it("classifies request-level connection loss separately from owner unsupported errors", () => {
    expect(memoryReadIssue({ kind: "connection_lost", diagnosticText: "synthetic" })).toBe("disconnected");
    expect(memoryReadIssue({ kind: "not_connected", diagnosticText: "synthetic" })).toBe("disconnected");
    expect(memoryReadIssue({ kind: "owner", code: "app_not_running", diagnosticText: "synthetic" })).toBe("disconnected");
    expect(memoryReadIssue({ kind: "owner", code: "invalid_argument", diagnosticText: "synthetic", details: { reason: "unknown_field", name: "memory", command: "status" } })).toBe("unsupported");
    expect(memoryReadIssue({ kind: "invalid_response", diagnosticText: "synthetic" })).toBe("invalid_response");
    expect(memoryReadIssue({ kind: "busy", diagnosticText: "synthetic" })).toBeUndefined();
    expect(memoryReadIssue({ kind: "owner", code: "storage_busy", diagnosticText: "synthetic" })).toBeUndefined();
    expect(memoryReadIssue({ kind: "owner", code: "invalid_argument", diagnosticText: "synthetic", details: { reason: "unknown_field", name: "other", command: "status" } })).toBeUndefined();
  });

  it("model.list needs a connection and a model array", async () => {
    const { t, ops } = setup();
    const p = ops.modelList();
    t.ok(t.calls()[0]!.id, { models: "nope" });
    expect(await p).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  });

  it("model.list names only listed values, with one line of text each (#597)", async () => {
    const { t, ops } = setup();
    const answers = [{ opus: "Opus 5.5" }, { haiku: "Haiku" }, { opus: "Opus\n5.5" }, { opus: "" }];
    const outcomes = await Promise.all(answers.map((names, i) => { const p = ops.modelList(); t.ok(t.calls()[i]!.id, { connection: "coder", models: ["opus"], names }); return p; }));
    expect(outcomes.map(out => out.ok)).toEqual([true, false, false, false]);
    expect(outcomes[0]).toMatchObject({ ok: true, value: { names: { opus: "Opus 5.5" } } });
  });
});

describe("Reads and mutations for Branches and Threads", () => {
  it("a rewind preview is a dry run with no operation id; the real rewind carries one", async () => {
    const { t, ops } = setup();
    void ops.threadRewindPreview(fixtureThread("a"), { node_id: "n" });
    void ops.threadRewind({ thread_id: "a", node_id: "n" });
    void ops.threadFork({ thread_id: "a", node_id: "n" });
    void ops.threadUnarchive(["a"], { descendants: true });
    const [preview, rewind, fork, unarchive] = t.calls();
    expect(preview).toMatchObject({ command: "thread.rewind", args: { thread_id: "a", node_id: "n", dry_run: true } });
    expect(preview!.operation_id).toBeUndefined();
    expect(rewind!.args).toEqual({ thread_id: "a", node_id: "n" });
    expect(rewind!.operation_id).toBeUndefined();
    expect(t.announcedIds.has(rewind!.id)).toBe(true);
    expect(fork).toMatchObject({ command: "thread.fork", args: { thread_id: "a", node_id: "n" } });
    expect(fork!.operation_id).toBeUndefined();
    expect(t.announcedIds.has(fork!.id)).toBe(true);
    expect(unarchive).toMatchObject({ command: "thread.unarchive", args: { thread_ids: ["a"], descendants: true } });
  });
  it("branches sends the owner's argument names", async () => {
    const { t, ops } = setup();
    void ops.threadBranches(fixtureThread("a"), { limit: 200, cursor: "c" });
    expect(t.calls()[0]).toMatchObject({ command: "thread.branches", args: { thread_id: "a", limit: 200, cursor: "c" } });
    expect(t.calls()[0]!.operation_id).toBeUndefined();
  });
});

describe('302 optional notification across public history routes',()=>{
 const valid=[{kind:'turn_started'},{kind:'recovery_resumed'},{kind:'instructions_observed',observation:'updated'},{kind:'thread_settings_changed',changed_fields:['cwd']},{kind:'shell_ended',execution_id:'exact-exec',state:'exited',exit_code:0}];
 for(const route of ['get','window'] as const){
  it(`admits five variants and quarantines only invalid notification on history.${route}`,async()=>{
   for(const notification of [...valid,undefined,null,{kind:'future'},{kind:'turn_started',extra:'PRIVATE'}]){
    const t=new FakeTransport();const link=new Link(t);link.start();t.open();const ops=new Operations(link,()=> 'notification-case', () => true, undefined, fixtureReadSession);
    const rawNode={node_id:'canonical',kind:'event',text:'body remains',selection:{ordinal:0},provenance:{sender:{kind:'system'},message:{expect_reply:false},independent:'kept',...(notification===undefined?{}:{notification})}};
    const pending=route==='get'?ops.historyGet(fixtureThread("thread"), {node_id:'canonical'}):ops.historyWindow(fixtureThread('thread'), {  });
    const response=route==='get'?rawNode:{thread_id:'thread',revision:'r',total:1,items:[rawNode]};
    t.ok(t.calls()[0]!.id,JSON.parse(JSON.stringify(response)));
    const out=await pending;expect(out.ok).toBe(true);
    if(out.ok){
     const result=route==='get'?out.value:(out.value as {items:unknown[]}).items[0];
     expect(result).toMatchObject({node_id:'canonical',text:'body remains',provenance:{sender:{kind:'system'},message:{expect_reply:false},independent:'kept'}});
     const provenance=(result as {provenance:Record<string,unknown>}).provenance;
     if(valid.includes(notification as typeof valid[number]))expect(provenance.notification).toEqual(notification);
     else expect(provenance).not.toHaveProperty('notification');
    }
    link.stop();
   }
  });
 }
});


it('scoped work decoder rejects the whole foreign batch before model admission',async()=>{
 const {t,ops}=setup();const pending=ops.threadWork(fixtureThread('selected'));
 const call=t.calls('status')[0]!;
 t.ok(call.id,{items:[{kind:'run',id:'current',thread_id:'selected',state:'live'},
  {kind:'attempt',id:'foreign',thread_id:'other',state:'completed',response_nodes:[{node_id:'private-foreign'}]}]});
 const out=await pending;expect(out).toMatchObject({ok:false,error:{kind:'invalid_response'}});
 expect(JSON.stringify(out)).not.toContain('private-foreign');expect(t.calls()).toHaveLength(1);
});
it('scoped work decoder preserves valid operation multiplicity without inferring retired fields',async()=>{
 const {t,ops}=setup();const pending=ops.threadWork(fixtureThread('selected'));
 const items=[{kind:'shell',id:'operation-a',thread_id:'selected',state:'running',execution_id:'execution-a'},
  {kind:'shell',id:'operation-b',thread_id:'selected',state:'running',execution_id:'execution-b'}];
 t.ok(t.calls('status')[0]!.id,{items});expect(await pending).toMatchObject({ok:true, ownerOperationId: "op",value:{items}});
});
it.each([
 ['omitted',undefined,true],['storage','storage',true],['invariant','invariant',true],['null',null,true],
 ['an unknown value','disk',false],['a non-string',1,false],
])('thread work decodes a Run row stop_settlement_failure given %s',async(_case,failure,ok)=>{
 const {t,ops}=setup();const pending=ops.threadWork(fixtureThread('selected'));
 const items=[{kind:'run',id:'run-s',thread_id:'selected',state:'stopping',...(failure!==undefined&&{stop_settlement_failure:failure})}];
 t.ok(t.calls('status')[0]!.id,{items});const out=await pending;
 if(ok)expect(out).toMatchObject({ok:true,value:{items}});else expect(out).toMatchObject({ok:false,error:{kind:'invalid_response'}});
});
it('scoped work decoder keeps missing public thread identity rejected',async()=>{
 const {t,ops}=setup();const pending=ops.threadWork(fixtureThread('selected'));
 t.ok(t.calls('status')[0]!.id,{items:[{kind:'run',id:'missing-scope',state:'live'}]});
 expect(await pending).toMatchObject({ok:false,error:{kind:'invalid_response'}});
});

it("sends Core v0.16 shell and interrupt commands with their typed protocol targets", async () => {
  const {t,ops}=setup();
  const cases=[
    ["shell.background",()=>ops.shellBackground("exec-1"),{execution_id:"exec-1"}],
    ["shell.stop",()=>ops.shellStop("exec-1"),{execution_id:"exec-1"}],
    ["turn.interrupt",()=>ops.turnInterrupt("turn-1"),{turn_id:"turn-1"}],
  ] as const;
  for (const [command,invoke,args] of cases) {
    const promise=invoke();
    const call=t.calls().at(-1)!;
    expect(call).toMatchObject({command,args});
    expect(call.operation_id).toBeUndefined();
    t.ok(call.id,{});
    await expect(promise).resolves.toMatchObject({ok:true,value:{}});
  }
});


it("rejects a malformed pinned family before a positional read can use it", async () => {
  const { t, ops } = setup();
  for (const row of [{ thread_id: "a" }, { thread_id: "a", selection_revision: 3, divergence: { node_id: "n" } }]) {
    const family = ops.threadBranches(fixtureThread("a"), {  });
    t.okRaw(t.calls().at(-1)!.id, { items: [row], limit: 200, filters: { thread_id: "a" } });
    expect(await family).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  }
});

it("requires pinned page metadata and all three reply exactness flags", async () => {
  const { t, ops } = setup();
  for (const raw of [{ items: [] }, { items: [], limit: 20, filters: { query: "unreflected" } },
    ...["awaiting_named_count_exact", "awaiting_replies_count_exact", "awaiting_thread_count_exact"].map(flag => ({
      items: [summary("a", { [flag]: undefined })], limit: 20, filters: {},
    }))]) {
    const list = ops.threadList();
    t.okRaw(t.calls().at(-1)!.id, raw);
    expect(await list).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
  }
  const compact = ops.compactList(fixtureThread("a"), { limit: 50 });
  t.okRaw(t.calls().at(-1)!.id, { items: [], more: false, period: {}, coverage: {} });
  expect(await compact).toMatchObject({ ok: false, error: { kind: "invalid_response" } });
});
