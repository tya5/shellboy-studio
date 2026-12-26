import type { ComponentChildren, Ref } from "preact";
import type { GuideSource } from "../../../data/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { subjectState } from "../../../ui-core/src/accepted-page";
import { guideCanSave, guideSheetError, guideSheetPending, type GuideSourceIntent, type GuideSourcesState } from "./guide-registration-state";
import { Field } from "../system/components/Field";
import { WorkSheet } from "../system/components/WorkSheet";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/section/Section";
import { ACTION_PENDING, running, UNAVAILABLE } from "../system/connection-status";

/** The Guide sources section over its one read: the rows, or the read's error message (an empty message is no error). */
export function guideSourcesState(rows: readonly unknown[] | undefined, readError: string | undefined) {
  return subjectState({ loaded: rows !== undefined, firstLoading: !readError, error: readError || undefined, emptyAllowed: rows?.length === 0, readiness: "ready" });
}

export function GuideSourcesView({ view, add, browseButton, returnFocus, picker, onIntent }: {
  view: { t: Translate; state: GuideSourcesState; rows?: readonly GuideSource[]; readError?: string; canBrowse: boolean };
  add?: Ref<HTMLButtonElement>; browseButton?: Ref<HTMLButtonElement>; returnFocus(): HTMLElement | null;
  picker?: ComponentChildren; onIntent(intent: GuideSourceIntent, target?: HTMLButtonElement): void;
}) {
  const { t, state, rows, readError, canBrowse } = view;
  const { editor, path, name } = state;
  const pending = guideSheetPending(state);
  const sheetError = guideSheetError(state);
  const sectionError = sheetError ? undefined : state.error;
  const words = (error: NonNullable<GuideSourcesState["error"]>) => "changed" in error ? t("guide.sourceChanged") : error.message;
  return <>
    <div data-setting-id="guide.sources">
      <Section t={t} subject="guide-sources" spec={{ title: t("guide.sources"),
        state: guideSourcesState(rows, readError),
        headingAction: { kind: "action", label: t("guide.addSource"), buttonRef: add, block: rows ? undefined : { kind: "unavailable" },
          run: opener => { if (opener instanceof HTMLButtonElement) onIntent({ type: "open", editor: { kind: "add" } }, opener); } },
        rows: (rows ?? []).map(source => ({ family: "list", id: source.name, title: source.name,
          mark: { kind: "icon", icon: "thread.directory" }, target: { kind: "none" },
          line2: { left: { kind: "path", path: source.path } },
          valuePlacement: "secondary", value: source.readOnly ? { kind: "guide-config-owned" } : undefined,
          control: source.readOnly ? undefined : { kind: "icon", icon: "action.delete", label: t("guide.removeSource"),
            run: opener => onIntent({ type: "open", editor: { kind: "remove", source } }, opener) },
        })),
      }} />
      {readError && <Notice tone="bad">{readError}</Notice>}
      {sectionError && <Notice tone="bad">{"changed" in sectionError ? words(sectionError) : t("action.failed", { action: t(sectionError.action === "add" ? "guide.addSource" : "guide.removeSource"), message: words(sectionError) })}</Notice>}
    </div>
    {editor && <WorkSheet open title={t(editor.kind === "add" ? "guide.addSource" : "guide.removeSource")}
      close={{ placement: "footer", label: t("common.close"), cancel: { label: t("threadSettings.cancel"), state: pending ? running(t(ACTION_PENDING)) : undefined } }} onClose={() => onIntent({ type: "close" })} role={editor.kind === "remove" ? "alertdialog" : "dialog"}
      getReturnFocusTarget={returnFocus} committedReturn
      footerActions={<Button variant={editor.kind === "remove" ? "stop-confirm" : "primary"}
        state={pending ? running(t(ACTION_PENDING)) : !guideCanSave(state) ? UNAVAILABLE : undefined} onClick={() => onIntent({ type: "save" })}>{t(editor.kind === "add" ? "threadSettings.save" : "guide.removeSource")}</Button>}>
      {editor.kind === "add" ? <>
        <Field label={t("guide.sourcePath")} value={path} disabled={pending} onInput={event => onIntent({ type: "path", value: event.currentTarget.value })} />
        {canBrowse ? <Button variant="ghost" buttonRef={browseButton} state={pending ? running(t(ACTION_PENDING)) : undefined} onClick={() => onIntent({ type: "browse", open: true })}>{t("picker.browse")}</Button>
          : <p class="muted caption">{t("guide.manualPath")}</p>}
        <Field label={t("guide.sourceName")} value={name} disabled={pending} onInput={event => onIntent({ type: "name", value: event.currentTarget.value })} />
      </> : <p>{editor.source.name}: <code>{editor.source.path}</code></p>}
      {sheetError && <Notice tone="bad">{words(sheetError)}</Notice>}
    </WorkSheet>}
    {picker}
  </>;
}
