import type { ComponentChildren, Ref } from "preact";
import type { GuideSource } from "../../../data/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { guideCanSave, type GuideSourceIntent, type GuideSourcesState } from "./guide-registration-state";
import { Field } from "../system/components/Field";
import { WorkSheet } from "../system/components/WorkSheet";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { FactList } from "../system/components/FactList";
import { SettingRow } from "../system/components/SettingRow";

export function GuideSourcesView({ view, add, browseButton, returnFocus, picker, onIntent }: {
  view: { t: Translate; state: GuideSourcesState; rows?: readonly GuideSource[]; readError?: string; canBrowse: boolean };
  add?: Ref<HTMLButtonElement>; browseButton?: Ref<HTMLButtonElement>; returnFocus(): HTMLElement | null;
  picker?: ComponentChildren; onIntent(intent: GuideSourceIntent, target?: HTMLButtonElement): void;
}) {
  const { t, state, rows, readError, canBrowse } = view;
  const { editor, path, name } = state;
  const pending = !!state.request;
  const error = state.error && ("changed" in state.error ? t("guide.sourceChanged") : state.error.message);
  return <Section settingId="guide.sources" title={t("guide.sources")} source={t("guide.registryOwner")} actions={<Button buttonRef={add} disabled={!rows} onClick={event => {
    onIntent({ type: "open", editor: { kind: "add" } }, event.currentTarget);
  }}>{t("guide.addSource")}</Button>}>
    {readError && <Notice tone="bad">{readError}</Notice>}
    {!rows && !readError && <p role="status" class="muted caption">{t("common.loadingRows")}</p>}
    {rows?.map(source => <SettingRow key={source.name} label={source.name} read={<>
      <code>{source.path}</code>
      {source.readOnly && <div class="muted caption">{t("guide.configOwned")}</div>}
    </>} control={source.readOnly ? null : <Button variant="ghost" onClick={event => {
      onIntent({ type: "open", editor: { kind: "remove", source } }, event.currentTarget);
    }}>{t("guide.removeSource")}</Button>} />)}
    {rows?.length === 0 && <p class="muted caption">{t("guide.noSources")}</p>}
    {editor && <WorkSheet open title={t(editor.kind === "add" ? "guide.addSource" : "guide.removeSource")}
      close={{ placement: "footer", label: t("threadSettings.cancel") }} onClose={() => onIntent({ type: "close" })} role={editor.kind === "remove" ? "alertdialog" : "dialog"} dismissOnOutside={!pending}
      getReturnFocusTarget={returnFocus} committedReturn
      footerActions={<Button variant={editor.kind === "remove" ? "stop-confirm" : "primary"}
        disabled={!guideCanSave(state)} onClick={() => onIntent({ type: "save" })}>{t(editor.kind === "add" ? "threadSettings.save" : "guide.removeSource")}</Button>}>
      {editor.kind === "add" ? <>
        <Field label={t("guide.sourcePath")} value={path} disabled={pending} onInput={event => onIntent({ type: "path", value: event.currentTarget.value })} />
        {canBrowse ? <Button variant="ghost" buttonRef={browseButton} disabled={pending} onClick={() => onIntent({ type: "browse", open: true })}>{t("picker.browse")}</Button>
          : <p class="muted caption">{t("guide.manualPath")}</p>}
        <Field label={t("guide.sourceName")} value={name} disabled={pending} onInput={event => onIntent({ type: "name", value: event.currentTarget.value })} />
      </> : <FactList missing={t("config.cardUnavailable")} facts={[{ label: editor.source.name, value: editor.source.path, mono: true }]} />}
      {error && <Notice tone="bad">{error}</Notice>}
    </WorkSheet>}
    {picker}
  </Section>;
}
