import type { HomeWriteResult } from "../../../ui-core/src/home-choice";
import { signal } from "@preact/signals-core";
import type { ComponentChildren } from "preact";
import type { HomeProfile } from "../../../ui-core/src/home-profile";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { running, type ControlState } from "../system/connection-status";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src/model";
import { formatRoute } from "../../../ui-core/src/route";
import { ActionRow, Button } from "../system/components/Button";
import { Home, type HomeSource } from "./Home";
import { sectionRetry } from "./panel-read";
import { useThreadRows } from "./thread-rows";
import { panelFocusReturn } from "./SidePanelBinding";

type Trial = NonNullable<NonNullable<AppModel["homeTrial"]>["shown"]["value"]>;

export function ConversationHomeTrial({ model, trial }: { model: AppModel; trial: Trial }) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { button.current?.focus({ preventScroll: true }); }, [trial]);
  const controller = model.homeTrial!;
  const selection = model.homeSelection;
  const revision = selection?.choice.value?.revision;
  const { profile, slug, digest, source } = trial.candidate;
  const t = model.t.value;
  return <HomeProjection model={model} directory={trial.directory} profile={profile} thread={trial.binding.threadId}
    openSchedule={(id, opener) => {
      if (controller.shown.peek() === trial && model.binding.peek() === trial.binding) model.openInPanel({ kind: "schedule", id }, opener, true);
    }} actions={<ActionRow class="home-header-actions"><Button variant="ghost" buttonRef={button} onClick={() => controller.returnToHistory()}>{t("home.return")}</Button>
      {selection && <HomeWriteButton model={model} kind="keep" run={revision ? origin => {
        const record = { version: 1 as const, slug, digest, source, ...(profile.sources.includes("schedule") ? { schedule_thread_id: trial.binding.threadId } : {}) };
        void selection.write({ kind: "keep", revision, record }, () => {
          if (controller.shown.peek() === trial) model.navigate({ view: "home" });
        }, origin);
      } : undefined} />}</ActionRow>} />;
}

export function HomeProjection({ model, directory, profile, thread, actions, openSchedule }: {
  model: AppModel; directory: string; profile: HomeProfile; thread?: string; actions?: ComponentChildren;
  openSchedule(id: string, opener: (() => boolean) | undefined): void;
}) {
  const [sources, setSources] = useState<ReturnType<AppModel["observeHome"]>>();
  useLayoutEffect(() => {
    const reader = model.observeHome(signal({ directory, sources: profile.sources, scheduleThreadId: thread }));
    setSources(reader);
    return () => reader.close();
  }, [model, directory, profile, thread]);
  const t = model.t.value;
  const disconnected = model.connection.value !== "connected";
  const view = sources?.view.value;
  const threadRows = useThreadRows(model.data, view?.flatMap(source => source.kind === "questions" ? source.rows.map(row => row.threadId) : []) ?? [], false);
  const projected = view?.map((source): HomeSource => {
    const retry = sectionRetry(source.retry, disconnected, source.retryBusy);
    if (source.kind === "questions") {
      const title = t("home.questions");
      return { ...source, title, failureSubject: title, retry,
        rows: source.rows.map(row => ({ id: row.id, title: row.question, at: row.askedAt ?? "",
          thread: threadRows.get(row.threadId)?.summary.title ?? t("inbox.titleUnavailable"),
          href: source.canOpen ? formatRoute({ view: "inbox", messageId: row.id }) : undefined })),
        more: source.more && source.canOpen ? { hidden: "unknown", open: () => model.navigate({ view: "inbox" }) } : undefined };
    }
    if (source.kind === "schedule") {
      const title = source.title ? t("home.scheduleThread", { thread: source.title }) : t("home.schedule");
      return { ...source, title, failureSubject: title, retry,
        rows: source.rows.map(row => ({ id: row.id, title: row.description || row.command, command: row.command, at: row.next,
          open: source.canOpen ? () => {
            const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
            openSchedule(row.id, panelFocusReturn(opener));
          } : undefined })) };
    }
    const title = t("home.usage");
    return { ...source, title, failureSubject: title, retry,
      refresh: source.refresh ? { label: t("common.refresh"), run: source.refresh, block: source.reading ? { kind: "reading" } : undefined } : undefined,
      totals: source.asOf ? { asOf: { label: t("home.asOf"), iso: source.asOf },
        input: { ...source.input, label: t("home.input") }, output: { ...source.output, label: t("home.output") } } : undefined };
  });
  const [first, second, third] = projected ?? [];
  if (!first) return null;
  return <Home title={profile.title} sources={third && second ? [first, second, third] : second ? [first, second] : [first]} t={t} language={model.lang.value}
    actions={actions} />;
}

export function HomeWriteButton({ model, kind, run }: { model: AppModel; kind: "keep" | "reset"; run?: (origin: object) => void }) {
  const origin = useRef({}).current;
  const action = model.homeSelection?.action.value;
  const t = model.t.value;
  const result = action?.origin === origin && action.write.kind === kind ? action.result : undefined;
  const feedback = homeWriteFeedback(t, result, kind === "reset");
  const state: ControlState | undefined = action && !action.result ? running(t("common.loading"))
    : model.connection.value !== "connected" ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : !run ? { kind: "unavailable", keepsFocus: true } : undefined;
  const invoke = () => run?.(origin);
  return kind === "keep" ? <Button variant="primary" reasonSlot feedback={feedback} state={state} onClick={invoke}>{t("home.keep")}</Button>
    : <Button variant="ghost" reasonSlot feedback={feedback} state={state} onClick={invoke}>{t("home.reset")}</Button>;
}

export function homeWriteFeedback(t: AppModel["t"]["value"], result?: HomeWriteResult, reset = false) {
  return result?.kind === "refused" ? t(result.reason === "stale" ? "home.choiceChanged" : reset ? "home.resetRefused" : "home.writeRefused")
    : result?.kind === "observed" ? t(result.read.kind === "read" ? "home.unconfirmed" : "home.readFailed") : undefined;
}
