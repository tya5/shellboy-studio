import { resolveShortcut } from "../src/shortcut-map";
import { describe, expect, it } from "vitest";
import {
  activityLabel, composerAction, contextFacts, folderName, formatAge, plainExcerpt, formatDuration, formatRoute, formatTokens,
  LANGS, loadPrefs, MESSAGES, noPending, parseRoute, materializeHistoryPresentation, recoveryFacts, isRefusal, statusOfActivity, statusOfShell,
  translator, usageFacts,
} from "../src";
import { details, summary } from "../../data/test/harness";
import type { ThreadSummary, ThreadDetails } from "../../data/src";

const keyboardCommand = (key: Parameters<typeof resolveShortcut>[2], scope: "studio" | "conversation") => {
  const result = resolveShortcut([], scope === "studio" ? "settings" : "conversation", key);
  return result?.kind === "command" ? result.command : undefined;
};

const s = (id: string, extra: Record<string, unknown> = {}) => summary(id, extra) as unknown as ThreadSummary;
const d = (extra: Record<string, unknown>) => details("a", extra) as unknown as ThreadDetails;

describe("status", () => {
  it("maps every owner activity word to one state, and unknown words to none", () => {
    for (const word of ["sending", "reflecting", "preparing", "awaiting_model", "retrying", "receiving", "tools", "running", "background", "continuing", "stopping"])
      expect(statusOfActivity(word)).toBe("running");
    for (const word of ["recovery", "failed"]) expect(statusOfActivity(word)).toBe("error");
    expect(statusOfActivity("waiting")).toBe("waiting");
    for (const word of ["completed", "stopped", "idle"]) expect(statusOfActivity(word)).toBe("idle");
    expect(statusOfActivity("new_word")).toBeUndefined();
  });
  it("activity never means a person is awaited; only the adapter does", () => {
    for (const word of Object.keys({ waiting: 1, awaiting_model: 1 })) expect(statusOfActivity(word)).not.toBe("awaiting");
  });
  it("shell states need an exit code of 0 to count as completed", () => {
    expect(statusOfShell("exited", 0)).toBe("completed");
    expect(statusOfShell("exited", 1)).toBe("failed");
    expect(statusOfShell("exited", undefined)).toBe("failed");
    expect(statusOfShell("running", null)).toBe("running");
    expect(statusOfShell("mystery", null)).toBeUndefined();
  });
});

describe("format", () => {
  it("tokens", () => {
    expect(formatTokens(812)).toBe("812");
    expect(formatTokens(1280)).toBe("1.28k");
    expect(formatTokens(412000)).toBe("412k");
    expect(formatTokens(1200000)).toBe("1.2M");
    expect(formatTokens(1_234_567_890)).toBe("1.23B");
    expect(formatTokens(1_189_999, true)).toBe("1.18M");
    expect(formatTokens(999.9, true)).toBe("999");
    expect(formatTokens(999.9)).toBe("1000");
  });
  it("durations", () => {
    expect(formatDuration(500)).toBe("500ms");
    expect(formatDuration(2400)).toBe("2.4s");
    expect(formatDuration(134000)).toBe("2m 14s");
    expect(formatDuration(3780000)).toBe("1h 3m");
  });
  it("keeps the existing day spelling outside the sidebar", () => {
    expect(formatAge("2020-01-01T00:00:00Z", Date.parse("2021-01-01T00:00:00Z"))).toBe("366d");
  });
  it("ages and folder names; absent stays absent", () => {
    const now = Date.parse("2026-01-01T01:00:00Z");
    expect(formatAge("2026-01-01T00:48:00Z", now)).toBe("12m");
    expect(formatAge(undefined, now)).toBeUndefined();
    expect(formatAge("not a time", now)).toBeUndefined();
    expect(folderName("/home/me/dev/shellboy")).toBe("shellboy");
    expect(folderName(undefined)).toBeUndefined();
  });
});

describe("previews", () => {
  it("removes Markdown marks and keeps the words", () => {
    expect(plainExcerpt("Here is **the result** with `code`.\n\n- first\n- second\n\n```sh\ncargo test\n```\n\nSee [the docs](https://x.example) now."))
      .toBe("Here is the result with code. first second cargo test See the docs now.");
    expect(plainExcerpt(undefined)).toBeUndefined();
  });
});

describe("conversation projection", () => {
  it("omits untyped bookkeeping records and deduplicates execution sidefacts", () => {
    const exec = { execution_id: "e", command_excerpt: "ls", state: "exited", cwd: "/w" };
    const rows = materializeHistoryPresentation(
      [
        { node_id: "1", kind: "user", excerpt: "hi", provenance: { sender: { kind: "human" } } },
        { node_id: "2", kind: "event", excerpt: "Shellboy event v1" },
        { node_id: "3", kind: "context", excerpt: "Shellboy context v1" },
        { node_id: "4", kind: "assistant_response", excerpt: '{"command":"ls"}', executions: [exec] },
        { node_id: "5", kind: "tool_result", excerpt: "{}", executions: [exec] },
        { node_id: "6", kind: "assistant_response", excerpt: "done" },
      ],
      new Map([["e", { execution_id: "e", state: "exited", exit_code: 0, started_at: "2026-01-01T00:00:00Z", ended_at: "2026-01-01T00:00:02.400Z" }]]),
    ).rows;
    expect(rows.map((r) => r.type)).toEqual(["message", "note", "steps", "note", "note"]);
    expect(rows.filter(row => row.type === "message").some(row => row.text.includes("command"))).toBe(false);
    const step = rows.flatMap(row => row.type === "steps" ? row.steps : [])[0];
    expect(step).toMatchObject({ command: "ls", status: "completed", exitCode: 0, durationMs: 2400, cwd: "/w" });
  });
  it("without shell facts a step shows no exit or duration rather than a guess", () => {
    const rows = materializeHistoryPresentation([{ node_id: "4", executions: [{ execution_id: "e", state: "running", command_excerpt: "x" }] }]).rows;
    expect(rows.flatMap(row => row.type === "steps" ? row.steps : [])[0]).toMatchObject({ status: "running", exitCode: undefined, durationMs: undefined });
  });
  it("names the sender from the owner's record", () => {
    const one = (sender: Record<string, unknown>) => materializeHistoryPresentation([{ node_id: "1", kind: "user", excerpt: "x", provenance: { sender: sender as { kind: string } } }]).rows[0]!;
    expect(one({ kind: "human" })).toMatchObject({ speaker: { kind: "you" } });
    expect(one({ kind: "external_cli" })).toMatchObject({ speaker: { kind: "cli" } });
    expect(one({ kind: "external_cli", label: "app:board" })).toMatchObject({ speaker: { kind: "other", label: "CLI: app:board" } });
    expect(one({ kind: "thread", label: "worker" })).toMatchObject({ speaker: { kind: "unknown", model: false, label: "worker" } });
  });
  it("keeps compacted output before, between and after calls in the same group", () => {
    const call = (id: string) => ({ node_id: id, kind: "assistant_response", executions: [{ execution_id: id, command_excerpt: "echo" }] });
    const rows = materializeHistoryPresentation([{ node_id: "s1", kind: "spill", excerpt: "compressed" }, call("a"), { node_id: "s2", kind: "spill", excerpt: "compressed" }, call("b"), { node_id: "s3", kind: "spill", excerpt: "compressed" }, { node_id: "u", kind: "user", excerpt: "Next" }]).rows;
    expect(rows.filter(row => row.type === "note").map(row => row.id)).toEqual(["s1", "a", "s2", "b", "s3"]);
    expect(rows.flatMap(row => row.type === "steps" ? row.steps : []).map(step => step.executionId)).toEqual(["a", "b"]);
    expect(rows.at(-1)).toMatchObject({ type: "message", text: "Next" });
  });
  it("keeps commentary as speech without displaying function call arguments", () => {
    const rows = materializeHistoryPresentation([
      { node_id: "a", kind: "assistant_response", phase: "commentary", excerpt: "Checking files", items: [{ kind: "text", item_identity: "body", text: "Checking files", text_complete: true }], executions: [{ execution_id: "e", command_excerpt: "ls" }] },
      { node_id: "b", kind: "assistant_response", excerpt: "{\"command\":\"pwd\"}", executions: [{ execution_id: "e2", command_excerpt: "pwd" }] },
      { node_id: "c", kind: "assistant_response", excerpt: "Finished" },
    ]).rows;
    expect(rows.map((row) => row.type)).toEqual(["message", "steps", "note", "steps", "note"]);
    expect(rows[2]).toMatchObject({ type: "note", kind: "record", text: "" });
    expect(rows[0]).toMatchObject({ text: "Checking files" });
    expect(rows[4]).toMatchObject({ type: "note", kind: "record", text: "" });
    expect(JSON.stringify(rows)).not.toContain("{\"command\":\"pwd\"}");
  });
  it("joins tool calls across invisible and empty nodes but not visible speech", () => {
    const calls = Array.from({ length: 12 }, (_, i) => ({ execution_id: `e${i}`, command_excerpt: `command ${i}` }));
    const rows = materializeHistoryPresentation([
      { node_id: "a", kind: "assistant_response", excerpt: "", executions: calls },
      { node_id: "hidden", kind: "tool_result", excerpt: "result" },
      { node_id: "empty", kind: "assistant_response", excerpt: "" },
      { node_id: "b", kind: "assistant_response", excerpt: "", executions: [{ execution_id: "next", command_excerpt: "next" }] },
      { node_id: "speech", kind: "user", excerpt: "Hello" },
      { node_id: "c", kind: "assistant_response", excerpt: "", executions: [{ execution_id: "last", command_excerpt: "last" }] },
    ]).rows;
    expect(rows.map((r) => r.type)).toEqual(["note", "steps", "note", "note", "note", "steps", "message", "note", "steps"]);
    expect(rows.flatMap(row => row.type === "steps" ? row.steps : [])).toEqual(expect.arrayContaining([expect.objectContaining({ executionId: "next" })]));
    expect(rows.flatMap(row => row.type === "steps" ? row.steps : [])).toHaveLength(14);
  });
  it("uses explicit typed text completeness rather than guessed excerpt length", () => {
    const rows = materializeHistoryPresentation([{ node_id: "1", kind: "assistant_response", items: [{ kind: "text", item_identity: "t", text: "x".repeat(4096), text_complete: false }] }, { node_id: "2", kind: "assistant_response", items: [{ kind: "text", item_identity: "t", text: "short", text_complete: true }] }]).rows;
    expect(rows[0]).toMatchObject({ truncated: true });
    expect(rows[1]).toMatchObject({ truncated: false });
  });
  it("an unknown kind is shown as a note, not dropped", () => {
    expect(materializeHistoryPresentation([{ node_id: "1", kind: "unlisted", excerpt: "private unknown" }]).rows[0]).toMatchObject({ type: "note", kind: "record", text: "" });
  });
});

describe("usage facts", () => {
  it("shows measured values only", () => {
    expect(contextFacts(d({}), "http")).toMatchObject({ state: "unknown", fill: undefined });
    expect(contextFacts(d({ context_usage: { last_successful_attempt: null } }), "http")).toMatchObject({ state: "unknown", fill: undefined });
    expect(contextFacts(d({ context_usage: { last_successful_attempt: { input_tokens: 1200 } }, effective_auto_compact_at: 200000 }), "http")).toEqual({ inputTokens: 1200, threshold: 200000, state: "normal", fill: 1200 * 100 / 200000 });
    expect(usageFacts({})).toBeUndefined();
  });
  it("gives Core's summary ring only on an http connection, the agent's own occupancy on an agent one, and no ring for an unknown kind (#601, #626)", () => {
    const measured = d({ effective_auto_compact_at: 100, context_usage: { last_successful_attempt: { input_tokens: 150 } }, summarizing: true });
    expect(contextFacts(measured, "http")?.state).toBe("summarizing");
    // Billed input, Core's threshold and its summary flag never reach an agent Thread's ring.
    expect(contextFacts(measured, "agent")).toEqual({ inputTokens: undefined, threshold: undefined, state: "agentUnknown", fill: undefined });
    expect(contextFacts(d({ ...measured, agent_context: { used: 84_200, size: 200_000 } }), "agent")).toEqual({ inputTokens: 84_200, threshold: 200_000, state: "agent", fill: 42.1 });
    expect(contextFacts(d({ agent_context: { used: 250, size: 200 } }), "agent")).toMatchObject({ state: "agent", fill: 100 });
    for (const agent_context of [{ used: 10, size: 0 }, { used: -1, size: 200 }, { used: 10 }, { size: 200 }, null, "84k"])
      expect(contextFacts(d({ agent_context }), "agent")).toMatchObject({ state: "agentUnknown", inputTokens: undefined, threshold: undefined, fill: undefined });
    expect(contextFacts(d({ agent_context: { used: 84_200, size: 200_000 } }), undefined)).toBeUndefined();
  });
  it("uses only a true current owner flag for indeterminate summary activity", () => {
    const measured = { effective_auto_compact_at: 100, context_usage: { last_successful_attempt: { input_tokens: 150 } } };
    expect(contextFacts(d({ ...measured, summarizing: true }), "http")).toMatchObject({ state: "summarizing", fill: undefined, inputTokens: 150 });
    expect(contextFacts(d({ summarizing: true }), "http")).toMatchObject({ state: "summarizing", threshold: undefined, fill: undefined });
    expect(contextFacts(d({ summarizing: true, effective_auto_compact_at: 0 }), "http")?.state).toBe("summarizing");
    expect(contextFacts(d({ ...measured, summarizing: false }), "http")?.state).toBe("threshold");
    expect(contextFacts(d({ ...measured, activity: "summarizing" }), "http")?.state).toBe("threshold");
  });
  it("a sum with unknown records is marked partial and gives no percentage", () => {
    const make = (unknown: number) =>
      usageFacts({ model_attempts: { completed: { count: 2, input_tokens: { known_sum: 2400, unknown_count: 0 }, cached_tokens: { known_sum: 1600, unknown_count: unknown }, output_tokens: { known_sum: null, unknown_count: 2 } } } });
    expect(make(0)).toMatchObject({ cachedPercent: 67, conversation: { output: { known: undefined, unknown: 2 } }, attempts: 2 });
    expect(make(1)).toMatchObject({ cachedPercent: undefined, conversation: { cached: { unknown: 1 } } });
  });
  it("recovery reason: JSON gives the message, plain text stays as it is", () => {
    expect(recoveryFacts(d({ recovery_reason: JSON.stringify({ message: "m", hint: "h" }) }))).toEqual({ message: "m", hint: "h" });
    expect(recoveryFacts(d({ recovery_reason: "plain" }))).toEqual({ message: "plain", hint: undefined });
    expect(recoveryFacts(d({}))).toBeUndefined();
  });
  it("recovery reason: Core #726 typed agent failures keep Core's message, and only a refusal blocks Retry", () => {
    const failed = (agent_failure_reason: unknown, message: string) =>
      recoveryFacts(d({ recovery_reason: JSON.stringify({ code: "invalid_input", message, details: { agent_failure_reason } }) }));
    const cases = [
      ["input_unsupported", "The agent cannot accept this Turn's input.", { code: "invalid_input", message: "The agent cannot accept this Turn's input.", hint: undefined }],
      [{ agent_stopped: { stop_reason: "max_tokens" } }, "The agent stopped at its output token limit.",
        { agentStopReason: "max_tokens", code: "invalid_input", message: "The agent stopped at its output token limit.", hint: undefined }],
      [{ agent_stopped: { stop_reason: "max_turn_requests" } }, "The agent stopped at its limit of requests for one Turn.",
        { agentStopReason: "max_turn_requests", code: "invalid_input", message: "The agent stopped at its limit of requests for one Turn.", hint: undefined }],
      // The refusal reads as the existing refusal text, never Core's generic message.
      [{ agent_stopped: { stop_reason: "refusal" } }, "The agent refused to continue the Turn.",
        { agentFailureReason: "refused", agentStopReason: "refusal", message: undefined, hint: undefined }],
      [{ agent_error: { code: -32603 } }, "The agent returned an error (code -32603).",
        { code: "invalid_input", message: "The agent returned an error (code -32603).", hint: undefined }],
      ["session_resume_failed", "The agent could not load the saved session. No new session was started.",
        { code: "invalid_input", message: "The agent could not load the saved session. No new session was started.", hint: undefined }],
      [{ agent_stopped: { stop_reason: "future_reason" } }, "m", { code: "invalid_input", message: "m", hint: undefined }],
    ] as const;
    for (const [reason, message, expected] of cases) {
      const facts = failed(reason, message);
      expect(facts).toEqual(expected);
      expect(isRefusal(facts)).toBe(JSON.stringify(reason) === JSON.stringify({ agent_stopped: { stop_reason: "refusal" } }));
    }
    // Core's typed `refused` is the same refusal: the same text and no Retry.
    const refused = failed("refused", "The agent refused the request.");
    expect(refused).toEqual({ agentFailureReason: "refused", message: undefined, hint: undefined });
    expect(isRefusal(refused)).toBe(true);
    for (const other of ["not_signed_in", "selection_refused", "agent_exited"]) expect(isRefusal(failed(other, "m"))).toBe(false);
  });
});

describe("routes, prefs, commands, words", () => {
  it("routes round-trip; a token fragment is not a route", () => {
    for (const r of [{ view: "inbox" }, { view: "inbox" }, { view: "conversation", threadId: "a/b" }] as const) expect(parseRoute(formatRoute(r))).toEqual(r);
    expect(parseRoute("#/monitor")).toEqual({ view: "conversation" });
    expect(parseRoute("#/threads")).toEqual({ view: "conversation" });
    expect(parseRoute("#token=abc")).toEqual({ view: "conversation" });
    expect(parseRoute("")).toEqual({ view: "conversation" });
  });
  it("prefs default to the first design, English; damaged or removed values fall back", () => {
    const designs = [{ name: "console", themes: [{ name: "console" }, { name: "light" }] }];
    const store = (v: string | null) => ({ read: () => v, write() {} });
    expect(loadPrefs(store(null), designs)).toMatchObject({ design: "console", theme: "console", lang: "en" });
    expect(loadPrefs(store("{oops"), designs)).toMatchObject({ design: "console", theme: "console", lang: "en" });
    expect(loadPrefs(store('{"design":"gone","theme":"light","lang":"ja"}'), designs)).toMatchObject({ design: "console", theme: "light", lang: "ja" });
    expect(loadPrefs(store('{"theme":"gone"}'), designs).theme).toBe("console");
    expect(loadPrefs(store('{"navCollapsed":true}'), designs).navCollapsed).toBe(true);
    expect(loadPrefs(store('{"navCollapsed":"true"}'), designs).navCollapsed).toBe(false);
  });
  it("Enter sends unless an IME is composing or Shift is held", () => {
    expect(composerAction({ key: "Enter" })).toBe("send");
    expect(composerAction({ key: "Enter", isComposing: true })).toBe("none");
    expect(composerAction({ key: "Enter", shiftKey: true })).toBe("none");
    expect(composerAction({ key: "a" })).toBe("none");
    expect(keyboardCommand({ key: "b", metaKey: true }, "studio")).toBe("nav.toggle");
    expect(keyboardCommand({ key: "B", ctrlKey: true }, "studio")).toBe("nav.toggle");
    expect(keyboardCommand({ key: "b", ctrlKey: true, metaKey: true }, "studio")).toBeUndefined();
    expect(keyboardCommand({ key: "b", metaKey: true, shiftKey: true }, "studio")).toBeUndefined();
    expect(keyboardCommand({ key: "b", metaKey: true, isComposing: true }, "studio")).toBeUndefined();
    expect(keyboardCommand({ key: "0", altKey: true }, "studio")).toBeUndefined();
    expect(keyboardCommand({ key: "9", code: "Digit9", altKey: true }, "conversation")).toBe("panel.toggle");
    expect(keyboardCommand({ key: "9", code: "Numpad9", altKey: true }, "conversation")).toBeUndefined();
    expect(keyboardCommand({ key: "9", code: "Digit9", altKey: true, shiftKey: true }, "conversation")).toBeUndefined();
    expect(keyboardCommand({ key: "9", code: "Digit9", altKey: true, isComposing: true }, "conversation")).toBeUndefined();
    expect(keyboardCommand({ key: "3", code: "Digit3", altKey: true }, "studio")).toBe("view.inbox");
    expect(keyboardCommand({ key: "2", code: "Digit2", altKey: true }, "studio")).toBeUndefined();
  });
  it("maps only physical number-row digits despite layout-produced characters", () => {
    expect(keyboardCommand({ key: "¡", code: "Digit1", altKey: true }, "studio")).toBe("view.conversation");
    expect(keyboardCommand({ key: "&", code: "Digit1", altKey: true, shiftKey: true }, "studio")).toBe("view.conversation");
    expect(keyboardCommand({ key: "1", code: "Numpad1", altKey: true }, "studio")).toBeUndefined();
    expect(keyboardCommand({ key: "1", code: "KeyA", altKey: true }, "studio")).toBeUndefined();
    expect(keyboardCommand({ key: "ç", code: "Digit9", altKey: true }, "conversation")).toBe("panel.toggle");
    expect(keyboardCommand({ key: "(", code: "Digit9", altKey: true, shiftKey: true }, "conversation")).toBeUndefined();
    expect(keyboardCommand({ key: "9", code: "Digit9", altKey: true, ctrlKey: true }, "conversation")).toBeUndefined();
    expect(keyboardCommand({ key: "9", code: "Digit9", altKey: true, metaKey: true }, "conversation")).toBeUndefined();
    expect(keyboardCommand({ key: "9", code: "Digit9", altKey: true, isComposing: true }, "conversation")).toBeUndefined();
    expect(keyboardCommand({ key: "¡", code: "Digit1", altKey: true, ctrlKey: true }, "studio")).toBeUndefined();
    expect(keyboardCommand({ key: "¡", code: "Digit1", altKey: true, metaKey: true }, "studio")).toBeUndefined();
  });
  it("every language has every word, with the same placeholders", () => {
    const names = (x: string) => (x.match(/\{\w+\}/g) ?? []).sort().join();
    for (const lang of LANGS)
      for (const [key, text] of Object.entries(MESSAGES.en)) {
        const other = MESSAGES[lang][key as keyof typeof MESSAGES.en];
        expect(other, `${lang} ${key}`).toBeTruthy();
        expect(names(other), `${lang} ${key}`).toBe(names(text));
      }

    expect(activityLabel("ja", "recovery")).toBe("復旧待ち");
    expect(activityLabel("en", "new_word")).toBe("new_word");
  });
  it("a sheet's 元に戻せません is one unbreakable phrase (Studio 640)", () => {
    // Chrome's auto-phrase breaks after 元に at some widths; the word joiner keeps the phrase on one line.
    for (const [key, text] of Object.entries(MESSAGES.ja)) if (key.startsWith("sheet.")) expect(text.replaceAll("元に\u2060戻せません", ""), key).not.toContain("戻せません");
  });
  it("no text glyph marks in the wording", () => {
    for (const lang of LANGS) for (const text of Object.values(MESSAGES[lang])) expect(text).not.toMatch(/[◉⁂↳⋯├└✓✔✗●○■□▶▷]/u);
  });
  it("the production pending adapter is empty and reports it can't answer", async () => {
    expect(noPending.items.value).toEqual([]);
    expect(await noPending.answer("x", "y")).toMatchObject({ ok: false, error: { code: "not_available" } });
  });
});

describe("tool rows", () => {
  it("carries the call's description when the owner reports one, and the command either way", () => {
    const rows = materializeHistoryPresentation([
      { node_id: "n", kind: "assistant_response", executions: [{ execution_id: "e", command_excerpt: "cargo test", description: "Run the tests" }] },
      { node_id: "m", kind: "assistant_response", executions: [{ execution_id: "f", command_excerpt: "ls" }] },
    ] as never).rows;
    const steps = rows.flatMap((r) => (r.type === "steps" ? r.steps : []));
    expect(steps.map((s) => [s.description, s.command])).toEqual([["Run the tests", "cargo test"], [undefined, "ls"]]);
  });
});
