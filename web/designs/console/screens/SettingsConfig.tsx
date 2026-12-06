import { AgentCommandEditor, AgentConnectionCheck, type AgentConnectionCheckState } from "./AgentConnectionSettings";
import { tokenAmount } from "./usage-label";
import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown, CAPABILITY_CONFIG, formatRoute, CONNECTION_FIELDS, CONNECTION_SECRETS, fieldOf, isHidden, isHiddenName, showConfigValue, valueAt, type AppModel, type ConfigFacts, type ConfigFieldSpec, type MessageKey } from "../../../ui-core/src";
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

export function ConnectionDetail({ model, facts, name, settings, onRemove, toolbar }: { model: AppModel; facts: ConfigFacts; name: string; settings: ConnectionSetting[]; onRemove: (name: string, opener: HTMLElement) => void; toolbar?: ComponentChildren }) {
  const t = model.t.value;
  const editable = facts.file.valid;
  const values = facts.file.values ?? facts.loaded.values;
  if (valueAt(values, ["connections", name, "kind"]) === "agent") {
    const hash = facts.file.contentHash;
    const ready = model.config.agentReady(name, hash);
    const action = model.config.agentAction.value;
    const reply = model.config.agentReply.value;
    const receipt = ready && action?.name === name && action.hash === hash ? action.state : undefined;
    const command = valueAt(values, ["connections", name, "handler", "command"]);
    const failure = typeof receipt === "object" ? receipt.launchFailure : undefined;
    const executable = Array.isArray(command) && typeof command[0] === "string" ? command[0].split(/[\\/]/).at(-1) : undefined;
    const launchExplanation = failure?.kind === "not_found"
      ? t(/^shellboy-acp-client(?:\.exe)?$/i.test(executable ?? "") ? "agentConnection.launchMissingServices" : "agentConnection.launchMissing")
      : failure?.kind === "not_executable" ? t("agentConnection.launchNotExecutable")
      : failure?.kind === "exited"
        ? failure.code !== undefined ? t("agentConnection.launchExitCode", { status: failure.code })
          : failure.signal !== undefined ? t("agentConnection.launchExitSignal", { status: failure.signal }) : t("agentConnection.launchExited")
        : t("agentConnection.checkUnavailable");
    const state: AgentConnectionCheckState = receipt === "checking" ? { kind: "checking" }
      : receipt === "unavailable" || receipt === "refused" ? { kind: "result", launch: { kind: "cannotStart", explanation: t("agentConnection.checkUnavailable") } }
      : !receipt ? { kind: "idle" }
      : { kind: "result", launch: !receipt.launchable ? { kind: "cannotStart", explanation: launchExplanation }
        : !receipt.protocolSupported ? { kind: "incompatible" }
        : { kind: "ready", login: receipt.auth, canResume: receipt.resume, cwdChange: receipt.cwdChange } };
    return <><PageHeader title={name} toolbar={toolbar} />
      <SettingRow label={t("setup.svc.label")} control={t("agentConnection.provider")} />
      <AgentCommandEditor model={model} name={name} accepted={command} hash={hash} />
      <AgentConnectionCheck t={t} state={state} reply={reply?.name === name && reply.instance === model.config.agentDraftOwner() ? reply.state : undefined} disabled={!ready} onCheck={() => void model.config.checkAgent(name, hash)} onTryReply={() => void model.config.tryAgentReply(name, hash)} />
    </>;
  }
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
  onRemove(name: string, opener: HTMLElement): void;
}) {
  const t = model.t.value;
  const [confirmation, setConfirmation] = useState<HTMLElement>();
  const actionBody = useRef<HTMLDivElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const focusConfirm = useCallback((button: HTMLButtonElement | null) => button?.focus(), []);
  const action = model.config.connectionAction.value;
  const busy = action?.state === "testing" || action?.state === "clearing";
  const source = facts.loaded.credentialSource?.[name];
  const credential = source === "env" || source === "stored" || source === "none" ? source : "unknown";
  const confirming = credential === "stored" && !!confirmation;
  const hadActionFocus = !!actionBody.current?.contains(document.activeElement);
  const returnFocus = () => (visibleFocusTarget(confirmation) ?? visibleFocusTarget(checkButton.current))?.focus();
  const closeClear = () => { returnFocus(); setConfirmation(undefined); };
  useLayoutEffect(() => {
    if (!confirmation || confirming) return;
    setConfirmation(undefined);
    if (hadActionFocus && document.activeElement === document.body) returnFocus();
  }, [confirmation, confirming, hadActionFocus]);
  const disabledReason = t("activity.actionPending");
  const menu: MenuEntry[] = [
    ...(credential === "stored" && !confirming ? [{ key: "key", label: t("config.clearKey"), icon: "action.delete" as const, destructive: true,
      disabled: busy, disabledReason, focusAfterSelect: (opener: HTMLElement | null) => { if (opener) setConfirmation(opener); } }] : []),
    ...(facts.file.valid ? [{ key: "connection", label: t("config.removeConnection"), icon: "action.delete" as const, destructive: true,
      disabled: busy || model.config.fieldSaving.value, disabledReason, modalHandoff: true,
      onSelect: (opener: HTMLElement | null) => { if (opener) onRemove(name, opener); } }] : []),
  ];
  const values = facts.file.values ?? facts.loaded.values;
  const defaultModel = valueAt(values, ["default_model"]);
  const feedback = action?.name === name ? action : undefined;
  const check = feedback && (feedback.state === "testing" || feedback.state === "ok" || feedback.state === "failed" || feedback.state === "testUnavailable") ? feedback : undefined;
  const keyAction = check ? undefined : feedback;
  const checkFeedback = check?.failure ? <Rich text={t(`setup.test.fail.${check.failure}`, { status: check.status === undefined ? t("setup.status.none") : t("setup.status", { n: check.status }) })} />
    : t(check ? `config.action.${check.state}` : "config.checkIdle");
  const checkError = check?.state === "failed" || check?.state === "testUnavailable";
  return <>
    <PageHeader title={name} toolbar={toolbar} titleAction={menu.length ? <DetailActionMenu label={t("config.connectionActions", { name })} entries={menu} /> : undefined} />
    <div>
      {rows.main.map(row => <SettingRow key={row.settingId ?? row.label} settingId={row.settingId} label={row.label} description={row.note}
        control={row.control ?? (row.value === undefined ? t("common.notReadable") : row.mono ? <code>{row.value}</code> : row.value)} />)}
      {valueAt(values, ["default_connection"]) === name && <SettingRow label={t("set.models.defaultModel")} description={t("set.models.defaults")}
        read={typeof defaultModel === "string" ? <code>{defaultModel}</code> : t("config.noDefaultModel")}
        control={<Button variant="ghost" href={formatRoute({ view: "settings", section: "general" })}>{t("set.section.general")}</Button>} />}
      <SettingRow label={t("config.apiKey")} control={<span>{t(`config.keyValue.${credential}`)}</span>}
        feedback={<><div ref={actionBody}>{confirming && <><Notice tone="wait">{t("config.clearKeyWarning")}</Notice>
          <Button buttonRef={focusConfirm} variant="ghost" disabled={busy} disabledReason={disabledReason} onClick={() => { closeClear(); void model.config.clearCredential(name); }}>{t("config.confirmClear")}</Button>
          <Button variant="ghost" disabled={busy} disabledReason={disabledReason} onClick={closeClear}>{t("common.close")}</Button></>}</div>
          {keyAction && <SettingFeedbackLine text={t(`config.action.${keyAction.state}`)} undoLabel="" busy={busy} disabledReason="" />}
        </>} />
      <SettingRow label={t("config.connectionCheck")}
        control={<Button variant="ghost" buttonRef={checkButton} disabled={busy} disabledReason={disabledReason} onClick={() => void model.config.testConnection(name)}>{t("config.check")}</Button>}
        feedback={checkError ? <Notice tone="bad">{checkFeedback}</Notice> : <span role="status" aria-label={t("config.connectionCheck")}>{checkFeedback}</span>} />
    </div>
    <Disclosure touchTarget><summary>{t("config.connectionsAdvanced")}</summary>
      <FactList missing={t("common.notReadable")} facts={rows.advanced} />
    </Disclosure>
  </>;
}

/** The modal has its own lifetime, independent of the owner-driven row. */
export function ConnectionRemovalDialog({ model, name, opener, onClose, getSurvivingFocusTarget }: { model: AppModel; name: string; opener: HTMLElement; onClose: () => void; getSurvivingFocusTarget: () => HTMLElement | null }) {
  const t = model.t.value;
  const [phase, setPhase] = useState<"confirm" | "pending" | "required" | "failed" | "unconfirmed">("confirm");
  const removed = useRef(false);
  const pending = phase === "pending";
  const problem = phase === "required" ? "config.connectionRequired"
    : phase === "failed" ? "config.removeConnectionFailed"
    : phase === "unconfirmed" ? "config.removeConnectionUnconfirmed" : undefined;
  const remove = async () => {
    setPhase("pending");
    const result = await model.config.removeConnection(name);
    if (result === "removed") {
      removed.current = true;
      onClose();
    } else setPhase(result);
  };
  return <WorkSheet open role="alertdialog" dismissOnOutside={false} committedReturn
    close={{ label: t(phase === "confirm" ? "core.cancel" : "common.close"), placement: "compact-footer", focus: { transition: phase } }}
    title={t(phase === "unconfirmed" ? "config.connectionRemovalUnconfirmed" : problem ? "config.connectionNotRemoved" : "config.confirmRemoveConnection", { name })}
    onClose={onClose} getReturnFocusTarget={() => (pending || removed.current ? null : visibleFocusTarget(opener)) ?? getSurvivingFocusTarget()}
    footerActions={!problem ? <Button variant="stop-confirm" disabled={pending} disabledReason={t("activity.actionPending")} onClick={() => void remove()}>{t("config.removeConnection")}</Button> : null}>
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
