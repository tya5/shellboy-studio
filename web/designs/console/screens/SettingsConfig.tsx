import { AgentCommandEditor, AgentConnectionCheck, agentLaunchExplanation, type AgentConnectionCheckState } from "./AgentConnectionSettings";
import { tokenAmount } from "./usage-label";
import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { isImeKeydown, CAPABILITY_CONFIG, formatRoute, CONNECTION_FIELDS, CONNECTION_SECRETS, fieldOf, isHidden, isHiddenName, showConfigValue, valueAt, type AppModel, type ConfigFacts, type ConfigFieldSpec, type ConnectionAdmission, type ConnectionIntent, type ConnectionReceipt, type MessageKey } from "../../../ui-core/src";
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

function admissionLabel(t: T, admission: ConnectionAdmission): string {
  switch (admission) {
    case "ready": return "";
    case "busy": return t("activity.actionPending");
    case "waiting": return t("common.loading");
    case "unavailable": return t("config.fileUnavailable");
    case "expired": return t("config.targetExpired");
  }
}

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

export function receiptLabel(model: AppModel, receipt: ConnectionReceipt): string {
  const t = model.t.value;
  if (receipt.validation) return t(receipt.validation === "json" ? "config.badJson" : receipt.validation === "number" ? "config.badNumber" : "config.badPlaceholder");
  switch (model.config.connectionReceiptState(receipt)) {
    case "expired": return t("config.targetExpired");
    case "written": return t("config.writtenNotVerified");
    case "notSent": return t("config.notSent");
    case "unconfirmed": return t("config.sentUnconfirmed");
    case "rejected": return receipt.error?.message ?? t("config.action.failed");
    case "confirmed": return t(receipt.intent.kind === "clear" ? "config.action.cleared" : "config.saved");
    default: return t("activity.actionPending");
  }
}

function ConnectionSecretField({ model, intent, label, json, onClose }: { model: AppModel; intent: ConnectionIntent; label: string; json: boolean; onClose(): void }) {
  const t = model.t.value;
  const [raw, setRaw] = useState("");
  const submittedByEnter = useRef(false);
  const config = model.config;
  const admission = config.connectionAdmission(intent.name, intent.kind, intent);
  const receipt = intent.receipt.value;
  const expired = receipt?.state === "expired" || admission === "expired" && (!receipt || receipt.state === "notSent" || receipt.state === "queued");
  const busy = receipt !== undefined && receipt.state !== "notSent";
  useLayoutEffect(() => { if (expired) setRaw(""); }, [expired]);
  const submit = () => { if (raw && !expired) void config.submitConnectionAction(intent, { raw, kind: json ? "secret-json" : "secret" }, () => setRaw("")); };
  return <>{!expired && <Field ariaLabel={label} type="password" autoComplete="new-password" placeholder={json ? t("config.enterJson") : t("config.newValue")} value={raw} disabled={admission !== "ready" || busy} onInput={e => { submittedByEnter.current = false; setRaw(e.currentTarget.value); }} onKeyDown={e => { if (!isImeKeydown(e) && e.key === "Enter") { submittedByEnter.current = true; submit(); } }} onBlur={() => { if (!submittedByEnter.current) submit(); submittedByEnter.current = false; }} />}
    {expired ? <Notice tone="wait">{t("config.targetExpired")}</Notice> : receipt ? <span role="status">{receiptLabel(model, receipt)}</span> : null}{(expired || busy) && <Button variant="ghost" onClick={onClose}>{t("common.close")}</Button>}</>;
}

function HiddenControl({ model, path, label, json, t, name }: { model: AppModel; path: readonly string[]; label: string; json: boolean; t: T; name: string }) {
  const [intent, setIntent] = useState<ConnectionIntent>();
  const config = model.config;
  const availability = config.connectionAdmission(path[1]!, "edit");
  const open = () => config.openConnectionAction(path[1]!, "edit", path);
  return <div class="stack"><div class="band"><code>{name}</code><span>{t("config.hiddenValue")}</span>{!intent ? <Button variant="ghost" disabled={availability !== "ready"} disabledReason={admissionLabel(t, availability)} onClick={() => { const next = open(); if (next) setIntent(next); }}>{t("config.replace")}</Button> : null}<Button variant="ghost" disabled={availability !== "ready"} disabledReason={admissionLabel(t, availability)} onClick={() => { const next = open(); if (next) void config.submitConnectionAction(next); }}>{t("config.remove")}</Button></div>
    {intent && <ConnectionSecretField model={model} intent={intent} label={t("config.newValue") + ": " + label} json={json} onClose={() => { config.closeConnectionAction(intent); setIntent(undefined); }} />}</div>;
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
  const connection = path[0] === "connections" ? path[1] : undefined;
  const opening = useRef<ConnectionIntent>();
  const availability = connection ? config.connectionAdmission(connection, "edit") : undefined;
  const open = () => connection ? config.openConnectionAction(connection, "edit", path) : undefined;
  const saving = config.fieldSaving.value;
  const error = config.fieldError.value?.field === field ? config.fieldError.value : undefined;
  const commit = (raw: string, text = false) => {
    if (connection) {
      const intent = text ? opening.current : open();
      if (intent) void config.submitConnectionAction(intent, { raw, kind: spec.kind });
    } else if (!saving) void config.saveField(path, raw, spec.kind);
  };
  const disabled = availability ? availability !== "ready" : saving || !facts?.file.valid;
  const disabledReason = availability ? admissionLabel(t, availability) : t(saving ? "activity.actionPending" : "config.fileUnavailable");
  const receipt = connection ? config.settingsReceipt.value : undefined;
  const shown = receipt && receipt.intent.kind !== "check" && fieldOf(receipt.intent.path) === field && config.connectionReceiptBelongs(receipt) ? receipt : undefined;
  let control;
  if (spec.kind === "bool") control = <ButtonGroup label={label}><Button disabled={disabled} disabledReason={disabledReason} aria-pressed={current === true} onClick={() => commit("true")}>{t("config.on")}</Button><Button disabled={disabled} disabledReason={disabledReason} aria-pressed={current === false} onClick={() => commit("false")}>{t("config.off")}</Button>{spec.inherit ? <Button disabled={disabled || current === undefined} disabledReason={disabled ? disabledReason : t("config.alreadyInherited")} aria-pressed={current === undefined} onClick={() => { if (!connection) void config.removeField(path); else { const intent = open(); if (intent) void config.submitConnectionAction(intent); } }}>{t("config.inherit")}</Button> : null}</ButtonGroup>;
  else if (spec.kind === "choice") {
    const options = spec.options ?? Object.keys((facts?.file.values?.connections as Record<string, unknown> | undefined) ?? {});
    control = <ButtonGroup label={label}>{options.map((option) => <Button key={option} disabled={disabled} disabledReason={disabledReason} aria-pressed={current === option} onClick={() => commit(option)}>{option}</Button>)}</ButtonGroup>;
  } else if (spec.kind === "kinds") {
    const kinds = ["user", "summary", "assistant_response", "tool_result", "spill", "event"] as const;
    const selected = Array.isArray(current) ? current.filter((v): v is string => typeof v === "string") : [];
    control = <fieldset class="settings-checks" disabled={disabled}><legend>{label}</legend>{kinds.map((kind) => <Check key={kind} checked={selected.includes(kind)} onChange={(on) => commit((on ? [...selected, kind] : selected.filter((v) => v !== kind)).join(","))}>{t(`set.kind.${kind}`)}</Check>)}</fieldset>;
  } else {
    const raw = current === undefined || current === null ? "" : showConfigValue(current);
    control = <RejectedTextField rejection={shown?.state === "rejected" || shown?.state === "expired" ? shown : error} ariaLabel={label} aria-describedby={describedBy} class="mono" inputMode={spec.kind === "int" ? "numeric" : undefined} placeholder={t("config.notSet")} value={raw} disabled={disabled} onFocus={() => { opening.current = open(); }} onKeyDown={(e) => { if (!isImeKeydown(e) && e.key === "Enter") commit(e.currentTarget.value, true); }} onBlur={(e) => { if (e.currentTarget.value !== raw) commit(e.currentTarget.value, true); opening.current = undefined; }} />;
  }
  const undo = shown?.undo && config.connectionReceiptState(shown) === "confirmed" ? shown : undefined;
  return <div class="stack">{control}{connection ? shown && <SettingFeedbackLine text={receiptLabel(model, shown)} undoLabel={t("config.undo")} busy={disabled} disabledReason={disabledReason} onUndo={undo ? () => {
    const intent = config.openConnectionAction(connection, "undo", path, undo);
    if (intent) void config.submitConnectionAction(intent);
  } : undefined} /> : <SettingFeedback model={model} paths={[path]} />}</div>;
}

/** Entries whose values the owner hides: names, "set, hidden", replace, remove, add. */
export function SecretEntries({ model, path, label, json }: { model: AppModel; path: readonly string[]; label: string; json: boolean }) {
  const t = model.t.value;
  const facts = model.config.read.value.value;
  const values = facts?.file.values ?? facts?.loaded.values;
  const held = valueAt(values, path) as Record<string, unknown> | undefined;
  const names = Object.keys(held ?? {});
  const [name, setName] = useState("");
  const [opening, setOpening] = useState<ConnectionIntent>();
  const config = model.config;
  const availability = config.connectionAdmission(path[1]!, "edit");
  const expired = opening && config.connectionAdmission(opening.name, "edit", opening) === "expired";
  const intent = useRef<ConnectionIntent>();
  const close = () => { if (intent.current) config.closeConnectionAction(intent.current); setOpening(undefined); setName(""); };
  return <div class="stack">{names.length === 0 ? <span class="muted">{t("config.noEntries")}</span> : null}{names.map(entryName => {
    const entry = [...path, entryName];
    if (isHiddenName(entryName)) return <div key={entryName}><code>{entryName}</code><div class="muted caption">{t("config.hiddenName")}</div></div>;
    return <HiddenControl key={entryName} model={model} path={entry} label={`${label}: ${entryName}`} json={json} t={t} name={entryName} />;
  })}{opening ? <div class="stack">{expired ? <Notice tone="wait">{t("config.targetExpired")}</Notice> : <><Field ariaLabel={`${label}: ${t("config.addName")}`} placeholder={t("config.addName")} value={name} onInput={e => {
    const next = e.currentTarget.value;
    intent.current = next.trim() && !names.includes(next.trim()) ? config.bindConnectionField(opening, [...path, next.trim()]) : undefined;
    setName(next);
  }} />{intent.current && <ConnectionSecretField key={name.trim()} model={model} intent={intent.current} label={`${label}: ${t("config.newValue")}`} json={json} onClose={close} />}</>}<Button variant="ghost" onClick={close}>{t("common.close")}</Button></div> : <Button variant="ghost" disabled={availability !== "ready"} disabledReason={admissionLabel(t, availability)} onClick={() => {
    const next = config.openConnectionAction(path[1]!, "edit", path);
    if (next) { intent.current = undefined; setOpening(next); }
  }}>{t("config.add")}</Button>}</div>;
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

export type ConnectionConfirmation = { intent: ConnectionIntent; opener: HTMLElement };

export function ConnectionDetail({ model, facts, name, settings, onRemove, onClear, clear, closeClear, toolbar }: { model: AppModel; facts?: ConfigFacts; name: string; settings: ConnectionSetting[]; onRemove: (name: string, opener: HTMLElement, intent: ConnectionIntent) => void; onClear?: (confirmation: ConnectionConfirmation) => void; clear?: ConnectionConfirmation | undefined; closeClear?: () => void; toolbar?: ComponentChildren }) {
  const t = model.t.value;
  const editable = facts?.file.valid === true;
  const values = facts?.file.values ?? facts?.loaded.values;
  if (facts && valueAt(values, ["connections", name, "kind"]) === "agent" && !clear) {
    const hash = facts.file.contentHash;
    const ready = model.config.agentReady(name, hash);
    const action = model.config.agentAction.value;
    const reply = model.config.agentReply.value;
    const receipt = ready && action?.name === name && action.hash === hash ? action.state : undefined;
    const command = valueAt(values, ["connections", name, "handler", "command"]);
    const failure = typeof receipt === "object" ? receipt.launchFailure : undefined;
    const state: AgentConnectionCheckState = receipt === "checking" ? { kind: "checking" }
      : receipt === "unavailable" || receipt === "refused" ? { kind: "result", launch: { kind: "cannotStart", explanation: t("agentConnection.checkUnavailable") } }
      : !receipt ? { kind: "idle" }
      : { kind: "result", launch: !receipt.launchable ? { kind: "cannotStart", explanation: agentLaunchExplanation(t, command, failure) }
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
    if (connection !== name || !facts) continue;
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
  return <ConnectionDetailRows model={model} name={name} facts={facts} rows={rows} toolbar={toolbar} onRemove={onRemove} onClear={onClear} clear={clear} closeClear={closeClear} />;
}

function ConnectionDetailRows({ model, name, facts, rows, toolbar, onRemove, onClear, clear, closeClear }: {
  model: AppModel; name: string; facts?: ConfigFacts | undefined; rows: {main: Fact[]; advanced: Fact[]}; toolbar?: ComponentChildren;
  onRemove(name: string, opener: HTMLElement, intent: ConnectionIntent): void; onClear?: ((confirmation: ConnectionConfirmation) => void) | undefined;
  clear?: ConnectionConfirmation | undefined; closeClear?: (() => void) | undefined;
}) {
  const t = model.t.value;
  const config = model.config;
  const checkButton = useRef<HTMLButtonElement>(null);
  const source = facts?.loaded.credentialSource?.[name];
  const credential = source === "env" || source === "stored" || source === "none" ? source : "unknown";
  const clearAdmission = config.connectionAdmission(name, "clear");
  const removeAdmission = config.connectionAdmission(name, "remove");
  const establish = (kind: "clear" | "remove") => {
    const intent = config.openConnectionAction(name, kind);
    return (opener: HTMLElement | null) => {
      if (!opener || !intent || config.connectionAdmission(name, kind, intent) !== "ready" || kind === "clear" && !onClear) return false;
      if (kind === "clear") onClear?.({ intent, opener }); else onRemove(name, opener, intent);
      return true;
    };
  };
  const menu: MenuEntry[] = [
    ...(credential === "stored" && !clear ? [{ key: "key", label: t("config.clearKey"), icon: "action.delete" as const, destructive: true,
      disabled: clearAdmission !== "ready", disabledReason: admissionLabel(t, clearAdmission), modalHandoff: true, establish: establish("clear") }] : []),
    ...(facts?.file.valid ? [{ key: "connection", label: t("config.removeConnection"), icon: "action.delete" as const, destructive: true,
      disabled: removeAdmission !== "ready", disabledReason: admissionLabel(t, removeAdmission), modalHandoff: true, establish: establish("remove") }] : []),
  ];
  const values = facts?.file.values ?? facts?.loaded.values;
  const defaultModel = valueAt(values, ["default_model"]);
  const availability = model.config.connectionAdmission(name, "check");
  const check = model.config.connectionCheckReceipt(name);
  const failure = check?.check?.failure;
  const status = check?.check?.httpStatus;
  const checkError = check?.state === "rejected" || check?.state === "expired" || check?.state === "unconfirmed" || check?.state === "notSent" || check?.check?.ok === false;
  const checkFeedback = availability === "waiting" || availability === "unavailable" ? admissionLabel(t, availability)
    : failure ? <Rich text={t(`setup.test.fail.${failure.kind}`, { status: status === undefined ? t("setup.status.none") : t("setup.status", { n: status }) })} />
    : check?.state === "queued" || check?.state === "sent" ? t("config.action.testing")
    : check?.state === "expired" ? t("config.targetExpired")
    : check?.state === "unconfirmed" ? t("config.sentUnconfirmed")
    : check?.state === "notSent" ? t("config.notSent")
    : checkError ? t("config.action.testUnavailable")
    : check?.state === "confirmed" ? t("config.action.ok") : t("config.checkIdle");
  const runCheck = () => {
    const intent = model.config.openConnectionAction(name, "check");
    if (intent) void model.config.submitConnectionAction(intent);
  };
  return <>
    <PageHeader title={name} toolbar={toolbar} titleAction={menu.length ? <DetailActionMenu label={t("config.connectionActions", { name })} entries={menu} captureIntent /> : undefined} />
    <div>
      {rows.main.map(row => <SettingRow key={row.settingId ?? row.label} settingId={row.settingId} label={row.label} description={row.note}
        control={row.control ?? (row.value === undefined ? t("common.notReadable") : row.mono ? <code>{row.value}</code> : row.value)} />)}
      {valueAt(values, ["default_connection"]) === name && <SettingRow label={t("set.models.defaultModel")} description={t("set.models.defaults")}
        read={typeof defaultModel === "string" ? <code>{defaultModel}</code> : t("config.noDefaultModel")}
        control={<Button variant="ghost" href={formatRoute({ view: "settings", section: "general" })}>{t("set.section.general")}</Button>} />}
      <SettingRow label={t("config.apiKey")} control={<span>{t(`config.keyValue.${credential}`)}</span>}
        feedback={clear && closeClear ? <ClearConnectionKey model={model} confirmation={clear} onClose={closeClear} fallback={() => checkButton.current} /> : undefined} />
      {facts && <SettingRow label={t("config.connectionCheck")}
        control={<Button variant="ghost" buttonRef={checkButton} disabled={availability !== "ready"} disabledReason={admissionLabel(t, availability)} onClick={runCheck}>{t("config.check")}</Button>}
        feedback={checkError ? <Notice tone="bad">{checkFeedback}</Notice> : <span role="status" aria-label={t("config.connectionCheck")}>{checkFeedback}</span>} />}
    </div>
    <Disclosure touchTarget><summary>{t("config.connectionsAdvanced")}</summary>
      <FactList missing={t("common.notReadable")} facts={rows.advanced} />
    </Disclosure>
  </>;
}

function ClearConnectionKey({ model, confirmation, onClose, fallback }: { model: AppModel; confirmation: ConnectionConfirmation; onClose(): void; fallback(): HTMLElement | null }) {
  const t = model.t.value;
  const { intent, opener } = confirmation;
  const receipt = intent.receipt.value;
  const admission = model.config.connectionAdmission(intent.name, "clear", intent);
  const expired = receipt?.state === "expired" || admission === "expired" && receipt?.state !== "confirmed";
  const pending = !expired && (receipt?.state === "queued" || receipt?.state === "sent");
  const confirm = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const retired = expired || receipt?.state === "confirmed" || receipt?.state === "rejected" || receipt?.state === "unconfirmed";
  useLayoutEffect(() => { confirm.current?.focus(); }, [intent]);
  useLayoutEffect(() => {
    const control = confirm.current;
    if (!control) return;
    if (retired && document.activeElement === control) closeButton.current?.focus();
    control.hidden = retired;
  }, [retired]);
  const close = () => { model.config.closeConnectionAction(intent); (visibleFocusTarget(opener) ?? visibleFocusTarget(fallback()))?.focus(); onClose(); };
  return <><Notice tone={expired ? "wait" : undefined}>{expired ? t("config.targetExpired") : receipt ? receiptLabel(model, receipt) : t("config.clearKeyWarning")}</Notice>
    <Button buttonRef={confirm} variant="ghost" disabled={admission !== "ready" || pending} disabledReason={admissionLabel(t, admission)} onClick={() => void model.config.submitConnectionAction(intent)}>{t("config.confirmClear")}</Button>
    <Button buttonRef={closeButton} variant="ghost" onClick={close}>{t("common.close")}</Button></>;
}

/** The modal has its own lifetime, independent of the owner-driven row. */
export function ConnectionRemovalDialog({ model, intent, opener, onClose, getSurvivingFocusTarget }: ConnectionConfirmation & { model: AppModel; onClose: () => void; getSurvivingFocusTarget: () => HTMLElement | null }) {
  const t = model.t.value;
  const name = intent.name;
  const receipt = intent.receipt.value;
  const admission = model.config.connectionAdmission(name, "remove", intent);
  const state = receipt && model.config.connectionReceiptState(receipt);
  const removed = state === "confirmed";
  const expired = state === "expired" || admission === "expired" && !receipt?.hash && state !== "rejected" && state !== "unconfirmed";
  const pending = !expired && (state === "queued" || state === "sent" || state === "readback");
  const terminal = expired || state === "rejected" || state === "unconfirmed" || state === "written";
  const close = () => { model.config.closeConnectionAction(intent); onClose(); };
  useLayoutEffect(() => { if (removed) onClose(); }, [removed]);
  const required = state === "rejected" && receipt?.error?.kind === "owner" && receipt.error.code === "config_invalid" && receipt.error.message === "Cannot remove the default or embedding connection";
  return <WorkSheet open role="alertdialog" dismissOnOutside={false} committedReturn
    close={{ label: t(terminal || pending ? "common.close" : "core.cancel"), placement: "compact-footer", focus: { transition: terminal ? "terminal" : pending ? "pending" : "confirm" } }}
    title={t(state === "unconfirmed" ? "config.connectionRemovalUnconfirmed" : terminal ? "config.connectionNotRemoved" : "config.confirmRemoveConnection", { name })}
    onClose={close} getReturnFocusTarget={() => (!pending && !removed ? visibleFocusTarget(opener) : null) ?? getSurvivingFocusTarget()}
    footerActions={!terminal ? <Button variant="stop-confirm" disabled={admission !== "ready" || pending} disabledReason={admissionLabel(t, admission)} onClick={() => void model.config.submitConnectionAction(intent)}>{t("config.removeConnection")}</Button> : null}>
    {expired ? <Notice tone="wait">{t("config.targetExpired")}</Notice> : required ? <Notice tone="bad">{t("config.connectionRequired", { name })}</Notice>
      : receipt ? <Notice tone={terminal ? "bad" : "wait"}>{receiptLabel(model, receipt)}</Notice> : <div>{t("config.removeConnectionBody", { name })}</div>}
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
