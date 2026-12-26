import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { PropertyRowSpec } from "../system/section/spec";
import { AgentCommandEditor, AgentConnectionCheck, agentLaunchExplanation, type AgentConnectionCheckState } from "./AgentConnectionSettings";
import type { ComponentChildren } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import { SUBJECT_READY, subjectState } from "../../../ui-core/src/accepted-page";
import { isImeKeydown, CAPABILITY_CONFIG, formatRoute, CONNECTION_FIELDS, CONNECTION_SECRETS, connectionWords, fieldOf, isHidden, isHiddenName, settingText, showConfigValue, valueAt, type SettingError, type AppModel, type ConfigFacts, type ConfigKind, type ConnectionAdmission, type ConnectionIntent, type ConnectionReceipt, type SettledReceipt, type MessageKey } from "../../../ui-core/src";
import { Button, IconButton } from "../system/components/Button";
import { Section } from "../system/section/Section";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { DetailActionMenu } from "../system/components/DetailActionMenu";
import type { MenuEntry } from "../system/components/Menu";
import { PageHeader } from "../system/components/PageHeader";
import { Disclosure } from "../system/components/Disclosure";
import { visibleFocusTarget } from "../system/focus";
import { ownerLacks } from "../../../ui-core/src/owner-connection";
import { SheetParts, WorkSheet } from "../system/components/WorkSheet";
import { Rich } from "./Rich";
import { ACTION_PENDING, type Control, HELD, READY, running } from "../system/connection-status";

type T = AppModel["t"]["value"];

/** A connection action's control from its admission (Studio issue 624): a background read holds it without words. */
export function admissionControl(t: T, admission: ConnectionAdmission): Control {
  switch (admission) {
    case "ready": return { state: READY };
    case "busy": return { state: running(t(ACTION_PENDING)) };
    case "waiting": return { state: HELD };
    case "unavailable": return { state: READY, reason: t("config.fileUnavailable") };
    case "expired": return { state: READY, reason: t("config.targetExpired") };
  }
}

/** The same admission for an entry inside an open menu, which folds its words into the entry (Menu README). */
function admissionEntry(t: T, admission: ConnectionAdmission): { readonly disabled: boolean; readonly disabledReason?: string } {
  const { state, reason } = admissionControl(t, admission);
  const words = reason ?? (state.kind === "running" ? state.words : undefined);
  return words === undefined ? { disabled: state.kind !== "ready" } : { disabled: true, disabledReason: words };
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

const SETTING_ERRORS: Record<SettingError, MessageKey> = {
  number: "config.badNumber", json: "config.badJson", placeholder: "config.badPlaceholder",
  size: "config.badSize", "size-fraction": "config.badSizeFraction", "size-large": "config.badSizeLarge",
};

/** What the running owner has, when the file says something else. */
export function settingFeedbackSpec({ model, paths }: { model: AppModel; paths: readonly (readonly string[])[] }): PropertyRowSpec["feedback"] {
  const t = model.t.value;
  const config = model.config;
  const facts = config.read.value.value;
  const field = fieldOf(paths[0]!);
  const saved = config.lastSaved.value?.field === field ? config.lastSaved.value : undefined;
  const error = config.fieldError.value?.field === field ? config.fieldError.value.reason : undefined;
  const differs = facts?.differing?.some((name) => paths.some((path) => fieldOf(path) === name));
  const restart = saved?.restartRequired ?? (differs === true ? true : undefined);
  const errorText = error !== undefined && Object.hasOwn(SETTING_ERRORS, error) ? t(SETTING_ERRORS[error as SettingError]) : error;
  // While the save runs the row's controls are running; no wait line comes and goes under it (Studio issue 629).
  const text = errorText ?? (config.changedElsewhere.value === field ? t("config.changedElsewhere") : restart === undefined ? null : t(restart ? "config.restartOwner" : "config.applyNow"));
  return text === null ? undefined : { id: `${field}-feedback`, kind: errorText ? "error" : "status", message: text,
    undo: saved?.undo.length && !errorText ? { run: () => void config.undoLast(), control: admissionControl(t, config.admission.value) } : undefined };
}

/**
 * A text setting over the config owner's draft (Studio issue 676): it shows the typed text, else the saved one. `commit`
 * asks the owner, which sends nothing without write authority or when the saved value changed under the text.
 */
export function configTextEditor(model: AppModel, path: readonly string[], kind: ConfigKind, saved: string, commit: (enter: boolean) => void, describedBy?: string): NonNullable<PropertyRowSpec["editor"]> {
  const config = model.config;
  const draft = config.draft(path);
  return { kind: "config-text", text: draft ? draft.text : saved, entry: kind === "bytes" ? "size" : kind === "int" ? "integer" : "text", describedBy,
    input: text => config.inputDraft(path, kind, text, saved), commit, discard: () => config.discardDraft(path) };
}

/** The saved value that differed when the person pressed Enter; it stands under the row until the next Enter saves. */
export function draftConflictFeedback(model: AppModel, path: readonly string[]): PropertyRowSpec["feedback"] {
  const draft = model.config.draft(path), conflict = draft?.conflict;
  if (!conflict) return undefined;
  const t = model.t.value, saved = conflict.value;
  return { kind: "status", message: saved === undefined || saved === null ? t("config.unsetElsewhere")
    : t("config.changedElsewhereTo", { value: isHidden(saved) ? t("config.hiddenValue") : settingText(saved, draft.kind) ?? t("common.notReadable") }) };
}

/** A settled receipt's words. A settling receipt has none: its controls are `running` (Studio issue 629). */
export function receiptLabel(model: AppModel, { outcome, receipt }: SettledReceipt): string {
  const t = model.t.value;
  if (receipt.validation) return t(SETTING_ERRORS[receipt.validation]);
  switch (outcome) {
    case "expired": return t("config.targetExpired");
    case "written": return t("config.writtenNotVerified");
    case "notSent": return t("config.notSent");
    case "unconfirmed": return t("config.sentUnconfirmed");
    case "rejected": return receipt.error ? refusalWords(t, "config.set", receipt.error) : t("config.action.failed");
    case "confirmed": return t(receipt.intent.kind === "clear" ? "config.action.cleared" : "config.saved");
  }
}

/** The receipt when it has settled; a settling receipt draws nothing. */
export function settledReceipt(model: AppModel, receipt: ConnectionReceipt | undefined): SettledReceipt | undefined {
  const progress = receipt && model.config.receiptProgress(receipt);
  return progress?.kind === "settled" ? progress : undefined;
}

function ConnectionSecretField({ model, intent, label, json, onClose }: { model: AppModel; intent: ConnectionIntent; label: string; json: boolean; onClose(): void }) {
  const t = model.t.value;
  const [raw, setRaw] = useState("");
  const attempted = useRef<string>();
  const config = model.config;
  const admission = config.connectionAdmission(intent.name, intent.kind, intent);
  const receipt = intent.receipt.value;
  const expired = receipt?.state === "expired" || admission === "expired" && (!receipt || receipt.state === "notSent" || receipt.state === "queued");
  const busy = receipt !== undefined && receipt.state !== "notSent";
  const settled = settledReceipt(model, receipt);
  useLayoutEffect(() => { if (expired) setRaw(""); }, [expired]);
  const submit = () => { if (!raw || expired) return; attempted.current = raw; void config.submitConnectionAction(intent, { raw, kind: json ? "secret-json" : "secret" }, () => setRaw("")); };
  // Enter or leaving the row commits, but leaving never sends a value again that did not go out: that takes Enter or a new
  // value (Studio issue 676). The close at the row's inline end is part of the row and discards. A press on it leaves the
  // focus where it is: a browser that does not focus a pressed button would otherwise report the row as left (Studio 660).
  return <><div class="close-row" onFocusOut={e => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    if (raw !== attempted.current) submit();
  }}>{expired ? <Notice tone="wait">{t("config.targetExpired")}</Notice> : <Field ariaLabel={label} type="password" autoComplete="new-password" placeholder={json ? t("config.enterJson") : t("config.newValue")} value={raw} disabled={admission !== "ready" || busy} onInput={e => setRaw(e.currentTarget.value)} onKeyDown={e => { if (!isImeKeydown(e) && e.key === "Enter") submit(); }} />}
    <IconButton glyph="settings.close" label={t("common.close")} onMouseDown={e => e.preventDefault()} onClick={onClose} /></div>
    {!expired && settled ? <span role="status">{receiptLabel(model, settled)}</span> : null}</>;
}

function HiddenControl({ model, path, label, json, t, name }: { model: AppModel; path: readonly string[]; label: string; json: boolean; t: T; name: string }) {
  const [intent, setIntent] = useState<ConnectionIntent>();
  const config = model.config;
  const availability = admissionControl(t, config.connectionAdmission(path[1]!, "edit"));
  const open = () => config.openConnectionAction(path[1]!, "edit", path);
  return <div class="stack"><div class="band"><code>{name}</code><span>{t("config.hiddenValue")}</span>{!intent ? <Button variant="ghost" {...availability} reasonSlot onClick={() => { const next = open(); if (next) setIntent(next); }}>{t("config.replace")}</Button> : null}<Button variant="ghost" {...availability} reasonSlot onClick={() => { const next = open(); if (next) void config.submitConnectionAction(next); }}>{t("config.remove")}</Button></div>
    {intent && <ConnectionSecretField model={model} intent={intent} label={t("config.newValue") + ": " + label} json={json} onClose={() => { config.closeConnectionAction(intent); setIntent(undefined); }} />}</div>;
}

function connectionEditor(model: AppModel, path: readonly string[], spec: typeof CONNECTION_FIELDS[number], describedBy: string | undefined): Pick<PropertyRowSpec, "editor" | "feedback"> {
  const t = model.t.value, config = model.config, name = path[1]!, field = fieldOf(path);
  const current = valueAt(config.read.value.value?.file.values, path);
  const own = admissionControl(t, config.connectionAdmission(name, "edit"));
  const open = () => config.openConnectionAction(name, "edit", path);
  const save = (raw: string) => { const intent = open(); if (intent) void config.submitConnectionAction(intent, { raw, kind: spec.kind }); };
  const remove = () => { const intent = open(); if (intent) void config.submitConnectionAction(intent); };
  const receipt = config.settingsReceipt.value;
  const shown = receipt && receipt.intent.kind !== "check" && fieldOf(receipt.intent.path) === field && config.connectionReceiptBelongs(receipt) ? receipt : undefined;
  // While the write settles the row's controls are running; only its outcome is a line (Studio issue 629).
  const outcome = settledReceipt(model, shown);
  const undo = shown?.undo && outcome?.outcome === "confirmed" ? shown : undefined;
  return {
    editor: spec.kind === "bool" ? { kind: "config-boolean", current: typeof current === "boolean" ? current : undefined, control: own, change: on => save(String(on)), inherit: "inherit" in spec ? remove : undefined }
      : spec.kind === "choice" ? { kind: "config-choice", current: typeof current === "string" ? current : undefined, choices: spec.options, control: own, change: save }
      : configTextEditor(model, path, spec.kind, current == null ? "" : showConfigValue(current), enter => void config.commitConnectionDraft(path, enter), describedBy),
    feedback: draftConflictFeedback(model, path) ?? (outcome ? { kind: "status", message: receiptLabel(model, outcome), undo: undo ? { control: own, run: () => {
      const intent = config.openConnectionAction(name, "undo", path, undo);
      if (intent) void config.submitConnectionAction(intent);
    } } : undefined } : undefined),
  };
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
  const closeIcon = <IconButton glyph="settings.close" label={t("common.close")} onClick={close} />;
  return <div class="stack">{names.length === 0 ? <span class="muted">{t("config.noEntries")}</span> : null}{names.map(entryName => {
    const entry = [...path, entryName];
    if (isHiddenName(entryName)) return <div key={entryName}><code>{entryName}</code><div class="muted caption">{t("config.hiddenName")}</div></div>;
    return <HiddenControl key={entryName} model={model} path={entry} label={`${label}: ${entryName}`} json={json} t={t} name={entryName} />;
  })}{opening ? <div class="stack">{expired ? <div class="close-row"><Notice tone="wait">{t("config.targetExpired")}</Notice>{closeIcon}</div> : <>
    {/* One close: on the name row until the value row exists, then the value row's own (Studio 660). */}
    <div class="close-row"><Field ariaLabel={`${label}: ${t("config.addName")}`} placeholder={t("config.addName")} value={name} onInput={e => {
    const next = e.currentTarget.value;
    intent.current = next.trim() && !names.includes(next.trim()) ? config.bindConnectionField(opening, [...path, next.trim()]) : undefined;
    setName(next);
  }} />{intent.current ? null : closeIcon}</div>{intent.current && <ConnectionSecretField key={name.trim()} model={model} intent={intent.current} label={`${label}: ${t("config.newValue")}`} json={json} onClose={close} />}</>}</div> : <Button variant="ghost" {...admissionControl(t, availability)} reasonSlot onClick={() => {
    const next = config.openConnectionAction(path[1]!, "edit", path);
    if (next) { intent.current = undefined; setOpening(next); }
  }}>{t("config.add")}</Button>}</div>;
}

type ConnectionField = typeof CONNECTION_FIELDS[number] | typeof CONNECTION_SECRETS[number];

export function connectionSettings(names: string[], editable: boolean) {
  return names.flatMap(name => [...CONNECTION_FIELDS, ...(editable ? CONNECTION_SECRETS : [])].map((field: ConnectionField) => {
    const path = ["connections", name, field.key];
    const notes: MessageKey[] = field.key === "api_key_env" ? ["config.keyNote"] : field.key === "max_tokens" ? ["config.outputTokensNote"] : "inheritNote" in field ? [field.inheritNote] : [];
    return { name, path, field, settingId: fieldOf(path), label: connectionWords(field.key), notes };
  }));
}

type ConnectionSetting = ReturnType<typeof connectionSettings>[number];

export type ConnectionConfirmation = { intent: ConnectionIntent; opener: HTMLElement };

export function ConnectionDetail({ model, facts, name, settings, onConfirm, toolbar }: { model: AppModel; facts?: ConfigFacts; name: string; settings: ConnectionSetting[]; onConfirm: (confirmation: ConnectionConfirmation) => boolean; toolbar?: ComponentChildren }) {
  const t = model.t.value;
  const editable = facts?.file.valid === true;
  const values = facts?.file.values ?? facts?.loaded.values;
  if (facts && valueAt(values, ["connections", name, "kind"]) === "agent") {
    const save = model.config.settingsReceipt.value;
    const saved = save?.intent.kind === "agent-save" && save.intent.name === name && model.config.connectionReceiptBelongs(save) ? settledReceipt(model, save) : undefined;
    const saveFeedback = saved ? <Notice tone={saved.outcome === "rejected" || saved.outcome === "unconfirmed" ? "bad" : undefined}>{receiptLabel(model, saved)}</Notice> : undefined;
    const hash = facts.file.contentHash;
    const { check, reply } = model.config.agentReceipts(name);
    const receipt = check?.agentCheck;
    const replyState = !reply || reply.state === "expired" ? undefined : reply.state === "queued" || reply.state === "sent" ? "pending"
      : reply.agentReply ?? (reply.state === "unconfirmed" ? "uncertain" : "failed");
    const command = valueAt(values, ["connections", name, "handler", "command"]);
    const failure = typeof receipt === "object" ? receipt.launchFailure : undefined;
    const state: AgentConnectionCheckState = check?.state === "queued" || check?.state === "sent" ? { kind: "checking" }
      : check && check.state !== "expired" && !receipt ? { kind: "result", launch: { kind: "cannotStart", explanation: t("agentConnection.checkUnavailable") } }
      : !receipt ? { kind: "idle" }
      : { kind: "result", authLabel: receipt.authLabel, launch: !receipt.launchable ? { kind: "cannotStart", explanation: agentLaunchExplanation(t, command, failure) }
        : !receipt.protocolSupported ? { kind: "incompatible" }
        : { kind: "ready", login: receipt.auth, canResume: receipt.resume, cwdChange: receipt.cwdChange } };
    return <><PageHeader title={name} toolbar={toolbar} />
      <Section t={t} subject="connection-properties" spec={{ title: t("setup.svc.label"), state: SUBJECT_READY, rows: [
        { family: "property", id: "provider", label: t("setup.svc.label"), value: { kind: "scope", name: t("agentConnection.provider") } },
      ] }} />
      <AgentCommandEditor model={model} name={name} accepted={command} hash={hash} feedback={saveFeedback} />
      <AgentConnectionCheck t={t} state={state} reply={replyState}
        checkFeedback={expiredFeedback(model, check)}
        replyFeedback={expiredFeedback(model, reply)}
        disabled={model.config.connectionAdmission(name, "agent-check") !== "ready"} onCheck={() => void model.config.checkAgent(name)} onTryReply={() => void model.config.tryAgentReply(name)} />
    </>;
  }
  const rows: Record<ConnectionField["placement"], PropertyRowSpec[]> = { main: [], advanced: [] };
  const secrets: ConnectionSetting[] = [];
  for (const setting of settings) {
    const { name: connection, path, field, settingId, label: labelKey } = setting;
    if (connection !== name || !facts) continue;
    if ("json" in field) { secrets.push(setting); continue; }
    const { key } = field;
    const env = key === "api_key_env" ? valueAt(values, path) : undefined;
    const helpId = key === "max_tokens" ? `connection-output-tokens-${encodeURIComponent(name)}` : `${settingId}-help`;
    const note = key === "api_key_env" ? [t("config.keyNote"), typeof env === "string" && facts.credentialSet[env] !== undefined ? t(facts.credentialSet[env] ? "config.envSet" : "config.envUnset") : ""].filter(Boolean).join(" ")
      : key === "max_tokens" ? t("config.outputTokensNote") : "inheritNote" in field ? t(field.inheritNote) : undefined;
    const tokenLimit = key === "max_tokens" ? valueAt(values, path) : undefined;
    rows[field.placement].push({ family: "property", id: settingId, settingId, label: t(labelKey), help: note ? { id: helpId, text: note } : undefined,
      value: typeof tokenLimit === "number" ? { kind: "tokens", known: tokenLimit, lowerBound: false } : { kind: "scope", name: configRowValue(t, facts, path) ?? t("common.notReadable") },
      ...(editable ? connectionEditor(model, path, field, note ? helpId : undefined) : {}),
    });
  }
  return <ConnectionDetailRows model={model} name={name} facts={facts} rows={rows} secrets={secrets} toolbar={toolbar} onConfirm={onConfirm} />;
}

function ConnectionDetailRows({ model, name, facts, rows, secrets, toolbar, onConfirm }: {
  model: AppModel; name: string; facts?: ConfigFacts | undefined; rows: { main: PropertyRowSpec[]; advanced: PropertyRowSpec[] }; secrets: readonly ConnectionSetting[]; toolbar?: ComponentChildren;
  onConfirm(confirmation: ConnectionConfirmation): boolean;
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
    return (opener: HTMLElement | null) => !!opener && !!intent && onConfirm({ intent, opener });
  };
  const confirmationPresented = !!config.presentedConfirmation.value;
  const menu: MenuEntry[] = [
    ...(credential === "stored" ? [{ key: "key", label: t("config.clearKey"), icon: "action.delete" as const, destructive: true,
      ...admissionEntry(t, confirmationPresented ? "busy" : clearAdmission), modalHandoff: true, establish: establish("clear") }] : []),
    ...(facts?.file.valid ? [{ key: "connection", label: t("config.removeConnection"), icon: "action.delete" as const, destructive: true,
      ...admissionEntry(t, confirmationPresented ? "busy" : removeAdmission), modalHandoff: true, establish: establish("remove") }] : []),
  ];
  const values = facts?.file.values ?? facts?.loaded.values;
  const defaultModel = valueAt(values, ["default_model"]);
  const availability = model.config.connectionAdmission(name, "check");
  const check = model.config.connectionCheckReceipt(name);
  const failure = check?.check?.failure;
  const status = check?.check?.httpStatus;
  const checkError = check?.state === "rejected" || check?.state === "expired" || check?.state === "unconfirmed" || check?.state === "notSent" || check?.check?.ok === false;
  // Until the live instance confirmed the snapshot Check is held without words; the status bar or the section says why (#676).
  const checkFeedback = availability === "waiting" && !check ? null : availability === "unavailable" ? t("config.fileUnavailable")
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
    <Section t={t} subject="connection-properties" language={model.lang.value} spec={{ title: t("set.section.connections"), state: subjectState({ loaded: !!facts, firstLoading: !facts, readiness: "ready", error: config.read.value.error }),
      retry: { run: () => config.retry() }, rows: [
      ...rows.main,
      ...(valueAt(values, ["default_connection"]) === name ? [{ family: "property" as const, id: "default-model", label: t("set.models.defaultModel"),
        value: { kind: "scope" as const, name: typeof defaultModel === "string" ? defaultModel : t("config.noDefaultModel") },
        help: { id: "default-model-help", text: t("set.models.defaults"), link: { href: formatRoute({ view: "settings", section: "general" }), label: t("set.section.general") } },
      }] : []),
      { family: "property", id: "api-key", label: t("config.apiKey"), value: { kind: "scope", name: t(`config.keyValue.${credential}`) } },
    ] }} />
    {facts && <div role="region" aria-label={t("config.connectionCheck")} class="stack">
      <Button variant="ghost" buttonRef={checkButton} {...admissionControl(t, availability)} reasonSlot onClick={runCheck}>{t("config.check")}</Button>
      {checkError ? <Notice tone="bad">{checkFeedback}</Notice> : <span role="status" aria-label={t("config.connectionCheck")}>{checkFeedback}</span>}
    </div>}
    <Disclosure touchTarget><summary>{t("config.connectionsAdvanced")}</summary>
      <Section t={t} subject="connection-properties" language={model.lang.value} spec={{ title: t("config.connectionsAdvanced"), state: subjectState({ loaded: !!facts, firstLoading: !facts, readiness: "ready" }), rows: rows.advanced }} />
      {secrets.map(({ settingId, path, label, field }) => "json" in field && <div key={settingId} role="group" aria-label={t(label)} data-setting-id={settingId} class="stack">
        <strong>{t(label)}</strong><SecretEntries model={model} path={path} label={t(label)} json={field.json} />
      </div>)}
    </Disclosure>
  </>;
}

function expiredFeedback(model: AppModel, receipt: ConnectionReceipt | undefined) {
  const settled = settledReceipt(model, receipt);
  return settled?.outcome === "expired" ? <Notice tone="wait">{receiptLabel(model, settled)}</Notice> : undefined;
}

/** The opening intent owns the confirmation, independently of the selected row. */
export function ConnectionActionSurface({ model, intent, opener, onClose, getSurvivingFocusTarget }: ConnectionConfirmation & { model: AppModel; onClose: () => void; getSurvivingFocusTarget: () => HTMLElement | null }) {
  const t = model.t.value;
  const clear = intent.kind === "clear";
  const phase = model.config.confirmationPhase(intent);
  const receipt = intent.receipt.value;
  const admission = model.config.connectionAdmission(intent.name, intent.kind, intent);
  const gone = useRef<{ sent: boolean }>();
  useLayoutEffect(() => () => { gone.current = { sent: intent.receipt.peek()?.state === "sent" }; }, []);
  const retired = phase === "expired" || phase === "settled";
  const focusReturn = () => visibleFocusTarget(opener) ?? getSurvivingFocusTarget();
  const close = () => { model.config.closeConnectionAction(intent); onClose(); };
  const actionControl = admissionControl(t, phase === "open" ? admission : "busy");
  // A settling receipt keeps the standing words until its outcome replaces them (Studio issue 629).
  const settled = settledReceipt(model, receipt);
  const outcome = settled && (phase !== "expired" || settled.outcome !== "notSent" && settled.outcome !== "expired") ? settled : undefined;
  const feedback = <Notice tone={phase === "expired" ? "wait" : outcome?.outcome === "rejected" || outcome?.outcome === "unconfirmed" ? "bad" : undefined}>
    {phase === "expired" && t("config.targetExpired")}
    {outcome ? receiptLabel(model, outcome)
      : phase !== "expired" ? t("config.removeConnectionBody", { name: intent.name }) : null}
  </Notice>;
  const cancel = retired ? undefined : { label: t("core.cancel"), state: phase === "open" ? undefined : running(t(ACTION_PENDING)) };
  const confirmation = (label: string) => ({ label, visible: !retired, state: actionControl.reason ? HELD : actionControl.state, activate: send });
  // A cleared key shows in the connection's API key row; the sheet closes on it (Studio 660).
  const cleared = clear && outcome?.outcome === "confirmed";
  useLayoutEffect(() => { if (cleared) close(); }, [cleared]);
  // Closing the sheet does not stop a sent action: a failure that arrives once the sheet is gone goes to the band in the
  // sheet's own words (Studio 635). The press clears the line, not other pending failures. An action the close withdrew before
  // it was sent also ends expired; that is the person's own act, not a failure.
  const words = clear ? { unconfirmed: "config.keyRemovalUnconfirmed", failed: "config.keyNotRemoved" } as const
    : { unconfirmed: "config.connectionRemovalUnconfirmed", failed: "config.connectionNotRemoved" } as const;
  const send = () => {
    const claim = model.bandFeedback.peek().claim();
    void model.config.submitConnectionAction(intent).then(() => {
      const settled = settledReceipt(model, intent.receipt.peek());
      if (!gone.current || !settled || !(settled.outcome === "rejected" || settled.outcome === "unconfirmed" || settled.outcome === "expired" && gone.current.sent)) return;
      const title = model.t.peek()(settled.outcome === "unconfirmed" ? words.unconfirmed : words.failed, { name: intent.name });
      claim.settle(`${title}: ${receiptLabel(model, settled)}`);
    });
  };
  // Clearing the saved key is the shared confirmation sheet (Studio 660); its failure stands above the footer.
  if (clear) return <WorkSheet t={t} open role="alertdialog" dismissOnOutside={false} committedReturn title={t("config.clearKey")}
    close={{ placement: "compact-footer", focus: "initial", cancel }} onClose={close} getReturnFocusTarget={focusReturn}
    confirmation={confirmation(t("config.clearKey"))}
    outcome={phase === "expired" ? { kind: "changed", message: t("config.targetExpired") } : outcome && outcome.outcome !== "confirmed" ? { kind: "refused", message: receiptLabel(model, outcome) } : undefined}>
    <SheetParts t={t} language={model.lang.value} title={t("config.clearKey")} effect={t("sheet.clearKey.effect")}
      facts={[{ family: "property", id: "connection", label: t("sheet.connection"), value: { kind: "scope", name: intent.name } }]} />
  </WorkSheet>;
  return <WorkSheet t={t} open role="alertdialog" dismissOnOutside={false} committedReturn
    close={{ placement: "compact-footer", focus: "initial", cancel }}
    title={t(receipt?.state === "unconfirmed" ? words.unconfirmed : receipt?.state === "rejected" ? words.failed : "config.confirmRemoveConnection", { name: intent.name })} onClose={close} getReturnFocusTarget={focusReturn} confirmation={confirmation(t("config.removeConnection"))}>
    {feedback}
  </WorkSheet>;
}

/** Select the first-read status or the settled configuration content. */
export function ConfigPanel({ model, children }: { model: AppModel; children: ComponentChildren }) {
  const t = model.t.value;
  const supported = model.data.capabilities.value.includes(CAPABILITY_CONFIG);
  // Only an instance that is connected and lacks the capability proves it; a loss is the status bar's, a refusal the
  // section's (decision 8084754240 point 5).
  const unsupported = ownerLacks(model.data, CAPABILITY_CONFIG);
  const read = model.config.read.value;
  const facts = read.value;
  if (supported && read.loading && !facts && !read.error) return <p class="muted" role="status">{t("common.loading")}</p>;
  return <>
    {unsupported ? <Notice><Rich text={t("config.unavailable")} /></Notice> : null}
    {supported && facts && !facts.file.valid ? <Notice tone="bad">{t("config.invalid", { error: facts.file.error ?? "" })}</Notice> : null}
    {children}
  </>;
}
