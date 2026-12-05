import { tokenAmount } from "./usage-label";
import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown, CAPABILITY_CONFIG, formatRoute, CONNECTION_FIELDS, CONNECTION_SECRETS, fieldOf, isHidden, isHiddenName, showConfigValue, valueAt, type AppModel, type ConfigFacts, type ConnectionIntent, type ConfigFieldSpec, type MessageKey } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { ButtonGroup } from "../system/components/ButtonGroup";
import { Check } from "../system/components/Check";
import { FactList, type Fact } from "../system/components/FactList";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { DetailActionMenu } from "../system/components/DetailActionMenu";
import type { MenuEntry } from "../system/components/Menu";
import { PageHeader } from "../system/components/PageHeader";
import { SettingRow } from "../system/components/SettingRow";
import { Disclosure } from "../system/components/Disclosure";
import { ConnectionModelList, ModelChooser, modelLabel, type ConnectionModel } from "../system/components/ModelPicker/ConnectionModelList";
import { visibleFocusTarget } from "../system/focus";
import { WorkSheet } from "../system/components/WorkSheet";
import { modelCatalogView, transitionModelCatalog, type CatalogDemand, type ModelCatalogState } from "./settings-model-state";
import { Rich } from "./Rich";

type T = AppModel["t"]["value"];

/** A row's value when it can't be edited. Hidden values stay words. */
export function configRowValue(t: T, facts: ConfigFacts, path: readonly string[]): string | undefined {
  const values = facts.file.values ?? facts.loaded.values;
  if (!values) return undefined;
  const v = valueAt(values, path);
  if (isHidden(v)) return t("config.hiddenValue");
  if (v === undefined || v === null) return t("config.notSet");
  return showConfigValue(v);
}

export function SettingFeedbackLine({ text, undoLabel, onUndo, busy, disabledReason }: { text: ComponentChildren; undoLabel: string; onUndo?: (() => void) | undefined; busy: boolean; disabledReason: string }) {
  return <div class="muted caption" role="status">{text}{onUndo ? <Button variant="ghost" disabled={busy} disabledReason={disabledReason} onClick={onUndo}>{undoLabel}</Button> : null}</div>;
}

/** What the running owner has, when the file says something else. */
export function SettingFeedback({ model, paths }: { model: AppModel; paths: readonly (readonly string[])[] }) {
  const t = model.t.value;
  const config = model.config;
  const facts = config.read.value.value;
  const field = fieldOf(paths[0]!);
  const saved = config.lastSaved.value?.field === field ? config.lastSaved.value : undefined;
  const error = config.fieldError.value?.field === field ? config.fieldError.value.reason : undefined;
  const differs = facts?.differing?.some((name) => paths.some((path) => fieldOf(path) === name));
  const restart = saved?.restartRequired ?? (differs === true ? true : undefined);
  const errorText = error === "number" ? t("config.badNumber") : error === "json" ? t("config.badJson") : error === "placeholder" ? t("config.badPlaceholder") : error;
  const text = config.pendingField.value === field ? t("common.loading") : errorText ?? (config.changedElsewhere.value === field ? t("config.changedElsewhere") : restart === undefined ? null : t(restart ? "config.restartOwner" : "config.applyNow"));
  return <SettingFeedbackLine text={text} undoLabel={t("config.undo")} disabledReason={t("activity.actionPending")} busy={config.fieldSaving.value} onUndo={saved?.undo.length && !errorText ? () => void config.undoLast() : undefined} />;
}

function HiddenControl({ model, path, label, json, t, name, onRemove }: { model: AppModel; path: readonly string[]; label: string; json: boolean; t: T; name?: string; onRemove?: () => void }) {
  const [replacing, setReplacing] = useState(false);
  const [raw, setRaw] = useState("");
  const field = fieldOf(path);
  const config = model.config;
  const error = config.fieldError.value?.field === field ? config.fieldError.value.reason : undefined;
  const busy = config.fieldSaving.value;
  const save = () => {
    if (!raw || busy) return;
    void config.saveField(path, raw, json ? "secret-json" : "secret");
    setRaw(""); setReplacing(false);
  };
  return <div class="stack"><div class="band">{name ? <code>{name}</code> : null}<span>{t("config.hiddenValue")}</span>{!replacing ? <Button variant="ghost" onClick={() => setReplacing(true)}>{t("config.replace")}</Button> : null}{onRemove ? <Button variant="ghost" disabled={busy} disabledReason={t("activity.actionPending")} onClick={onRemove}>{t("config.remove")}</Button> : null}</div>{replacing ? <Field ariaLabel={t("config.newValue") + ": " + label} type="password" autoComplete="new-password" placeholder={json ? t("config.enterJson") : t("config.newValue")} value={raw} disabled={busy} onInput={(e) => setRaw(e.currentTarget.value)} onKeyDown={(e) => { if (!isImeKeydown(e) && e.key === "Enter") save(); }} onBlur={save} /> : null}{error ? <Notice tone="bad">{error}</Notice> : null}</div>;
}

function RejectedTextField({ rejection, ...props }: Parameters<typeof Field>[0] & { rejection?: object }) {
  const [revision, setRevision] = useState(0);
  useEffect(() => { if (rejection) setRevision((previous) => previous + 1); }, [rejection]);
  return <Field key={revision} {...props} />;
}

/** The typed control for one key of the file. */
export function ConfigControl({ model, path, label, spec, describedBy }: { model: AppModel; path: readonly string[]; label: string; spec: ConfigFieldSpec; describedBy?: string }) {
  const t = model.t.value;
  const config = model.config;
  const facts = config.read.value.value;
  const field = fieldOf(path);
  const current = valueAt(facts?.file.values, path);
  const saving = config.fieldSaving.value;
  const error = config.fieldError.value?.field === field ? config.fieldError.value : undefined;
  const commit = (raw: string) => { if (!saving) void config.saveField(path, raw, spec.kind); };
  const disabled = saving || !facts?.file.valid;
  const disabledReason = t(saving ? "activity.actionPending" : "config.fileUnavailable");
  let control;
  if (spec.kind === "bool") control = <ButtonGroup label={label}><Button disabled={disabled} disabledReason={disabledReason} aria-pressed={current === true} onClick={() => commit("true")}>{t("config.on")}</Button><Button disabled={disabled} disabledReason={disabledReason} aria-pressed={current === false} onClick={() => commit("false")}>{t("config.off")}</Button>{spec.inherit ? <Button disabled={disabled || current === undefined} disabledReason={disabled ? disabledReason : t("config.alreadyInherited")} aria-pressed={current === undefined} onClick={() => void config.removeField(path)}>{t("config.inherit")}</Button> : null}</ButtonGroup>;
  else if (spec.kind === "choice") {
    const options = spec.options ?? Object.keys((facts?.file.values?.connections as Record<string, unknown> | undefined) ?? {});
    control = <ButtonGroup label={label}>{options.map((option) => <Button key={option} disabled={disabled} disabledReason={disabledReason} aria-pressed={current === option} onClick={() => commit(option)}>{option}</Button>)}</ButtonGroup>;
  } else if (spec.kind === "kinds") {
    const kinds = ["user", "summary", "assistant_response", "tool_result", "spill", "event"] as const;
    const selected = Array.isArray(current) ? current.filter((v): v is string => typeof v === "string") : [];
    control = <fieldset class="settings-checks" disabled={disabled}><legend>{label}</legend>{kinds.map((kind) => <Check key={kind} checked={selected.includes(kind)} onChange={(on) => commit((on ? [...selected, kind] : selected.filter((v) => v !== kind)).join(","))}>{t(`set.kind.${kind}`)}</Check>)}</fieldset>;
  } else {
    const raw = current === undefined || current === null ? "" : showConfigValue(current);
    control = <RejectedTextField rejection={error} ariaLabel={label} aria-describedby={describedBy} class="mono" inputMode={spec.kind === "int" ? "numeric" : undefined} placeholder={t("config.notSet")} value={raw} disabled={disabled} onKeyDown={(e) => { if (!isImeKeydown(e) && e.key === "Enter") commit(e.currentTarget.value); }} onBlur={(e) => { if (e.currentTarget.value !== raw) commit(e.currentTarget.value); }} />;
  }
  return <div class="stack">{control}<SettingFeedback model={model} paths={[path]} /></div>;
}

/** Entries whose values the owner hides: names, "set, hidden", replace, remove, add. */
export function SecretEntries({ model, path, label, json }: { model: AppModel; path: readonly string[]; label: string; json: boolean }) {
  const t = model.t.value;
  const facts = model.config.read.value.value;
  const values = facts?.file.values ?? facts?.loaded.values;
  const held = valueAt(values, path) as Record<string, unknown> | undefined;
  const names = Object.keys(held ?? {});
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  return <div class="stack">{names.length === 0 ? <span class="muted">{t("config.noEntries")}</span> : null}{names.map((entryName) => {
    const entry = [...path, entryName];
    if (isHiddenName(entryName)) return <div key={entryName}><code>{entryName}</code><div class="muted caption">{t("config.hiddenName")}</div></div>;
    return <HiddenControl key={entryName} model={model} path={entry} label={`${label}: ${entryName}`} json={json} t={t} name={entryName} onRemove={() => void model.config.removeField(entry)} />;
  })}{adding ? <div class="stack"><Field ariaLabel={`${label}: ${t("config.addName")}`} placeholder={t("config.addName")} value={name} onInput={(e) => setName(e.currentTarget.value)} />{name.trim() ? <HiddenAdd model={model} path={[...path, name.trim()]} label={label} json={json} t={t} onSaved={() => { setAdding(false); setName(""); }} /> : null}<Button variant="ghost" onClick={() => { setAdding(false); setName(""); }}>{t("common.close")}</Button></div> : <Button variant="ghost" onClick={() => setAdding(true)}>{t("config.add")}</Button>}</div>;
}

function HiddenAdd({ model, path, label, json, t, onSaved }: { model: AppModel; path: readonly string[]; label: string; json: boolean; t: T; onSaved: () => void }) {
  const [raw, setRaw] = useState("");
  const field = fieldOf(path);
  const error = model.config.fieldError.value?.field === field ? model.config.fieldError.value.reason : undefined;
  const save = () => { if (!raw) return; void model.config.saveField(path, raw, json ? "secret-json" : "secret"); onSaved(); };
  return <><Field ariaLabel={`${label}: ${t("config.newValue")}`} type="password" autoComplete="new-password" placeholder={json ? t("config.enterJson") : t("config.newValue")} value={raw} onInput={(e) => setRaw(e.currentTarget.value)} onKeyDown={(e) => { if (!isImeKeydown(e) && e.key === "Enter") save(); }} onBlur={save} />{error ? <Notice tone="bad">{error}</Notice> : null}</>;
}

/** The selected pair is always the one in the latest Core read. */
export function ConnectionModelRow({ model, path, modelPath, label }: { model: AppModel; path: readonly string[]; modelPath: readonly string[]; label: string }) {
  const t = model.t.value;
  const config = model.config;
  const readConnections = () => Object.keys(config.read.value.value?.file.values?.connections ?? {}).sort();
  const readChoice = () => {
    const values = config.read.value.value?.file.values;
    return { connection: String(valueAt(values, path) ?? ""), model: String(valueAt(values, modelPath) ?? "") };
  };
  return <ConnectionModelBinding readConnections={readConnections} owner={model.data.owner} ops={model.ops} t={t} label={label} saving={config.fieldSaving.value}
    readChoice={readChoice}
    onSave={next => void config.saveModelPair(path, modelPath, next.connection, next.model)}
    feedback={<SettingFeedback model={model} paths={[path, modelPath]} />} />;
}

export function ConnectionModelBinding({ readConnections, owner, ops, t, label, saving, readChoice, onSave, feedback }: {
  readConnections(): readonly string[]; owner: AppModel["data"]["owner"]; ops: Pick<AppModel["ops"], "modelList">; t: T; label: string; saving: boolean;
  readChoice(): ConnectionModel; onSave(choice: ConnectionModel): void; feedback?: ComponentChildren;
}) {
  const open = useSignal(false);
  return <ConnectionModelRowView view={{ open: open.value, t, label, saving, choice: readChoice(), hasConnections: !!readConnections().length }}
    onOpen={value => { open.value = value; }} feedback={feedback}
    catalog={open.value ? <ModelCatalog readConnections={readConnections} owner={owner} ops={ops} readChoice={readChoice} t={t} onSelect={next => { open.value = false; onSave(next); }} /> : null} />;
}

function ConnectionModelRowView({ view, onOpen, catalog, feedback }: {
  view: { open: boolean; t: T; label: string; saving: boolean; choice: ConnectionModel; hasConnections: boolean };
  onOpen(value: boolean): void; catalog?: ComponentChildren; feedback?: ComponentChildren;
}) {
  const { open, t, label, saving, choice, hasConnections } = view;
  return <div class="stack">
    <ModelChooser label={label} trigger={choice.connection && choice.model ? modelLabel(choice) : t("model.change")} open={open} disabled={saving || !hasConnections} disabledReason={t(saving ? "activity.actionPending" : "model.empty")} onToggle={() => onOpen(!open)} onClose={() => onOpen(false)}>
      {catalog}
      <Button variant="ghost" onClick={() => onOpen(false)}>{t("model.close")}</Button>
    </ModelChooser>
    {feedback}
  </div>;
}

function ModelCatalog({ readConnections, owner, ops, readChoice, t, onSelect }: {
  readConnections(): readonly string[]; owner: AppModel["data"]["owner"]; ops: Pick<AppModel["ops"], "modelList">; readChoice(): ConnectionModel; t: T;
  onSelect: (choice: ConnectionModel) => void;
}) {
  const state = useSignal<ModelCatalogState>({});
  const demand = { owner: owner.value, connections: readConnections() };
  const names = JSON.stringify(demand.connections);
  const readDemand = () => ({ owner: owner.peek(), connections: readConnections() });
  useEffect(() => {
    const { state: next } = transitionModelCatalog(state.peek(), readDemand(), { type: "load" });
    state.value = next;
    const { request } = next;
    if (!request) return;
    void Promise.all(request.connections.map(connection => ops.modelList({ connection }))).then(replies => {
      const results = replies.map(result => result.ok ? { models: result.value.models } : { models: [], error: result.error.message });
      state.value = transitionModelCatalog(state.peek(), readDemand(), { type: "result", request, results }).state;
    });
    return () => { state.value = transitionModelCatalog(state.peek(), readDemand(), { type: "retire", request }).state; };
  }, [demand.owner, names, ops]);
  return <ModelCatalogView state={state.value} demand={demand} current={readChoice()} t={t} onSelect={choice => {
    const next = transitionModelCatalog(state.peek(), readDemand(), { type: "select", rendered: demand, choice, configured: readChoice() });
    state.value = next.state;
    if (next.save) onSelect(next.save);
  }} />;
}

export function ModelCatalogView({ state, demand, current, t, onSelect }: {
  state: ModelCatalogState; demand: CatalogDemand; current: ConnectionModel; t: T; onSelect(choice: ConnectionModel): void;
}) {
  const catalog = modelCatalogView(state, demand, current);
  return <>
    <ConnectionModelList choices={catalog.choices} selected={current} searchLabel={t("model.search")} emptyLabel={catalog.loading ? t("common.loading") : t("model.empty")} onSelect={onSelect} />
    {catalog.errors.map((error, index) => <Notice key={index} tone="bad">{error}</Notice>)}
  </>;
}

type ConnectionField = typeof CONNECTION_FIELDS[number] | typeof CONNECTION_SECRETS[number];

export function connectionSettings(names: string[], editable: boolean) {
  return names.flatMap(name => [...CONNECTION_FIELDS, ...(editable ? CONNECTION_SECRETS : [])].map((field: ConnectionField) => {
    const path = ["connections", name, field.key];
    const notes: MessageKey[] = field.key === "api_key_env" ? ["config.keyNote"] : field.key === "max_tokens" ? ["config.outputTokensNote"] : "inheritNote" in field ? [field.inheritNote] : [];
    return { name, path, field, settingId: fieldOf(path), label: `config.conn.${field.key}` as const, notes };
  }));
}

type ConnectionSetting = ReturnType<typeof connectionSettings>[number];

export function ConnectionDetail({ model, facts, name, settings, onRemove, toolbar }: { model: AppModel; facts: ConfigFacts; name: string; settings: ConnectionSetting[]; onRemove: (intent: ConnectionIntent, opener: HTMLElement) => void; toolbar?: ComponentChildren }) {
  const t = model.t.value;
  const editable = facts.file.valid;
  const values = facts.file.values ?? facts.loaded.values;
  const rows: Record<ConnectionField["placement"], Fact[]> = { main: [], advanced: [] };
  for (const { name: connection, path, field, settingId, label: labelKey } of settings) {
    if (connection !== name) continue;
    const label = t(labelKey);
    if ("json" in field) {
      rows[field.placement].push({ settingId, label, control: <SecretEntries model={model} path={path} label={label} json={field.json} /> });
      continue;
    }
    const { key, kind } = field;
    const env = key === "api_key_env" ? valueAt(values, path) : undefined;
    const describedBy = key === "max_tokens" ? `connection-output-tokens-${encodeURIComponent(name)}` : undefined;
    const note = key === "api_key_env" ? <>{t("config.keyNote")} {typeof env === "string" && facts.credentialSet[env] !== undefined ? t(facts.credentialSet[env] ? "config.envSet" : "config.envUnset") : null}</> : describedBy ? <span id={describedBy}>{t("config.outputTokensNote")}</span> : "inheritNote" in field ? t(field.inheritNote) : undefined;
    const tokenLimit = key === "max_tokens" ? valueAt(values, path) : undefined;
    rows[field.placement].push({ settingId, label, note, ...(editable
      ? { control: <ConfigControl model={model} path={path} label={label} describedBy={describedBy} spec={{ kind, ...("options" in field ? { options: field.options } : {}), ...("inherit" in field ? { inherit: field.inherit } : {}) }} /> }
      : { mono: true, value: typeof tokenLimit === "number" ? tokenAmount(t, tokenLimit, model.lang.value) : configRowValue(t, facts, path) }) });
  }
  return <ConnectionDetailRows model={model} name={name} facts={facts} rows={rows} toolbar={toolbar} onRemove={onRemove} />;
}

function ConnectionDetailRows({ model, name, facts, rows, toolbar, onRemove }: {
  model: AppModel; name: string; facts: ConfigFacts; rows: {main: Fact[]; advanced: Fact[]}; toolbar?: ComponentChildren;
  onRemove(intent: ConnectionIntent, opener: HTMLElement): void;
}) {
  const t = model.t.value;
  const [keyIntent, setKeyIntent] = useState<{ kind: "edit" | "clear"; intent: ConnectionIntent; opener: HTMLElement }>();
  const [refusal, setRefusal] = useState<{ name: string; action: ConnectionIntent["action"]; reason: MessageKey; opener?: HTMLElement }>();
  const actionBody = useRef<HTMLDivElement>(null);
  const keyButton = useRef<HTMLButtonElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const focusConfirm = useCallback((button: HTMLButtonElement | null) => button?.focus(), []);
  const editor = model.config;
  const check = editor.connectionAdmission(name, "check");
  const writeKey = editor.connectionAdmission(name, "setKey");
  const clearKey = editor.connectionAdmission(name, "clearKey");
  const removeConnection = editor.connectionAdmission(name, "remove");
  const credential = writeKey.source;
  const currentIntent = keyIntent && (keyIntent.kind === "edit" ? writeKey.intent.scope : clearKey.intent.scope) === keyIntent.intent.scope ? keyIntent : undefined;
  const reasonText = (reason: MessageKey | undefined) => reason ? t(reason) : "";
  const confirming = currentIntent?.kind === "clear";
  const keyEditor = currentIntent?.kind === "edit";
  const active = model.config.connectionAction.value;
  const keyAction = active?.name === name ? active : undefined;
  const hadActionFocus = !!actionBody.current?.contains(document.activeElement);
  function returnKeyFocus(opener: HTMLElement | undefined) {
    (visibleFocusTarget(opener) ?? visibleFocusTarget(keyButton.current) ?? visibleFocusTarget(checkButton.current))?.focus();
  }
  useLayoutEffect(() => {
    if (!keyIntent || currentIntent) return;
    setKeyIntent(undefined);
    if (hadActionFocus && document.activeElement === document.body) returnKeyFocus(keyIntent.opener);
  }, [keyIntent, currentIntent, hadActionFocus]);
  const closeKey = () => { returnKeyFocus(currentIntent?.opener); setKeyIntent(undefined); };
  function report(intent: ConnectionIntent, reason: MessageKey | undefined, opener?: HTMLElement) {
    setRefusal(reason ? { name: intent.name, action: intent.action, reason, ...(opener ? { opener } : {}) } : undefined);
  }
  useLayoutEffect(() => {
    if (refusal?.name === name && refusal.opener && !visibleFocusTarget(refusal.opener) && document.activeElement === document.body) {
      returnKeyFocus(undefined);
    }
  }, [refusal, name]);
  function openIntent(intent: ConnectionIntent, opener: HTMLElement | null, establish: (opener: HTMLElement) => void): boolean {
    if (!opener) return false;
    const reason = editor.establishConnectionIntent(intent);
    report(intent, reason, opener);
    if (reason) return false;
    establish(opener);
    return true;
  }
  const refusalFor = (check: boolean) => refusal?.name === name && (refusal.action === "check") === check
    ? <Notice tone="wait">{t(refusal.reason)}</Notice> : null;
  const menu: MenuEntry[] = [
    ...(clearKey.visible ? [{ key: "key", label: t("config.clearKey"), icon: "action.delete" as const, destructive: true,
      disabled: !!clearKey.reason, disabledReason: reasonText(clearKey.reason), selectionFocus: "transfer" as const,
      onSelect: (opener: HTMLElement | null) => openIntent(clearKey.intent, opener, from => setKeyIntent({ kind: "clear", intent: clearKey.intent, opener: from })) }] : []),
    ...(removeConnection.visible ? [{ key: "connection", label: t("config.removeConnection"), icon: "action.delete" as const, destructive: true,
      disabled: !!removeConnection.reason, disabledReason: reasonText(removeConnection.reason), selectionFocus: "transfer" as const,
      onSelect: (opener: HTMLElement | null) => openIntent(removeConnection.intent, opener, from => onRemove(removeConnection.intent, from)) }] : []),
  ];
  const values = facts.file.values ?? facts.loaded.values;
  const defaultModel = valueAt(values, ["default_model"]);
  const checkAction = model.config.connectionCheck(name);
  return <>
    <PageHeader title={name} toolbar={toolbar} titleAction={menu.length ? <DetailActionMenu label={t("config.connectionActions", { name })} entries={menu} /> : undefined} />
    <div>
      {rows.main.map(row => <SettingRow key={row.settingId ?? row.label} settingId={row.settingId} label={row.label} description={row.note}
        control={row.control ?? (row.value === undefined ? t("common.notReadable") : row.mono ? <code>{row.value}</code> : row.value)} />)}
      {valueAt(values, ["default_connection"]) === name && <SettingRow label={t("set.models.defaultModel")} description={t("set.models.defaults")}
        read={typeof defaultModel === "string" ? <code>{defaultModel}</code> : t("config.noDefaultModel")}
        control={<Button variant="ghost" href={formatRoute({ view: "settings", section: "general" })}>{t("set.section.general")}</Button>} />}
      <SettingRow label={t("config.apiKey")} read={t(`config.keyValue.${credential}`)}
        control={writeKey.visible ? <Button variant="ghost" buttonRef={keyButton} aria-expanded={keyEditor} disabled={!!writeKey.reason || confirming}
          disabledReason={reasonText(writeKey.reason)} onClick={event => {
            if (keyEditor) { closeKey(); return; }
            openIntent(writeKey.intent, event.currentTarget, opener => setKeyIntent({ kind: "edit", intent: writeKey.intent, opener }));
          }}>{t(credential === "stored" ? "config.replace" : "config.setKey")}</Button> : null}
        feedback={<><div ref={actionBody}>
          {keyEditor && !confirming && <form class="stack" onSubmit={event => {
            event.preventDefault();
            const input = event.currentTarget.querySelector<HTMLInputElement>('input[type="password"]');
            if (!input?.value) return;
            const started = editor.setCredential(currentIntent.intent, input.value);
            report(currentIntent.intent, "reason" in started ? started.reason : undefined);
            if ("reason" in started) return;
            input.value = "";
            closeKey();
          }}><Field label={t("share.keyLabel", { name })} help={t("share.keyNote")} type="password" autoComplete="new-password" autoFocus required />
            <Button type="submit" variant="primary" disabled={!!writeKey.reason} disabledReason={reasonText(writeKey.reason)}>{t("share.saveKey")}</Button>
            <Button variant="ghost" onClick={closeKey}>{t("common.close")}</Button>
          </form>}
          {confirming && <><Notice tone="wait">{t("config.clearKeyWarning")}</Notice><Button buttonRef={focusConfirm} variant="ghost" disabled={!!clearKey.reason} disabledReason={reasonText(clearKey.reason)} onClick={() => { const started = editor.clearCredential(currentIntent.intent); report(currentIntent.intent, "reason" in started ? started.reason : undefined); if (!("reason" in started)) closeKey(); }}>{t("config.confirmClear")}</Button>
            <Button variant="ghost" onClick={closeKey}>{t("common.close")}</Button></>}
          </div>
          {refusalFor(false)}
          {keyAction && <SettingFeedbackLine text={t(`config.action.${keyAction.state}`)} undoLabel="" busy={false} disabledReason="" />}
        </>} />
      <SettingRow label={t("config.connectionCheck")}
        control={<Button variant="ghost" buttonRef={checkButton} disabled={!!check.reason} disabledReason={reasonText(check.reason)} onClick={() => { const started = editor.testConnection(check.intent); report(check.intent, "reason" in started ? started.reason : undefined); }}>{t("config.check")}</Button>}
        feedback={<>{refusalFor(true)}<span role="status" aria-label={t("config.connectionCheck")}>{checkAction?.failure ? <Rich text={t(`setup.test.fail.${checkAction.failure}`, { status: checkAction.status === undefined ? t("setup.status.none") : t("setup.status", { n: checkAction.status }) })} />
          : t(checkAction ? `config.action.${checkAction.state}` : "config.checkIdle")}</span></>} />
    </div>
    <Disclosure touchTarget><summary>{t("config.connectionsAdvanced")}</summary>
      <FactList missing={t("common.notReadable")} facts={rows.advanced} />
    </Disclosure>
  </>;
}

/** The modal has its own lifetime, independent of the owner-driven row. */
export function ConnectionRemovalDialog({ model, intent, opener, onClose, getSurvivingFocusTarget }: { model: AppModel; intent: ConnectionIntent; opener: HTMLElement; onClose: () => void; getSurvivingFocusTarget: () => HTMLElement | null }) {
  const t = model.t.value;
  const [phase, setPhase] = useState<"confirm" | "pending" | "required" | "failed" | "unconfirmed">("confirm");
  const [refusal, setRefusal] = useState<MessageKey>();
  const { name, scope } = intent;
  const removed = useRef(false);
  const pending = phase === "pending";
  const problem = phase === "required" ? "config.connectionRequired"
    : phase === "failed" ? "config.removeConnectionFailed"
    : phase === "unconfirmed" ? "config.removeConnectionUnconfirmed" : undefined;
  const admission = model.config.connectionAdmission(name, "remove", scope);
  const remove = async () => {
    const started = model.config.removeConnection(intent);
    if ("reason" in started) { setRefusal(started.reason); return; }
    setRefusal(undefined);
    setPhase("pending");
    const result = await started.settled;
    if (result === "removed") {
      removed.current = true;
      onClose();
    } else setPhase(result);
  };
  return <WorkSheet open role="alertdialog" dismissOnOutside={false} committedReturn
    close={{ label: t(phase === "confirm" ? "core.cancel" : "common.close"), placement: "compact-footer", focus: { transition: phase } }}
    title={t(phase === "unconfirmed" ? "config.connectionRemovalUnconfirmed" : problem ? "config.connectionNotRemoved" : "config.confirmRemoveConnection", { name })}
    onClose={onClose} getReturnFocusTarget={() => (pending || removed.current ? null : visibleFocusTarget(opener)) ?? getSurvivingFocusTarget()}
    footerActions={!problem ? <Button variant="stop-confirm" disabled={pending || !!admission.reason} disabledReason={pending ? t("activity.actionPending") : admission.reason ? t(admission.reason) : ""} onClick={() => void remove()}>{t("config.removeConnection")}</Button> : null}>
    {refusal && <Notice tone="wait">{t(refusal)}</Notice>}
    {problem ? <Notice tone="bad">{t(problem, { name })}</Notice>
      : <div>{t("config.removeConnectionBody", { name })}</div>}
  </WorkSheet>;
}

/** Select the first-read status or the settled configuration content. */
export function ConfigPanel({ model, children }: { model: AppModel; children: ComponentChildren }) {
  const t = model.t.value;
  const supported = model.data.capabilities.value.includes(CAPABILITY_CONFIG);
  const read = model.config.read.value;
  const facts = read.value;
  if (supported && read.loading && !facts && !read.error) return <p class="muted" role="status">{t("common.loading")}</p>;
  return <>
    {!supported ? <Notice><Rich text={t("config.unavailable")} /></Notice> : read.error ? <Notice tone="bad">{t("config.readonlyError")}</Notice> : null}
    {supported && facts && !facts.file.valid ? <Notice tone="bad">{t("config.invalid", { error: facts.file.error ?? "" })}</Notice> : null}
    {children}
  </>;
}
