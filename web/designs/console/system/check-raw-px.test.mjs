import assert from "node:assert/strict";
import test from "node:test";
import { rawColors, rawPixels } from "./check-raw-px.mjs";

const file = "section/example.css";

test("Section CSS uses theme colors, including inside gradients and fallbacks", () => {
  assert.deepEqual(rawColors(`.row {
    color: var(--foreground, rebeccapurple);
    background: linear-gradient(black, var(--surface));
    border-color: currentColor;
  }`, file), [`${file} color rebeccapurple`, `${file} background black`]);
  assert.deepEqual(rawColors(`.row { color: var(--foreground); background: transparent; }`, file), []);
});

test("Section CSS uses sizing tokens except for shared structural exceptions", () => {
  assert.deepEqual(rawPixels(`.row { padding: 12px; border: 1px solid var(--line); gap: var(--space-8); }`, file), [
    `${file} padding 12px`,
  ]);
});
