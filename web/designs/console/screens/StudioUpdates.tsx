import type { DesignContext } from "../../../ui-core/src/design";
import type { Translate } from "../../../ui-core/src/i18n";
import { Section } from "../system/section/Section";
import { ACTION_PENDING, blocked } from "../system/connection-status";

/** The newer release the person has not dismissed; the bottom band slot shows it (Studio 552). */
export function pendingRelease(context: DesignContext): string | undefined {
  const state = context.model.data.releaseNotice.value;
  const version = state?.version;
  return state?.enabled && version && context.prefs.value.dismissedRelease !== version ? version : undefined;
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
    editor: { kind: "switch", label, describedBy: "studio-updates-help", on: state.enabled,
      ...blocked(updates.busy.value ? ACTION_PENDING : undefined, t), change: enabled => void updates.setEnabled(enabled) },
  }] }} />;
}
