import type { DesignContext } from "../../../ui-core/src/design";
import type { Translate } from "../../../ui-core/src/i18n";
import { IconButton } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/section/Section";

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
  return <Section t={t} subject="studio-updates" spec={{ title: t("studio.updates.title"), state: "ready", rows: [{
    family: "property", id: "updates", settingId: "studio.updates", label,
    value: { kind: "boolean", on: state.enabled }, help: { id: "studio-updates-help", text: t("studio.updates.hint") },
    feedback: updates.failed.value ? { kind: "status", message: t("studio.updates.failed") } : undefined,
    editor: { kind: "switch", label, describedBy: "studio-updates-help", on: state.enabled, disabled: updates.busy.value,
      disabledReason: t("activity.actionPending"), change: enabled => void updates.setEnabled(enabled) },
  }] }} />;
}
