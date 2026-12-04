import type { DesignContext } from "../../../ui-core/src/design";
import type { Translate } from "../../../ui-core/src/i18n";
import { IconButton } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";
import { Switch } from "../system/components/Switch";

export function ReleaseNotice({ context, t }: { context: DesignContext; t: Translate }) {
  const state = context.model.data.releaseNotice.value;
  const version = state?.version;
  if (!state?.enabled || !version || context.prefs.value.dismissedRelease === version) return null;
  return <Notice tone="advisory" actions={<>
    <a class="nav-link" href={`https://github.com/tya5/shellboy-studio/releases/tag/${version}`} target="_blank" rel="noopener noreferrer">{t("studio.updates.open")}</a>
    <IconButton glyph="settings.close" label={t("studio.updates.dismiss")} onClick={() => context.setPrefs({ dismissedRelease: version })} />
  </>}>{t("studio.updates.available", { version })}</Notice>;
}

export function StudioUpdates({ context, t }: { context: DesignContext; t: Translate }) {
  const updates = context.updates;
  const state = context.model.data.releaseNotice.value;
  if (!updates || !state) return null;
  const label = t("studio.updates.check");
  return <Section title={t("studio.updates.title")}>
    <SettingRow settingId="studio.updates" label={label} description={t("studio.updates.hint")}
      feedback={updates.failed.value ? <span role="status">{t("studio.updates.failed")}</span> : undefined}
      control={<Switch label={label} stateLabel={t(state.enabled ? "studio.startup.on" : "studio.startup.off")}
        checked={state.enabled} disabled={updates.busy.value} disabledReason={t("activity.actionPending")} onChange={enabled => void updates.setEnabled(enabled)} />} />
  </Section>;
}
