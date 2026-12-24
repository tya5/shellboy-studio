import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { readButtons, retryVariantProblems } from "./check-retry-variant.mjs";

const read = (...sources) => sources.flatMap((source, i) => readButtons(ts.createSourceFile(`${i}.tsx`, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), `${i}.tsx`));
const problems = (...sources) => retryVariantProblems(read(...sources)).map(issue => issue.replace(/^\d+\.tsx:\d+: /, ""));

test("a key a retry Button draws is drawn by no Button of another form, in any file", () => {
  const retry = `<Button variant="retry" onClick={run}>{t("action.retry")}</Button>`;
  assert.deepEqual(problems(retry, `<Button variant="ghost" onClick={run}>{model.t.value("action.retry")}</Button>`), ['the Retry label action.retry is drawn by a Button without variant="retry"']);
  assert.deepEqual(problems(retry, `<Button onClick={run}>{t("action.retry")}</Button>`), ['the Retry label action.retry is drawn by a Button without variant="retry"']);
  assert.deepEqual(problems(retry, `<Button variant="ghost">{t("common.refresh")}</Button>`), []);
});

test("the retry form is a literal, never chosen by a condition", () => {
  assert.deepEqual(problems(`<Button variant={refused ? "retry" : "ghost"}>{label}</Button>`), ['the retry form is chosen by a condition; write one Button with variant="retry" for it']);
  assert.deepEqual(problems(`<Button variant={clear ? "ghost" : "stop-confirm"}>{label}</Button>`), []);
});
