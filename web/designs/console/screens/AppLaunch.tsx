import type { ComponentChild } from "preact";
import type { AppLaunchSpec } from "../../../data/src/app-catalogue";
import { formatLaunchQuery, type LaunchValues } from "../../../ui-core/src/app-launch-route";
import type { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { WorkSheet } from "../system/components/WorkSheet";

export function launchQuery(spec: AppLaunchSpec, values: LaunchValues): string {
  return formatLaunchQuery(spec.params.map(param => param.name).filter(key => values[key] !== "").sort(), values);
}

export function AppLaunch({ model, folderField, returnFocus }: { model: AppModel;
  returnFocus(): HTMLElement | null;
  folderField(label: string, value: string, set: (value: string) => void, error?: string): ComponentChild }) {
  const t = model.t.value;
  const state = model.apps.launch.value;
  if (!state || (!state.spec && !state.error)) return null;
  const { spec, draft, busy, error } = state;
  const valueOf = (key: string) => Object.hasOwn(draft, key) ? draft[key]! : "";
  const missing = spec?.params.some(param => param.required && !valueOf(param.name));
  const fieldError = error && spec?.params.find(param => (param.required && !valueOf(param.name)) ||
    (param.kind === "choice" && !!valueOf(param.name) && !param.choices.some(choice => choice.value === valueOf(param.name))));
  const unknown = spec && Object.keys(draft).filter(key => !spec.params.some(param => param.name === key));
  return <WorkSheet open committedReturn title={spec?.title ?? t("apps.open")} close={{ label: t("apps.cancelLaunch"), placement: "compact-footer" }}
    onClose={() => model.navigate({ view: "apps" })} getReturnFocusTarget={returnFocus}>
    {error && !fieldError ? <Notice tone="bad">{error}</Notice> : null}
    {unknown?.length ? <Notice>{t("apps.linkIgnored", { keys: unknown.join(", ") })}</Notice> : null}
    {spec && <form class="stack" aria-label={spec.title} onSubmit={event => {
      event.preventDefault();
      if (!busy && !missing) void model.apps.submitLaunch();
    }}>
      {spec.params.map(param => {
        const value = valueOf(param.name);
        const label = param.required ? t("apps.required", { label: param.label }) : param.label;
        const change = (next: string) => model.apps.editLaunch(param.name, next);
        const detail = fieldError === param ? error : undefined;
        if (param.kind === "folder") return <div key={param.name}>{folderField(label, value, change, detail)}</div>;
        if (param.kind === "choice") {
          const stale = value && !param.choices.some(choice => choice.value === value);
          return <Field key={param.name} as="select" label={label} value={value} required={param.required} error={detail} disabled={busy} onSelectChange={change}
            options={[{ value: "", label: t("apps.chooseParam") }, ...(stale ? [{ value, label: value, disabled: true }] : []), ...param.choices]} />;
        }
        return <Field key={param.name} label={label} required={param.required} value={value} error={detail} disabled={busy} onInput={event => change(event.currentTarget.value)} />;
      })}
      <div class="fieldrow"><Button type="submit" variant="primary" disabled={busy || !!missing} disabledReason={t(busy ? "activity.actionPending" : "apps.requiredMissing")}>{t("apps.open")}</Button></div>
    </form>}
  </WorkSheet>;
}
