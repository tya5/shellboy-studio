import { settingSearch } from "./setting-search";
import type { DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { GuideCopy } from "../system/components/GuideCopy";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";

export function guideSearchRows(context: DesignContext) {
  const t = context.model.t.value;
  return [
    ...(context.model.guidePreference.value ? [settingSearch(t, "guide.registration", "guide.registration", ["guide.enable", "guide.disable"])] : []),
    settingSearch(t, "guide.manual", "guide.title", ["guide.note"]),
  ];
}

export function GuideRegistrationView({ context, collapsed = false }: { context: DesignContext; collapsed?: boolean }) {
  const { model, setGuideEnabled } = context;
  const t = model.t.value;
  const preference = model.guidePreference.value;
  return <>
    {preference && !collapsed ? <Section settingId="guide.registration" title={t("guide.registration")}>
      <Button variant="ghost" aria-pressed={preference.enabled} disabled={preference.busy || !setGuideEnabled} onClick={() => setGuideEnabled?.(!preference.enabled)}>{t(preference.enabled ? "guide.disable" : "guide.enable")}</Button>
      <p class="muted caption">{t("guide.restart")}</p>
      {preference.error ? <Notice tone="bad">{preference.error}</Notice> : null}
    </Section> : null}
    <div data-setting-id="guide.manual"><GuideCopy collapsed={collapsed} title={t("guide.title")} line={t("guide.line")} note={t("guide.note")} copy={t("code.copy")} copied={t("code.copied")} failed={t("guide.copyFailed")} /></div>
  </>;
}
