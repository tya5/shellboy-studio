import { describe, expect, it } from "vitest";
import { translator } from "../src/i18n";
import { coreRefusalCodes, deleteBlockerWords, refusalWords } from "../src/refusal-words";

import coreErrorCodes from "./core-error-codes.json";

it("covers the wire codes checked by the exhaustive Rust match", () => {
  expect(coreRefusalCodes().sort()).toEqual(coreErrorCodes);
});

it("uses one preview blocker projection for both delete sheets", () => {
  const t = translator("en");
  expect(deleteBlockerWords(t, true, false)).toBe(t("thread.blocker.inputLimit"));
  expect(deleteBlockerWords(t, false, true, "input_limit")).toBe(t("thread.blocker.inputLimit"));
  expect(deleteBlockerWords(t, false, true, "future_reason")).toBe(t("thread.blocker.other"));
  expect(deleteBlockerWords(t, false, true)).toBe(t("thread.deleteBlocked"));
  expect(deleteBlockerWords(t, false, false)).toBeUndefined();
});

describe("refusalWords (Studio 653, Studio 666 operation rows)", () => {
  const t = translator("ja");
  it("gives Delete its own words for a stale preview and an unconfirmed delete", () => {
    expect(refusalWords(t, "thread.delete", { kind: "owner", code: "preview_stale", diagnosticText: "deletion preview target set changed; request a new preview" }))
      .toBe("削除の確認内容はもう使えません。もう一度「削除」を開いて一覧を確認してください。");
    expect(refusalWords(t, "thread.delete", { kind: "unconfirmed", diagnosticText: "Connection ended before reply" }))
      .toBe(t("refusal.threadDelete.unconfirmed"));
  });

  it("chooses an operation row over a shared row and a real Core detail over both", () => {
    const error = { kind: "owner", code: "invalid_state", diagnosticText: "diagnostic only" } as const;
    expect(refusalWords(t, "thread.delete", error)).toContain("実行中または停止処理中");
    expect(refusalWords(t, "thread.delete", { ...error, details: { reason: "owner_shutting_down" } })).toBe("Core を停止中です。");
    expect(refusalWords(t, "thread.delete", { ...error, details: { reason: "future_reason" } })).toContain("実行中または停止処理中");
    expect(refusalWords(t, "thread.pin", { ...error, code: "constructor" })).toBe("ピン留めできませんでした。");
  });

  it("joins English band and disabled-schedules sentences with a space", () => {
    const en = translator("en");
    const archive = { kind: "owner", code: "input_limit", diagnosticText: "diagnostic only" } as const;
    const remove = { ...archive, code: "preview_stale", details: { disabled_schedules: { total: 1 } } };
    expect(refusalWords(en, "thread.archive", archive, "band"))
      .toBe("Archive didn't go through. Too many threads at once. Archive them in smaller groups.");
    expect(refusalWords(en, "thread.delete", remove, "band"))
      .toBe("Delete didn't go through. The delete preview can no longer be used. Open Delete again and check the list. 1 schedule or service was turned off. Turn it on if you still need it.");
  });

  it("joins Japanese band and disabled-schedules sentences without a space", () => {
    const archive = { kind: "owner", code: "input_limit", diagnosticText: "diagnostic only" } as const;
    const remove = { ...archive, code: "preview_stale", details: { disabled_schedules: { total: 1 } } };
    expect(refusalWords(t, "thread.archive", archive, "band"))
      .toBe("アーカイブできませんでした。一度にアーカイブできる数を超えています。小さく分けてください。");
    expect(refusalWords(t, "thread.delete", remove, "band"))
      .toBe("削除できませんでした。削除の確認内容はもう使えません。もう一度「削除」を開いて一覧を確認してください。スケジュールとサービスを合わせて 1 件オフにしました。必要なものはオンに戻してください。");
  });

  it("reports only the exact number of schedules and services turned off by a refused delete", () => {
    const en = translator("en");
    const error = { kind: "owner", code: "preview_stale", diagnosticText: "diagnostic only" } as const;
    const many = { ...error, details: { disabled_schedules: { total: 148, items: [] } } };
    expect(refusalWords(en, "thread.delete", many)).toMatch(/148 schedules and services were turned off\. Turn on the ones you still need\.$/);
    expect(refusalWords(t, "thread.delete", many)).toContain("148 件オフ");
    expect(refusalWords(en, "thread.archive", many)).not.toContain("turned off");
    expect(refusalWords(en, "thread.delete", { ...many, details: { disabled_schedules: { total: 1 } } })).toContain("1 schedule or service was turned off");
    expect(refusalWords(en, "thread.delete", error)).not.toContain("turned off");
  });
});
