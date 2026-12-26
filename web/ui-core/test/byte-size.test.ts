import { describe, expect, it } from "vitest";
import { exactSize, parseSize } from "../src/byte-size";

const KIB = 1024, MIB = KIB * 1024, GIB = MIB * 1024;

describe("size settings (Studio issue 669)", () => {
  it("writes every size exactly, with at most one decimal", () => {
    const table: [number, string][] = [
      [0, "0 B"], [1, "1 B"], [512, "512 B"], [1023, "1023 B"], [KIB, "1 KiB"], [1536, "1.5 KiB"], [1025, "1025 B"],
      [1049600, "1025 KiB"], [32 * MIB, "32 MiB"], [512 * MIB, "512 MiB"], [1.25 * GIB, "1280 MiB"], [1.5 * GIB, "1.5 GiB"],
      [GIB, "1 GiB"], [GIB + 1, "1073741825 B"], [Number.MAX_SAFE_INTEGER, "9007199254740991 B"],
    ];
    for (const [bytes, text] of table) {
      expect(exactSize(bytes)).toBe(text);
      expect(parseSize(text)).toEqual({ ok: true, value: bytes });
    }
    for (const value of [-1, 0.5, 2 ** 53, 1e20, NaN]) expect([value, exactSize(value)]).toEqual([value, undefined]);
  });

  it("accepts bare bytes and one amount with a unit", () => {
    const table: [string, number][] = [
      ["536870912", 512 * MIB], ["512MiB", 512 * MIB], ["  512 mib ", 512 * MIB], ["1.5 GiB", 1.5 * GIB], ["1.50 GiB", 1.5 * GIB],
      ["0.5 KiB", 512], ["0.0009765625 KiB", 1], ["1.0 B", 1], ["0", 0], ["007 B", 7],
    ];
    for (const [text, value] of table) expect([text, parseSize(text)]).toEqual([text, { ok: true, value }]);
  });

  it("refuses any other spelling, a part of a byte and a size no integer holds exactly", () => {
    const table = {
      size: ["512 MB", "512 M", "512m", "1,024", "1.5", ".5 GiB", "1. GiB", "1,5 GiB", "-1", "+1", "1e3", "1 GiB 1 MiB", "KiB", "５１２ MiB", "1\nKiB"],
      "size-fraction": ["0.1 KiB", "1.5 B", "0.3 GiB"],
      "size-large": ["9007199254740992", "8388608 GiB", "9".repeat(40)],
    };
    for (const [error, texts] of Object.entries(table))
      for (const text of texts) expect([text, parseSize(text)]).toEqual([text, { ok: false, error }]);
  });
});
