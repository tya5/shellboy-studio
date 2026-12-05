import { describe, expect, it } from "vitest";
import { acceptOutputPage, acceptShellList, acceptShellPlacement, appendOutputPage, initialOutputWalk, initialShellFacts } from "../src/shell-activity";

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

  it("qualifies exact output pages, advances the cursor and rebases stderr offsets", () => {
    const root = initialOutputWalk();
    const first = { execution_id: "exec", text: "out\n", cursor: "tail", output_complete: false };
    expect(acceptOutputPage(root, "exec", first)).toEqual({ kind: "page", cursor: "tail", more: true });
    const pending = appendOutputPage(root, first, "tail");
    expect(acceptOutputPage(pending, "exec", first).kind).toBe("refused");
    expect(acceptOutputPage(pending, "other", first).kind).toBe("refused");
    const last = { execution_id: "exec", text: "err\n", stderr: [{ start: 0, end: 4 }], output_complete: true };
    expect(acceptOutputPage(pending, "exec", last)).toEqual({ kind: "page", cursor: undefined, more: false });
    expect(appendOutputPage(pending, last, undefined)).toMatchObject({ text: "out\nerr\n", stderr: [{ start: 4, end: 8 }], complete: true });
  });
});
