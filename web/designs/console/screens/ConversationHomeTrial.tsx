import { signal } from "@preact/signals-core";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src/model";
import { formatRoute } from "../../../ui-core/src/route";
import { Button } from "../system/components/Button";
import { Home, type HomeSource } from "./Home";
import { sectionRetry } from "./panel-read";
import { useThreadRows } from "./thread-rows";
import { panelFocusReturn } from "./SidePanelBinding";

type Trial = NonNullable<NonNullable<AppModel["homeTrial"]>["shown"]["value"]>;

export function ConversationHomeTrial({ model, trial }: { model: AppModel; trial: Trial }) {
  const [sources, setSources] = useState<ReturnType<AppModel["observeHome"]>>();
  const returnButton = useRef<HTMLButtonElement>(null);
  const profile = trial.candidate.profile;
  useLayoutEffect(() => {
    const reader = model.observeHome(signal({ directory: trial.directory, sources: profile.sources, scheduleThreadId: trial.binding.threadId }));
    setSources(reader);
    return () => reader.close();
  }, [model, trial]);
  useLayoutEffect(() => { returnButton.current?.focus({ preventScroll: true }); }, [sources]);
  const controller = model.homeTrial!;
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
            if (controller.shown.peek() !== trial || model.binding.peek() !== trial.binding) return;
            const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
            model.openInPanel({ kind: "schedule", id: row.id }, panelFocusReturn(opener), true);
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
    actions={<Button variant="ghost" buttonRef={returnButton} onClick={() => controller.returnToHistory()}>{t("home.return")}</Button>} />;
}
