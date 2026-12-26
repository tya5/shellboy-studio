import { expect, it } from "vitest";
import { settingWords } from "../src/setting-words";
import { translator } from "../src/i18n";

const t = translator("en");

it("names a written field with the settings page's words, a connection's row by its connection", () => {
  expect(settingWords(t, "embedding.model")).toBe(`${t("set.embed.file")} / ${t("set.conn.model")}`);
  // The connection is chosen in its model's row.
  expect(settingWords(t, "embedding.connection")).toBe(settingWords(t, "embedding.model"));
  expect(settingWords(t, "connections.work.base_url")).toBe(`work / ${t("config.conn.base_url")}`);
  expect(settingWords(t, 'connections."my work".base_url')).toBe(`my work / ${t("config.conn.base_url")}`);
  // Only a settings import writes a key the settings page does not show.
  expect(settingWords(t, "shell.kind")).toBeUndefined();
  expect(settingWords(t, "connections.work.unknown")).toBeUndefined();
});
