import { describe, expect, it } from "vitest";
import { decodeAgentCheck, decodeTest, encodeCredentialsClear, encodeCredentialsSet, encodeTest } from "../src";

describe("connection setup wire adapter", () => {
  it("encodes a saved connection or a candidate, and only the fields given", () => {
    expect(encodeTest({ connection: "proxy" })).toEqual({ connection: "proxy" });
    expect(encodeTest({ candidate: { baseUrl: "http://x/v1", api: "responses" } })).toEqual({ base_url: "http://x/v1", api: "responses" });
    expect(encodeTest({ candidate: { baseUrl: "http://x/v1", api: "anthropic_messages", apiKeyEnv: "K", apiKeyHeader: "x-api-key", apiKey: "v" } })).toEqual({ base_url: "http://x/v1", api: "anthropic_messages", api_key_env: "K", api_key_header: "x-api-key", api_key: "v" });
    expect(encodeCredentialsSet("c", "v")).toEqual({ connection: "c", value: "v" });
    expect(encodeCredentialsClear("c")).toEqual({ connection: "c" });
  });

  it("decodes facts, reading model ids from strings or objects, and unknown classes as other", () => {
    expect(decodeTest({ http_status: 200, models: ["a", { id: "b" }, 3], api_key_env: { name: "K", set: true }, failure: null })).toEqual({
      ok: true,
      value: { httpStatus: 200, models: ["a", "b"], env: { name: "K", set: true }, failure: undefined },
    });
    const failed = decodeTest({ http_status: 401, models: [], failure: { class: "Unauthorized", message: "no" } });
    expect(failed).toMatchObject({ ok: true, value: { failure: { kind: "auth", message: "no" } } });
    expect(decodeTest({ failure: "brand_new" })).toMatchObject({ value: { failure: { kind: "other" } } });
    expect(decodeTest([])).toMatchObject({ ok: false });
  });
});

const unavailable = (launch_failure: unknown) => ({ stage: "handshake", disposition: "unavailable", launchable: false, launch_failure });

it.each([{ kind: "not_found" }, { kind: "not_executable" }, { kind: "exited", code: 0 }, { kind: "exited", signal: 15 }])(
  "preserves published launch reason without qualifying a reply check: %j", reason => {
    expect(decodeAgentCheck(unavailable(reason))).toMatchObject({ ok: true, value: {
      launchable: false, protocolSupported: false, launchFailure: reason,
    } });
  },
);

it("does not infer a launch reason from an unknown variant or an invalid exit status", () => {
  expect(decodeAgentCheck(unavailable({ kind: "future_variant" }))).toMatchObject({ ok: false });
  expect(decodeAgentCheck(unavailable({ kind: "exited", code: "126" }))).toMatchObject({ ok: false });
});
