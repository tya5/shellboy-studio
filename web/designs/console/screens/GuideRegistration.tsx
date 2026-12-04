import { useEffect, useState } from "preact/hooks";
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
    ...(configuredInstructions(context).length ? [settingSearch(t, "guide.configured", "guide.configured", ["guide.configuredSource", "guide.configuredRemove"])] : []),
    settingSearch(t, "guide.manual", "guide.title", ["guide.note"]),
  ];
}

function configuredInstructions(context: DesignContext): string[] {
  const { value, error } = context.model.config.read.value;
  const paths = !error && value?.file.valid ? value.file.values?.extra_instructions : undefined;
  return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string") : [];
}

function AttachedServeLine({ context }: { context: DesignContext }) {
  const { model, readGuideServeLine } = context;
  const owner = model.data.owner.value;
  const phase = model.data.launcher.value?.phase;
  const instance = owner.state === "connected" && model.data.connection.value === "open"
    && (!phase || phase === "external" || phase === "stopped" || phase === "failed" || phase === "exited")
    ? owner.info.instance_id : undefined;
  const [line, setLine] = useState<string>();
  useEffect(() => {
    if (!instance || !readGuideServeLine) return;
    const request = new AbortController();
    void readGuideServeLine(request.signal).then(value => {
      if (!request.signal.aborted && value?.instance === instance) setLine(value.line);
    }).catch(() => { /* The optional copy line is unavailable. */ });
    return () => request.abort();
  }, [instance, readGuideServeLine]);
  if (!line) return null;
  const t = model.t.value;
  return <GuideCopy title={t("guide.serveTitle")} line={line} note={t("guide.serveNote")} copy={t("guide.serveCopy")} copied={t("code.copied")} failed={t("guide.copyFailed")} />;
}

export function GuideRegistrationView({ context, collapsed = false }: { context: DesignContext; collapsed?: boolean }) {
  const { model, setGuideEnabled } = context;
  const t = model.t.value;
  const preference = model.guidePreference.value;
  const paths = collapsed ? [] : configuredInstructions(context);
  const owner = model.data.owner.value;
  const phase = model.data.launcher.value?.phase;
  return <>
    {preference && !collapsed ? <Section settingId="guide.registration" title={t("guide.registration")}>
      <Button variant="ghost" aria-pressed={preference.enabled} disabled={preference.busy || !setGuideEnabled} disabledReason={t(preference.busy ? "guide.saving" : "guide.unavailable")} onClick={() => setGuideEnabled?.(!preference.enabled)}>{t(preference.enabled ? "guide.disable" : "guide.enable")}</Button>
      <p class="muted caption">{t("guide.restart")}</p>
      {preference.error ? <Notice tone="bad">{preference.error}</Notice> : null}
    </Section> : null}
    {paths.length ? <Section settingId="guide.configured" title={t("guide.configured")} sub={t("guide.configuredSource")}>
      <ul class="steps-list">{paths.map((path, index) => <li key={index}><code style={{ overflowWrap: "anywhere" }}>{path}</code></li>)}</ul>
      <p class="muted caption">{t("guide.configuredRemove")}</p>
    </Section> : null}
    <div data-setting-id="guide.manual"><GuideCopy collapsed={collapsed} title={t("guide.title")} line={t("guide.line")} note={t("guide.note")} copy={t("code.copy")} copied={t("code.copied")} failed={t("guide.copyFailed")} /></div>
    {!collapsed && !context.teamSession?.confirmed && owner.state === "connected" ? <AttachedServeLine key={`${owner.info.instance_id}/${phase}/${model.data.connection.value}`} context={context} /> : null}
  </>;
}
