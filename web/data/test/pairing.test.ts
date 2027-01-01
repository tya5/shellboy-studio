import { afterEach, describe, expect, it, vi } from "vitest";
import { askPairing, issuePairing, pairingHosts } from "../src/pairing";

afterEach(() => vi.unstubAllGlobals());
describe("phone pairing", () => {
  it("loads permitted hosts and issues a link without persisting it", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ hosts: ["mac.tail.ts.net"] }) }).mockResolvedValueOnce({ ok: true, json: async () => ({ url: "https://mac.tail.ts.net/#pair=code", expires_in_seconds: 120 }) });
    vi.stubGlobal("fetch", fetchMock);
    expect(await pairingHosts()).toEqual(["mac.tail.ts.net"]);
    expect((await issuePairing("mac.tail.ts.net")).url).toContain("#pair=");
    expect(fetchMock.mock.calls[1]![1].body).toBe(JSON.stringify({ host: "mac.tail.ts.net" }));
  });
  it("does not accept a failed or malformed response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ url: 1 }) }));
    await expect(issuePairing("mac.tail.ts.net")).rejects.toThrow();
  });
  it("brings back the status and the words of a 401, without following a redirect, and a failed read as no reply (#762)", async () => {
    const signal = new AbortController().signal, reply = vi.fn();
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("no session", { status: 401 }))
      .mockResolvedValueOnce(new Response("{}")).mockRejectedValueOnce(new TypeError("no answer"));
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 3; i++) await askPairing(signal, reply);
    expect(fetchMock.mock.calls[0]).toEqual(["/pairing", { cache: "no-store", redirect: "manual", signal }]);
    expect(reply.mock.calls).toEqual([[{ status: 401, words: "no session" }], [{ status: 200, words: "" }], [undefined]]);
  });
});
