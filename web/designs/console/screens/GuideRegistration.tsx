import { settingSearch } from "./setting-search";
import type { DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { GuideCopy } from "../system/components/GuideCopy";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";

export function guideSearchRows(context: DesignContext) {
  const t = context.model.t.value;
  return [
    ...(context.model.guidePreference.value.available ? [settingSearch(t, "guide.registration", "guide.registration", ["guide.enable", "guide.disable"])] : []),
    settingSearch(t, "guide.manual", "guide.title", ["guide.note"]),
  ];
}

export function GuideRegistrationView({ context, collapsed = false }: { context: DesignContext; collapsed?: boolean }) {
  const { model, prefs, setPrefs } = context;
  const t = model.t.value;
  const { available, busy, error } = model.guidePreference.value;
  return <>
    {available && !collapsed ? <Section settingId="guide.registration" title={t("guide.registration")}>
      <Button variant="ghost" aria-pressed={!prefs.value.guideOptOut} disabled={busy} onClick={() => setPrefs({ guideOptOut: !prefs.value.guideOptOut })}>{t(prefs.value.guideOptOut ? "guide.enable" : "guide.disable")}</Button>
      <p class="muted caption">{t("guide.restart")}</p>
      {error ? <Notice tone="bad">{error}</Notice> : null}
    </Section> : null}
    <div data-setting-id="guide.manual"><GuideCopy collapsed={collapsed} title={t("guide.title")} line={t("guide.line")} note={t("guide.note")} copy={t("code.copy")} copied={t("code.copied")} failed={t("guide.copyFailed")} /></div>
  </>;
}
