import { describe, expect, it } from "vitest";
import { parseServerFrame } from "../src/protocol";

const j = (v: unknown) => JSON.stringify(v);

describe("parseServerFrame", () => {
  it("parses separate pending hold offers and keyed losses", () => {
    const offer = { t: "pending_hold", thread_id: "a", update: { coverage: "complete", read_sequence: 1, items: [] } };
    const loss = { t: "pending_hold_lost", thread_ids: ["a"] };
    for (const frame of [offer, loss]) expect(parseServerFrame(JSON.stringify(frame))).toEqual({ ok: true, frame });
    expect(parseServerFrame(JSON.stringify({ ...offer, thread_id: "" })).ok).toBe(false);
    expect(parseServerFrame(JSON.stringify({ ...loss, thread_ids: [1] })).ok).toBe(false);
  });

  it("accepts every frame the bridge defines", () => {
    const owner = { state: "connected", info: { protocol_version: 5, instance_id: null, operation_epoch: null, capabilities: [] } };
    for (const f of [
      { t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner },
      { t: "hello", enrolled_owner: null, bridge_version: "0.1.0", owner: { state: "unreachable" } },
      { t: "hello", bridge_version: "0.1.0", owner, enrolled_owner: "https://enrolled.example" },
      { t: "result", id: 1, response: { protocol_version: 5, operation_id: "a", ok: true, result: {} } },
      { t: "result", id: 1, error: { code: "busy", message: "m" } },
      { t: "changed", config_changed: false, thread_ids: ["a"], list: false },
      { t: "changed", config_changed: false, thread_ids: ["a", "b"], list: false, history_unchanged: ["a"] },
      { t: "live", thread_id: "a", attempt_id: "x", gap: false, deltas: [{ offset: 0, reasoning: false, text: "x" }] },
      { t: "live", thread_id: "a", attempt_id: "x", reply_id: "r", position: { revision: 5, ordinal: 5 }, gap: false, deltas: [] },
      { t: "live", thread_id: "a", attempt_id: "x", reply_id: "r", position_superseded: true, gap: false, deltas: [] },
      { t: "live", thread_id: "a", attempt_id: "x", gap: true, deltas: [] },
      { t: "attempt_end", thread_id: "a", attempt_id: "x", outcome: "adopted", seq: 3, output_limit: { stop: true, sent_max_tokens: 4096, source: "thread_override", connection: "mock" } },
      { t: "live_end", thread_id: "a" },
      { t: "resync" },
      { t: "owner", event: "restarted", owner },
      { t: "error", error: { code: "invalid_frame", message: "m" } },
    ])
      expect(parseServerFrame(j(f)).ok, j(f)).toBe(true);
  });

  it("reads the execution image's reported selection only in Core's shape", () => {
    const frame = (last_reported_selection: unknown) => j({ t: "execution", selection: 1, execution: { thread_id: "a", run_id: null, turn_id: null, recovering: false, last_reported_selection } });
    for (const selection of [undefined, {}, { model: "opus", model_name: "Opus 5.5", effort: "high" }, { effort: "high" }])
      expect(parseServerFrame(frame(selection)).ok, j(selection)).toBe(true);
    for (const selection of [null, "opus", { model: 1 }, { model_name: "Opus 5.5" }, { model: "opus", effort: 2 }])
      expect(parseServerFrame(frame(selection)).ok, j(selection)).toBe(false);
  });

  it("requires a typed launcher failure", () => {
    const frame = (failure: unknown) => j({ t: "launcher_state", state: {
      phase: "failed", instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure,
    } });
    expect(parseServerFrame(frame({ kind: "owner_failure", message: "Core exited" })).ok).toBe(true);
    expect(parseServerFrame(frame("Core exited")).ok).toBe(false);
  });

  it("reports, rather than guesses at, malformed or unknown frames", () => {
    for (const bad of [
      "not json",
      j([]),
      j({}),
      j({ t: "mystery" }),
      j({ t: "hello", bridge_version: "0.1.0", owner: { state: "unreachable" }, enrolled_owner: 1 }),
      // Studio issue 600: the bridge always says whether a Studio is enrolled; a missing field is refused.
      j({ t: "hello", bridge_version: "0.1.0", owner: { state: "unreachable" } }),
      j({ t: "changed", config_changed: false, thread_ids: "a", list: true }),
      j({ t: "changed", config_changed: false, thread_ids: ["a"], list: false, history_unchanged: ["b"] }),
      j({ t: "live", thread_id: "a", attempt_id: "x", reply_id: "r", position: { revision: 5, ordinal: 5 }, position_superseded: true, gap: false, deltas: [] }),
      j({ t: "live", thread_id: "a", attempt_id: "x", position_superseded: true, gap: false, deltas: [] }),
      j({ t: "stream", thread_id: "a", cursor: "c", text: "", gap: false }),
      j({ t: "live", thread_id: "a", attempt_id: "x", gap: false, deltas: [{ offset: "0", reasoning: false, text: "" }] }),
      j({ t: "live", thread_id: "a", attempt_id: "x", gap: false }),
      j({ t: "attempt_end", thread_id: "a", attempt_id: "x", outcome: "adopted", seq: 3, output_limit: { stop: true, sent_max_tokens: -1, connection: "mock" } }),
      j({ t: "live_end" }),
      j({ t: "result", id: 1 }),
      j({ t: "owner", event: "exploded", owner: { state: "unreachable" } }),
    ]) {
      const r = parseServerFrame(bad);
      expect(r.ok, bad).toBe(false);
    }
  });

  it("names the call an unreadable result answers, so that call can settle", () => {
    expect(parseServerFrame(j({ t: "result", id: 7, response: null, error: null }))).toMatchObject({ ok: false, call: 7 });
    expect(parseServerFrame(j({ t: "result", id: "7" }))).not.toHaveProperty("call");
    expect(parseServerFrame(j({ t: "result", id: 0.5 }))).not.toHaveProperty("call");
  });
});

import {vi} from 'vitest';
import {MAX_SERVER_FRAME_BYTES,exceedsServerFrameBytes} from '../src/protocol';
it.each([-1,0,1])('N2 exact global UTF8 boundary %i',offset=>{
 // Derive padding from the exact serialized shell rather than assume its bytes.
 const shell='{"t":"resync","pad":""}';
 const text=shell.slice(0,-2)+'x'.repeat(MAX_SERVER_FRAME_BYTES-shell.length+offset)+'"}';
 expect(exceedsServerFrameBytes(text)).toBe(offset>0);
 expect(parseServerFrame(text).ok).toBe(offset<=0);
});
it.each(['界','😀','\ud800','\udc00'])('N2 UTF8 accounting agrees with bounded encoder oracle %j',unit=>{
 const size=new TextEncoder().encode(unit).length;
 const base=unit.repeat(Math.floor(MAX_SERVER_FRAME_BYTES/size));
 expect(exceedsServerFrameBytes(base)).toBe(false);
 expect(exceedsServerFrameBytes(base+'x'.repeat(MAX_SERVER_FRAME_BYTES%size+1))).toBe(true);
});
it('N2 oversized input never reaches JSON.parse',()=>{
 const spy=vi.spyOn(JSON,'parse');
 try {expect(parseServerFrame('x'.repeat(MAX_SERVER_FRAME_BYTES+1))).toMatchObject({ok:false,code:'frame_too_large'});expect(spy).not.toHaveBeenCalled();}
 finally {spy.mockRestore();}
});
it('N2 maximum u64 wrapper is a byte oracle, not JS ID precision qualification',()=>{
 const prefix='{"t":"result","id":18446744073709551615,"response":';
 const response='{"pad":"'+'x'.repeat(8388608-10)+'"}';
 expect(new TextEncoder().encode(prefix+'}').length).toBe(52);
 expect(new TextEncoder().encode(response).length).toBe(8388608);
 expect(parseServerFrame(prefix+response+'}').ok).toBe(true);
 expect(parseServerFrame(prefix+response+' }')).toMatchObject({ok:false,code:'frame_too_large'});
});
