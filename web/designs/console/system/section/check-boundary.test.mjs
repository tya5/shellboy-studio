import { equal, match } from "node:assert/strict";
import test from "node:test";
import { boundaryProblems } from "./check-boundary.mjs";

const check = text => boundaryProblems("Screen.tsx", text);
test("rejects aliased and indirect imports of internal rows", () => {
  match(check('import { PropertyRow as R } from "../system/components";')[0], /row primitives/);
  match(check('const R = await import("../system/components/ListRow");')[0], /indirectly/);
});
test("rejects raw markup, forged markers and middle-dot joins", () => {
  match(check('const x = <div class={active ? "list-row" : "other"} />;')[0], /raw section/);
  match(check('const x = <dl class="section-value-row" />;')[0], /raw section/);
  match(check('const x = <header class="section-heading" />;')[0], /raw section/);
  match(check('const x = <div data-reserved-control />;')[0], /markers/);
  match(check('const x = <div data-row-family="list" />;')[0], /markers/);
  match(check('const attributes = { "data-panel-row-id": key };')[0], /markers/);
  match(check('const attributes = { ["data-section-body"]: "" };')[0], /markers/);
  match(check('const attributes = { class: `section-heading ${extra}` };')[0], /raw section/);
  equal(check('root.querySelector("[data-panel-row-trigger]");').length, 0);
  match(check('const x = [one, two].join(" \\u00b7 ");')[0], /typed slots/);
  match(check('const x = `a \u00b7 ${b}`;')[0], /typed slots/);
});
test("permits typed descriptors and ordinary layout classes", () => {
  equal(check('import { Section as TypedSection } from "../system/section/Section";').length, 0);
  match(check('import * as Row from "../system/section/Section";')[0], /row primitives/);
  equal(check('import type { SectionSpec } from "../system/section/spec"; const x = <main class="settings" />;').length, 0);
});
