import { describe, expect, it } from "vitest";
import { translator } from "../src/i18n";
import { refusalWords } from "../src/refusal-words";

describe("refusalWords (Studio 653, Studio 666 operation rows)", () => {
  const t = translator("ja");
  it("gives Delete its own words for a stale preview and an unconfirmed delete", () => {
    expect(refusalWords(t, "thread.delete", { kind: "owner", code: "preview_stale", message: "deletion preview target set changed; request a new preview" }))
      .toBe("削除の確認内容はもう使えません。もう一度「削除」を開いて一覧を確認してください。");
    expect(refusalWords(t, "thread.delete", { kind: "unconfirmed", message: "Connection ended before reply" }))
      .toBe(t("refusal.threadDelete.unconfirmed"));
  });

  it("keeps the refusal's own message where no row is built", () => {
    expect(refusalWords(t, "thread.delete", { kind: "owner", code: "invalid_state", message: "core words" })).toBe("core words");
  });
});
