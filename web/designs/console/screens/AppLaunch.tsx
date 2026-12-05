import { useEffect, useState } from "preact/hooks";
import type { AppLaunchSpec } from "../../../data/src/app-catalogue";
import { formatLaunchQuery, parseLaunchQuery, type LaunchValues } from "../../../ui-core/src/app-launch-route";
import { Cancel } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";

export function launchQuery(spec: AppLaunchSpec, values: LaunchValues): string {
  return formatLaunchQuery(spec.params.map(param => param.name).filter(key => values[key] !== "").sort(), values);
}

export function AppLaunch({ model, name, folderField }: { model: AppModel; name: string;
  folderField(label: string, value: string, set: (value: string) => void): preact.ComponentChild }) {
  const owner = model.data.owner.value;
  const t = model.t.value;
  const [state, setState] = useState<{ spec?: AppLaunchSpec; error?: string }>({});
  const [draft, setDraft] = useState<LaunchValues>({});
  const [attempt, setAttempt] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const error = model.apps.openError.value;
  const route = model.route.value;
  useEffect(() => {
    if (owner.state !== "connected") return;
    const cancel = new Cancel();
    let retired = false;
    setState({});
    void model.ops.appsLaunchSpec(name, { cancel }).then(out => {
      if (retired || model.route.peek() !== route || model.data.owner.peek() !== owner) return;
      if (!out.ok) { setState({ error: out.error.message }); return; }
      if (out.value.name !== name) { setState({ error: t("apps.linkInvalid") }); return; }
      if (!out.value.params.length) model.navigate({ view: "apps", appName: name, appQuery: "" });
      else setState({ spec: out.value });
    });
    return () => { retired = true; cancel.cancel(); };
  }, [name, owner, model, route]);
  const spec = state.spec;
  if (state.error) return <Notice tone="bad">{state.error}</Notice>;
  if (!spec) return <Notice>{t("common.loading")}</Notice>;
  const change = (name: string, value: string) => { setAttempt(undefined); setInvalid(false); setDraft(values => ({ ...values, [name]: value })); };
  const refused = attempt !== undefined && error?.name === name && error.query === attempt ? error.message : undefined;
  return <form class="stack" aria-label={spec.title} onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    if (spec.params.some(param => param.required && !draft[param.name])) { setAttempt(undefined); setState({ spec, error: undefined }); return; }
    const query = launchQuery(spec, draft);
    if (!parseLaunchQuery(query).ok) { setInvalid(true); return; }
    setAttempt(query);
    setBusy(true);
    void model.apps.open(name, query).then(() => {
      if (model.route.peek() !== route || model.data.owner.peek() !== owner) return;
      setBusy(false);
      if (model.apps.tabs.peek().some(tab => tab.name === name && tab.query === query)) model.navigate({ view: "apps", appName: name, appQuery: query });
    });
  }}>
    <h2>{spec.title}</h2>
    {spec.params.map(param => {
      const value = Object.hasOwn(draft, param.name) ? draft[param.name]! : "";
      const label = param.required ? t("apps.required", { label: param.label }) : param.label;
      return <div key={param.name} class="stack"><span>{label}</span>{param.kind === "folder" ? folderField(label, value, next => change(param.name, next))
        : param.kind === "choice" ? <Field as="select" ariaLabel={label} value={value} required={param.required} onSelectChange={next => change(param.name, next)}
          options={[{ value: "", label: t("apps.chooseParam") }, ...param.choices]} /> : <Field ariaLabel={label} required={param.required} value={value} onInput={event => change(param.name, event.currentTarget.value)} />}</div>;
    })}
    {invalid || refused ? <Notice tone="bad">{invalid ? t("apps.linkInvalid") : refused}</Notice> : null}
    <div class="fieldrow"><Button type="submit" variant="primary" disabled={busy || spec.params.some(param => param.required && (!Object.hasOwn(draft, param.name) || !draft[param.name]))} disabledReason={t(busy ? "activity.actionPending" : "apps.requiredMissing")}>{t("apps.open")}</Button><Button onClick={() => model.navigate({ view: "apps" })}>{t("apps.cancelLaunch")}</Button></div>
  </form>;
}
