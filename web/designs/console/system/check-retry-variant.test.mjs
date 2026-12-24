import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { retryKeys, retryVariantProblems } from "./check-retry-variant.mjs";

const keys = retryKeys(`  "action.retry": "Retry",\n  "convo.retryLoad": "Try again",\n  "action.retryNoRun": "Retry is not possible: this thread has no Run now.",\n  "composer.retry": "Send again",`);
const problems = source => retryVariantProblems(ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), "x.tsx", keys).map(issue => issue.replace(/^x\.tsx:\d+: /, ""));

test("Retry labels are the short read-again labels, not sentences or an unknown-outcome send", () => {
  assert.deepEqual([...keys], ["action.retry", "convo.retryLoad"]);
});

test("a Retry label is drawn only by a retry Button", () => {
  assert.deepEqual(problems(`<Button variant="retry" onClick={run}>{t("action.retry")}</Button>`), []);
  assert.deepEqual(problems(`<Button variant="ghost" onClick={run}>{t("convo.retryLoad")}</Button>`), ['the Retry label convo.retryLoad is drawn by a Button without variant="retry"']);
  assert.deepEqual(problems(`<Button onClick={run}>{t("action.retry")}</Button>`), ['the Retry label action.retry is drawn by a Button without variant="retry"']);
  assert.deepEqual(problems(`<Notice actions={<Button variant="ghost">{t("action.retry")}</Button>} />`), ['the Retry label action.retry is drawn by a Button without variant="retry"']);
});

test("a Button that switches to Retry switches its variant on the same condition", () => {
  assert.deepEqual(problems(`<Button variant={refused ? "retry" : "ghost"}>{refused ? retry : label}</Button>`), []);
  assert.deepEqual(problems(`<Button variant={other ? "retry" : "ghost"}>{refused ? retry : label}</Button>`), ['the Retry label retry is drawn by a Button without variant="retry"']);
});

test("a Retry label travels only under a retry name", () => {
  assert.deepEqual(problems(`<Walk retryLabel={t("action.retry")} />`), []);
  assert.deepEqual(problems(`const labels = { retry: t("action.retry") };`), []);
  assert.deepEqual(problems(`const label = t("action.retry");`), ["the Retry label action.retry is outside a Button and not held by a retry name"]);
  assert.deepEqual(problems(`<Button variant="ghost">{retryLabel ?? t("common.refresh")}</Button>`), ['the Retry label retryLabel is drawn by a Button without variant="retry"']);
});

test("a Retry key chosen inside a conditional label takes the retry variant on the same conditions", () => {
  const button = variant => `<Button variant={${variant}}>{t(action === "more" ? "threads.more" : action === "retry" ? "action.retry" : "common.loading")}</Button>`;
  assert.deepEqual(problems(button(`action === "more" ? "list-action" : action === "retry" ? "retry" : "ghost"`)), []);
  assert.deepEqual(problems(button(`action === "more" ? "list-action" : "ghost"`)), ['the Retry label action.retry is drawn by a Button without variant="retry"']);
  assert.deepEqual(problems(button(`action === "more" ? "list-action" : action === "retry" ? "ghost" : "retry"`)), ['the Retry label action.retry is drawn by a Button without variant="retry"']);
  assert.deepEqual(problems(`const label = t(failed ? "convo.retryLoad" : "common.refresh");`), ["the Retry label convo.retryLoad is outside a Button and not held by a retry name"]);
});
