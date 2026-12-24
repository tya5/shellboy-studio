import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { buttonFormProblems } from "./check-button-forms.mjs";

const problems = source => buttonFormProblems(ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), "x.tsx").map(issue => issue.replace(/^x\.tsx:\d+: /, ""));

test("a running action's pending words are never its disabledReason", () => {
  assert.deepEqual(problems(`<Button busy={saving ? t("activity.actionPending") : undefined}>{t("save")}</Button>`), []);
  assert.deepEqual(problems(`<Button disabled={saving} reasonSlot disabledReason={t("activity.actionPending")}>{t("save")}</Button>`), ["the pending words activity.actionPending are a disabledReason; pass them as busy"]);
  assert.deepEqual(problems(`<Switch disabledReason={loading ? t("common.loadingRows") : t("set.locked")} />`), ["the pending words common.loadingRows are a disabledReason; pass them as busy"]);
  assert.deepEqual(problems(`const run = { disabledReason: t(busy ? "core.actionPending" : "branches.expansionBlocked") };`), ["the pending words core.actionPending are a disabledReason; pass them as busy"]);
  assert.deepEqual(problems(`<Button disabled={!ready} disabledReason={t("set.locked")}>{t("save")}</Button>`), []);
});

test("a control that is not an action takes plain, never the Text action variant", () => {
  assert.deepEqual(problems(`<Button variant="plain" role="menuitemcheckbox" aria-checked={on}>{label}</Button>`), []);
  assert.deepEqual(problems(`<Button variant="ghost" role={role}>{label}</Button>`), ["a Button with role is not an action and takes plain, not ghost"]);
  assert.deepEqual(problems(`<Button variant={wide ? "ghost" : "outline"} aria-pressed={open}>{label}</Button>`), ["a Button with aria-pressed is not an action and takes plain, not ghost"]);
  assert.deepEqual(problems(`<Button variant="ghost" onClick={run}>{label}</Button>`), []);
});
