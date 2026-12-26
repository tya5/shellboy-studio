import { describe, expect, it } from "vitest";
import { acceptShellList, acceptShellPlacement, beginOutput, initialShellFacts, retainShellPlacement, settleOutput } from "../src/shell-activity";

const outputContext = { owner: { endpoint: "test" }, threadId: "lead" };

describe("Shell facts", () => {
  it("keeps newer exact placement across an older list and rejects carryover across epochs", () => {
    const stamp = { handle: {}, epoch: 1 };
    const demand = new Set(["exec"]);
    const start = initialShellFacts();
    const placement = { execution_id: "exec", state: "running", foreground: false };
    const exact = acceptShellPlacement(start, stamp, "exec", placement, demand);
    const listed = { ...placement, foreground: true, command_excerpt: "echo fixture" };
    expect(acceptShellList(exact, stamp, start.exactRevision, [listed], demand).rows.get("exec")).toMatchObject({
      listed: { command_excerpt: "echo fixture" }, exact: { fields: { foreground: false } },
    });
    expect(acceptShellList(exact, stamp, start.exactRevision, [], demand).rows.get("exec")?.exact?.fields.foreground).toBe(false);
    expect(acceptShellList(exact, { ...stamp, epoch: 2 }, start.exactRevision, [], demand).rows.size).toBe(0);
  });

  it("keeps the full base page and releases exact facts when demand ends", () => {
    const stamp = { handle: {}, epoch: 1 };
    const listed = Array.from({ length: 200 }, (_, i) => ({ execution_id: `active-${i}`, state: "running", foreground: false }));
    const demand = new Set([...listed.map(row => row.execution_id), "held"]);
    const base = acceptShellList(initialShellFacts(), stamp, 0, listed, demand);
    const exact = acceptShellPlacement(base, stamp, "held", { execution_id: "held", state: "running", foreground: true }, demand);
    const refreshed = acceptShellList(exact, stamp, exact.exactRevision, listed, demand);
    expect(refreshed.rows.get("held")?.exact?.fields.foreground).toBe(true);
    expect([...refreshed.rows.values()].flatMap(row => row.listed ? [row.listed] : [])).toEqual(listed);
    demand.delete("held");
    const retired = retainShellPlacement(refreshed, stamp, demand);
    expect(retired.rows.has("held")).toBe(false);
    expect(acceptShellPlacement(retired, stamp, "held", { execution_id: "held", state: "running" }, demand)).toBe(retired);
  });

  it("settles exact output pages and advances the issued cursor", () => {
    const scope = { handle: { context: outputContext }, epoch: 1 };
    const watch = {};
    const root = beginOutput(scope, watch, "exec");
    const first = { ok: true, value: { execution_id: "exec", text: "out\n", cursor: "tail", output_complete: false } } as const;
    const stage = settleOutput(root, root.receipt, scope, watch, first);
    if (stage.kind !== "stage" || !stage.next) throw new Error("expected staged continuation");
    const tail = stage.next;
    const pending = { ...root, text: stage.text, receipt: tail };
    expect(tail.cursor).toBe("tail");
    expect(settleOutput(pending, root.receipt, scope, watch, first)).toEqual({ kind: "obsolete" });
    expect(settleOutput(pending, tail, scope, watch, first)).toMatchObject({ kind: "finished", complete: false, output: { text: "", error: expect.any(String) } });
    expect(settleOutput(pending, tail, scope, watch, { ok: true, value: { ...first.value, execution_id: "other" } }))
      .toMatchObject({ kind: "finished", complete: false, output: { text: "", error: expect.any(String) } });
    const last = { execution_id: "exec", text: "err\n", stderr: [{ start: 0, end: 4 }], output_complete: true };
    const terminal = settleOutput(pending, tail, scope, watch, { ok: true, value: last });
    if (terminal.kind !== "stage") throw new Error("expected terminal staging");
    expect(terminal.bytes).toBeGreaterThan(stage.bytes);
    expect(terminal).toMatchObject({ kind: "stage", complete: true, next: undefined, text: "err\n", stderr: [{ start: 0, end: 4 }] });
  });

  it("rejects held success and refusal across scope retirement and replacement", () => {
    const scope = { handle: { context: outputContext }, epoch: 1 };
    const watch = {};
    const retired = beginOutput(scope, watch, "exec");
    const replacementScope = { ...scope, epoch: 2 };
    const replacement = beginOutput(replacementScope, watch, "exec");
    const success = { ok: true, value: { execution_id: "exec", text: "retired", output_complete: true } } as const;
    const refusal = { ok: false, error: { kind: "owner", code: "output_expired", diagnosticText: "expired" } } as const;
    for (const out of [success, refusal]) {
      expect(settleOutput(retired, retired.receipt, replacementScope, watch, out)).toEqual({ kind: "obsolete" });
      expect(settleOutput(retired, retired.receipt, { ...scope, handle: { context: outputContext } }, watch, out)).toEqual({ kind: "obsolete" });
      expect(settleOutput(retired, retired.receipt, scope, {}, out)).toEqual({ kind: "obsolete" });
      expect(settleOutput(replacement, retired.receipt, replacementScope, watch, out)).toEqual({ kind: "obsolete" });
    }
    expect(settleOutput(replacement, replacement.receipt, replacementScope, watch, refusal))
      .toMatchObject({ kind: "finished", complete: false, output: { text: "", expired: true, error: { kind: "owner", code: "output_expired" } } });
    const accepted = settleOutput(replacement, replacement.receipt, replacementScope, watch, { ok: true, value: { ...success.value, text: "replacement" } });
    if (accepted.kind !== "stage") throw new Error("expected replacement staging");
    expect(accepted).toMatchObject({ kind: "stage", complete: true, next: undefined, text: "replacement" });
  });
});
