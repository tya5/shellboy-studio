import type { ComponentChild } from "preact";
import type { AppModel } from "../../../ui-core/src";
import { appDocument } from "../../../ui-core/src/arrangement";
import { keptTitle } from "./AppPane";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { WorkSheet, type SheetOutcome } from "../system/components/WorkSheet";
import { ConnectionStatus, control, running, type Block } from "../system/connection-status";
import { useContext } from "preact/hooks";

export function AppLaunch({ model, folderField, returnFocus, onClose = () => model.navigate({ view: "apps" }) }: { model: AppModel;
  onClose?(): void;
  returnFocus(): HTMLElement | null;
  folderField(label: string, value: string, set: (value: string) => void, error?: string): ComponentChild }) {
  const t = model.t.value;
  const connectionStatus = useContext(ConnectionStatus);
  const state = model.apps.launch.value;
  if (!state || (!state.spec && !state.error)) return null;
  const { spec, draft, opening: busy, reading, error, readFailed, confirmed } = state;
  const lost: Block | undefined = model.connection.value !== "connected" ? { kind: "connection" } : undefined;
  // A kept spec is not proven: Open waits in place until the current instance has confirmed it (Studio #679).
  const proof: Block | undefined = confirmed ? undefined : lost ?? (reading ? { kind: "reading" } : { kind: "unavailable" });
  const formId = "app-launch-form";
  const valueOf = (key: string) => Object.hasOwn(draft, key) ? draft[key]! : "";
  const missing = spec?.params.some(param => param.required && !valueOf(param.name));
  const fieldError = error && spec?.params.some(param => param.name === state.field) ? state.field : undefined;
  const unknown = spec && Object.keys(draft).filter(key => !spec.params.some(param => param.name === key));
  // Only the refused read has a Retry; a refused Open is pressed again (Notice README).
  const outcome: SheetOutcome | undefined = error && !fieldError ? { kind: "refused", message: error,
    ...(readFailed && { action: { run: () => model.apps.retrySpec(),
      state: control(lost ?? (reading ? { kind: "running", words: t("common.loadingRows") } : undefined), connectionStatus).state } }) } : undefined;
  return <WorkSheet t={t} open committedReturn outcome={outcome} title={spec?.title ?? keptTitle(model, state.name) ?? t("apps.open")} close={{ placement: "compact-footer", focus: model.startSelection?.opened.value === appDocument(state.name, state.query) ? "sheet" : undefined, cancel: { label: t("apps.cancelLaunch") } }}
    confirmation={{ label: t("apps.open"), visible: !!spec, variant: "primary", form: formId, state: busy ? running(t("activity.actionPending")) : proof && control(proof, connectionStatus).state,
      reason: missing ? t("apps.requiredMissing") : undefined }}
    onClose={onClose} getReturnFocusTarget={returnFocus}>
    {unknown?.length ? <Notice>{t("apps.obsoleteFields", { keys: unknown.join(", ") })}</Notice> : null}
    {spec && <form id={formId} class="stack" aria-label={spec.title} onSubmit={event => {
      event.preventDefault();
      if (!busy && !missing) void model.apps.submitLaunch();
    }}>
      {spec.params.map(param => {
        const value = valueOf(param.name);
        const label = param.required ? t("apps.required", { label: param.label }) : param.label;
        const change = (next: string) => model.apps.editLaunch(param.name, next);
        const detail = fieldError === param.name ? error : undefined;
        if (param.kind === "folder") return <div key={param.name}>{folderField(label, value, change, detail)}</div>;
        if (param.kind === "choice") {
          const stale = value && !param.choices.some(choice => choice.value === value);
          return <Field key={param.name} as="select" label={label} value={value} required={param.required} error={detail} disabled={busy} onSelectChange={change}
            options={[{ value: "", label: t("apps.chooseParam") }, ...(stale ? [{ value, label: value, disabled: true }] : []), ...param.choices]} />;
        }
        return <Field key={param.name} label={label} required={param.required} value={value} error={detail} disabled={busy} onInput={event => change(event.currentTarget.value)} />;
      })}
    </form>}
  </WorkSheet>;
}
