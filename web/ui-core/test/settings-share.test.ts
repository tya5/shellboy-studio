import { describe, expect, it } from "vitest";
import { readConfigFacts } from "../src/config";
import { exportableSettings, parseSharedSettings, SETTINGS_FILE_LIMIT, settingsPreview } from "../src/settings-share";

const source = readConfigFacts({
  file: { present: true, valid: true, content_hash: "source", values: {
    default_connection: "proxy", default_model: "model-a", data_dir: "/alice/data", extra_instructions: ["/alice/AGENTS.md"],
    compaction: { summary_max_chars: 5000, auto_at_tokens: 200000 }, shell: { kind: "bash", executable: "/alice/bin/sh" },
    connections: { proxy: { api: "responses", base_url: "https://example.test/v1", api_key_env: "TEAM_KEY", headers: "[redacted]", default_effort: "high", auto_at_tokens: 180000, models: { include: ["model-*"], exclude: ["model-old"] } } },
  } },
});
const empty = readConfigFacts({ file: { valid: true, content_hash: "target", values: {} } });

const parse = (text: string) => parseSharedSettings(new Blob([text]));
async function imported(text: string) {
  const result = await parse(text);
  if (!result.ok) throw new Error(result.error.kind);
  return result.settings;
}

describe("settings sharing", () => {
  it("keeps exports portable while restoring their settings into another directory", async () => {
    const { text, omitted } = exportableSettings(source);
    expect(omitted).toEqual([]);
    expect(text).not.toMatch(/alice|redacted|headers|compaction/);
    const preview = settingsPreview(await imported(text), empty);
    expect(preview).toMatchObject({ hash: "target", added: ["proxy"], warnings: [] });
    expect(preview.operations.map(({ change }) => change)).toEqual(expect.arrayContaining([
      { field: "default_connection", value: "proxy" },
      { field: "connections.proxy", value: expect.objectContaining({ api_key_env: "TEAM_KEY", auto_at_tokens: 180000, models: { include: ["model-*"], exclude: ["model-old"] } }) },
    ]));
  });

  it("prepares a BOM-prefixed full config without a Studio allowlist, and masks header values in preview", async () => {
    const settings = await imported(`\uFEFFextra_instructions = ["/fixture/AGENTS.md"]\r
shell.executable = "C:/fixture/pwsh.exe"
future_root = true
[connections.proxy]
api = "responses"
base_url = "https://example.test/v1"
ssl_verify = false
future_field = "test"
[connections.proxy.headers]
"X.Fixture" = "fixture-header-value"
`);
    const plan = settingsPreview(settings, empty);
    expect(plan.operations.map(({ change }) => change)).toEqual(expect.arrayContaining([
      { field: "extra_instructions", value: ["/fixture/AGENTS.md"] },
      { field: "shell.executable", value: "C:/fixture/pwsh.exe" },
      { field: "future_root", value: true },
      { field: "connections.proxy", value: expect.objectContaining({ ssl_verify: false, future_field: "test", headers: { "X.Fixture": "fixture-header-value" } }) },
    ]));
    expect(plan.rows).toContainEqual({ field: 'connections.proxy.headers."X.Fixture"', before: undefined, value: "[redacted]" });
  });

  it("returns the parser's location for malformed TOML without echoing source", async () => {
    expect(await parse('default_model = "chat"\r\n@')).toEqual({ ok: false, error: { kind: "syntax", line: 2, column: 1 } });
  });

  it("rejects malformed UTF-8 even where replacement would leave valid TOML", async () => {
    const input = new Blob(['extra_instructions = ["/fixture/', new Uint8Array([0xc3, 0x28]), '.md"]']);
    expect(await parseSharedSettings(input)).toEqual({ ok: false, error: { kind: "invalid_utf8" } });
  });

  it("rejects oversize input before parsing", async () => {
    expect(await parse("!".repeat(SETTINGS_FILE_LIMIT + 1))).toEqual({ ok: false, error: { kind: "too_large" } });
  });

  it("names an empty document separately from bad syntax", async () => {
    expect(await parse("# config")).toEqual({ ok: false, error: { kind: "nothing_importable" } });
  });

  it("does not coerce values the JSON write path cannot carry losslessly", async () => {
    expect(await parse("limits.shell_raw_bytes = 9007199254740993")).toEqual({ ok: false, error: { kind: "not_serializable", field: "limits.shell_raw_bytes" } });
  });

  it("warns before changing credential routing and preserves fields absent from the import", async () => {
    const settings = await imported('default_model = "model-b"\n[connections.proxy]\napi = "chat_completions"\nbase_url = "https://other.test/v1"');
    const facts = { ...source, loaded: { ...source.loaded, values: source.file.values, credentialSource: { proxy: "stored" } } };
    const preview = settingsPreview(settings, facts);
    expect(preview.warnings).toContainEqual(expect.objectContaining({ name: "proxy", url: "https://other.test/v1", source: "stored" }));
    expect(preview.operations.map(({ change }) => change)).toEqual(expect.arrayContaining([
      { field: "default_model", value: "model-b" }, { field: "connections.proxy.api", value: "chat_completions" },
    ]));
    expect(preview.operations.map(({ change }) => change).map(({ field }) => field)).not.toContain("connections.proxy.api_key_env");
  });

  it("previews replacement of a saved-only connection and never replaces the connections map", async () => {
    const plan = settingsPreview(await imported('[connections.proxy]\nbase_url = "https://other.test/v1"\nssl_verify = false'), source);
    expect(plan.replaced).toEqual(["proxy"]);
    expect(plan.rows).toEqual(expect.arrayContaining([
      { field: "connections.proxy.headers", before: "[redacted]", value: undefined },
      { field: "connections.proxy.auto_at_tokens", before: 180000, value: undefined },
      { field: "connections.proxy.models.exclude", before: ["model-old"], value: undefined },
    ]));
    expect(plan.operations.map(({ change }) => change)).toEqual([{ field: "connections.proxy", value: { base_url: "https://other.test/v1", ssl_verify: false } }]);
    const emptyMap = settingsPreview(await imported('[connections]'), source);
    expect(emptyMap.operations.map(({ change }) => change)).toHaveLength(0);
  });

  it("omits source paths by segment, keeping a quoted dotted key distinct", async () => {
    const settings = await imported('"fixture.option" = true\n[fixture]\noption = false');
    const changes = (removed: string[][]) => settingsPreview(settings, empty, removed).operations.map(({ change }) => change);
    expect(changes([["fixture"]])).toEqual([{ field: '"fixture.option"', value: true }]);
    expect(changes([["fixture.option"]])).toEqual([{ field: "fixture.option", value: false }]);
  });

  it("checks the owner wire limits using UTF-8 paths and JSON values", async () => {
    const path = settingsPreview(await imported(`"${"界".repeat(171)}" = true`), empty);
    expect(path.limit?.kind).toBe("path");
    const value = settingsPreview(await imported(`default_model = "${"界".repeat(44_000)}"`), empty);
    expect(value.limit).toEqual({ kind: "value", field: "default_model" });
  });

  it("omits an unexportable connection and its default pair but preserves other connections", async () => {
    const values = { ...source.file.values, default_connection: "masked", connections: {
      proxy: { api: "responses", base_url: "https://example.test/v1" },
      masked: { api: "responses", base_url: "https://example.test/%5Bredacted%5D" },
    } };
    const result = exportableSettings({ ...source, file: { ...source.file, values, redacted: ["connections.masked.base_url"] } });
    expect(result.omitted).toEqual(["masked"]);
    expect(result.text).not.toMatch(/masked|redacted|default_model/);
    expect(settingsPreview(await imported(result.text), empty).operations.map(({ change }) => change)).toContainEqual(expect.objectContaining({ field: "connections.proxy" }));
  });
});
