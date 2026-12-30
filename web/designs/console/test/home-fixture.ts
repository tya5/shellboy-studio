import type { HomeSource } from "../screens/Home";

export const question = "スタッフと当日受付の参加者の分も含めて、お弁当を42食発注して、アレルギー対応の内容も事前にお店へ確認し、当日の受け取り時間を受付担当の方にも連絡しておきますか？";

export function homeSources(retry = () => {}, schedule = () => {}, refresh = () => {}) {
  const questions = {
    kind: "questions", title: "あなたの返事待ち", state: "ready", count: { count: 2, exact: false },
    inbox: { label: "受信箱を開く", href: "#/inbox" },
    rows: [
      { id: "lunch", title: question, thread: "お弁当の手配", at: "2026-12-30T08:28:00Z", href: "#/inbox/request/lunch" },
      { id: "seats", title: "車いす用の席を前列に2席確保しますか？", thread: "会場の予約", at: "2026-12-30T08:21:00Z", href: "#/inbox/request/seats" },
    ], retry: { run: retry },
  } satisfies HomeSource;
  const schedules = {
    kind: "schedule", title: "今日の予定「春の講習会」", state: "ready", count: { count: 2, exact: false },
    rows: [
      { id: "roster", title: "名簿の締め切り確認", command: "python3 roster.py", at: "2026-12-30T09:00:00Z", open: schedule },
      { id: "draft", title: "案内メールの下書き", command: "python3 draft.py", at: "2026-12-30T09:30:00Z", open: schedule },
    ], retry: { run: retry },
  } satisfies HomeSource;
  const usage = {
    kind: "usage", title: "今日の利用量", state: "ready",
    analytics: { label: "分析を開く", href: "#/analytics/tokens" }, refresh: { label: "更新", run: refresh },
    totals: {
      asOf: { label: "集計時点 (UTC+09:00)", iso: "2026-12-30T08:30:00Z" },
      input: { label: "入力トークン", known: 42_800, lowerBound: true },
      output: { label: "出力トークン", lowerBound: true },
    }, retry: { run: retry },
  } satisfies HomeSource;
  return [questions, schedules, usage] as const;
}
