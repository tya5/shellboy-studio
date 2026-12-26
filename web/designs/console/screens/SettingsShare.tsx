import { RestartAfterSetup } from "./SetupParts";
import type { ComponentChildren } from "preact";
import { useSignal } from "@preact/signals";
import { useContext, useEffect, useRef } from "preact/hooks";
import { CAPABILITY_CONFIG, formatRoute, type AppModel, type MessageKey } from "../../../ui-core/src";
import type { FeedbackClaim } from "../../../ui-core/src/band-feedback";
import { exportableSettings, parseSharedSettings, SETTINGS_FILE_LIMIT, type ConfigPreviewValue, type SettingsImportLimit } from "../../../ui-core/src/settings-share";
import { Button } from "../system/components/Button";
import { Check } from "../system/components/Check";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { Rich } from "./Rich";
import { Section } from "../system/section/Section";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { SheetParts } from "../system/components/WorkSheet";
import type { PropertyRowSpec } from "../system/section/spec";

import { initShare, projectShare, transitionShare, type ShareEvent, type ShareFacts, type ShareIntent, type ShareState } from "./settings-share-state";
import { ownerLacks, ownerScope, scopeKey } from "../../../ui-core/src/owner-connection";
import { ACTION_PENDING, ConnectionStatus, HELD, LOST_CONNECTION, blocked, control, running } from "../system/connection-status";

function importLimitMessage(limit: SettingsImportLimit): [MessageKey, Record<string, string | number>] {
  switch (limit.kind) {
    case "batch": return ["share.batchLimit", { count: limit.count }];
    case "path": return ["share.pathLimit", { field: limit.field }];
    case "value": return ["share.valueLimit", { field: limit.field }];
  }
}

type ShareProps = { model: AppModel; firstRun?: boolean; settingId?: string; inSheet?: boolean };

export function SettingsShare(props: ShareProps) {
  const owner = ownerScope(props.model.data);
  return <ShareForm key={scopeKey(owner)} {...props} />;
}

function ShareForm({ model, firstRun = false, settingId, inSheet }: ShareProps) {
  return <SettingsShareBinding firstRun={firstRun} settingId={settingId} inSheet={inSheet} language={model.lang.value} t={model.t.value}
    facts={() => ({ read: model.config.read.value, connected: model.connection.value === "connected", supported: !ownerLacks(model.data, CAPABILITY_CONFIG),
      admission: model.config.admission.value, saved: model.config.lastSaved.value })}
    applyChanges={(hash, changes) => model.config.applyChanges(hash, changes)} ops={model.ops} claim={() => model.bandFeedback.peek().claim()}
    onStart={() => model.setup.takeAutoShow()}
    restartControl={<RestartAfterSetup model={model} />} />;
}

/**
 * `claim` takes the band when Apply or a key is pressed: a failure that arrives once this form is gone (its sheet closed,
 * the page left) goes there in the form's own words (Studio 635); an open form shows it itself, as before.
 */
export function SettingsShareBinding({ firstRun, settingId, inSheet, language, t, facts, applyChanges, ops, claim, onStart, restartControl }: {
  firstRun: boolean; settingId?: string; inSheet?: boolean | undefined; language?: string | undefined; t: AppModel["t"]["value"]; facts(): ShareFacts;
  applyChanges: AppModel["config"]["applyChanges"]; ops: Pick<AppModel["ops"], "credentialsSet">;
  claim(): FeedbackClaim; onStart(): void; restartControl?: ComponentChildren;
}) {
  const state = useSignal(initShare(firstRun));
  const retired = useRef(false);
  function advance(event: ShareEvent) {
    const next = transitionShare(state.peek(), facts(), event);
    state.value = next;
    return next;
  }
  useEffect(() => () => { retired.current = true; advance({ type: "retire" }); }, []);
  /** The request's result: into the form while it is shown; otherwise its failure, classified by the same transition, to the band. */
  function settle(request: NonNullable<ShareState["request"]>, band: FeedbackClaim, event: ShareEvent) {
    if (!retired.current) { advance(event); return; }
    const { error, refusal } = transitionShare({ ...state.peek(), request }, facts(), event);
    if (refusal) band.settle(t("action.failed", { action: t("share.title"), message: refusal.diagnostic ? t("share.refusedField", { field: refusal.diagnostic, reason: refusal.reason }) : refusal.reason }));
    else if (error) band.settle(t(...error));
  }
  function onIntent(intent: ShareIntent) {
    const previous = state.peek().request;
    const input = facts();
    if (intent.type === "start") { onStart(); return; }
    if (intent.type === "export") {
      if (!projectShare(state.peek(), input).ready || !input.read.value) return;
      advance(intent);
      try {
        const { text, omitted } = exportableSettings(input.read.value);
        if (new Blob([text]).size > SETTINGS_FILE_LIMIT) throw new Error();
        const url = URL.createObjectURL(new Blob([text], { type: "application/toml;charset=utf-8" }));
        try {
          const link = document.createElement("a");
          link.href = url; link.download = "shellboy-settings.toml"; link.click();
          advance({ type: "exportResult", omitted });
        } finally { URL.revokeObjectURL(url); }
      } catch { advance({ type: "exportResult" }); }
      return;
    }
    const { request } = advance(intent.type === "key" ? { type: "key", present: !!intent.input?.value } : intent.type === "pick" ? { type: "pick" } : intent);
    if (!request || request.id === previous?.id) return;
    const { id } = request;
    if (intent.type === "pick" && request.kind === "file") {
      const { file } = intent;
      void parseSharedSettings(file).then(result => advance({ type: "fileResult", id, name: file.name, result }), () => advance({ type: "failed", id }));
    } else if (intent.type === "apply" && request.kind === "apply") {
      const changes = request.plan.operations.map(({ change }) => change);
      if (!changes.length) { advance({ type: "applyResult", id }); return; }
      const band = claim();
      void applyChanges(request.plan.hash, changes).then(result => settle(request, band, { type: "applyResult", id, result }), () => settle(request, band, { type: "failed", id }));
    } else if (intent.type === "key" && request.kind === "key" && intent.input) {
      const value = intent.input.value;
      intent.input.value = "";
      const band = claim();
      void ops.credentialsSet(request.name, value).then(
        result => settle(request, band, { type: "keyResult", id, stored: result.ok && result.value.stored === true }),
        () => settle(request, band, { type: "failed", id }));
    }
  }
  return <SettingsShareView state={state.value} facts={facts()} t={t} firstRun={firstRun} settingId={settingId} inSheet={inSheet} language={language} restartControl={restartControl} onIntent={onIntent} />;
}

export function SettingsShareView({ state, facts, t, firstRun, settingId, inSheet, language = "en", restartControl, onIntent }: {
  inSheet?: boolean | undefined; language?: string | undefined;
  state: ShareState; facts: ShareFacts; t: AppModel["t"]["value"]; firstRun: boolean; settingId?: string;
  restartControl?: ComponentChildren; onIntent(intent: ShareIntent): void;
}) {
  const { file, open, error, omitted, refusal, removed, skipped } = state;
  const { supported } = facts;
  const { hash, plan, warningIdentity, needsConfirmation, confirmed, defaultConnection, defaultModel, defaultSource, next, restart, invalidated, ready, held, locked, block } = projectShare(state, facts);
  const connectionStatus = useContext(ConnectionStatus);
  const pending = locked ? running(t(ACTION_PENDING)) : undefined;
  // Each action is projected once from the Share facts; the page band and the sheet's option rows draw the same control (Studio 640).
  const exportControl = control(blocked(locked ? ACTION_PENDING : !ready ? !facts.connected ? LOST_CONNECTION : "config.fileUnavailable" : undefined, t), connectionStatus);
  const importControl = { state: pending, expanded: open };
  const pick = <div onDragOver={event => event.preventDefault()} onDrop={event => {
    event.preventDefault();
    if (event.dataTransfer?.files.length === 1) onIntent({ type: "pick", file: event.dataTransfer.files[0]! });
  }}><Field label={t("share.choose")} help={t("share.drop")} type="file" accept=".toml,application/toml,text/plain" disabled={!ready || locked} onChange={event => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file) onIntent({ type: "pick", file });
    input.value = "";
  }} /></div>;
  const transitions = (changes: readonly { field: string; before: ConfigPreviewValue; value?: ConfigPreviewValue }[]): PropertyRowSpec[] => changes.map(({ field, before, value }, index) => ({
    family: "property", id: `change:${index}`, label: field, value: { kind: "config-transition", before, after: value },
  }));
  const previewTitle = file && !hash ? t("share.preview", { name: file.name }) : undefined;
  return <div class="stack" role="region" aria-label={t("share.title")} data-setting-id={settingId}>
    {inSheet ? null : <h3>{t("share.title")}</h3>}
    {!previewTitle && !inSheet && <p class="muted caption">{t("share.intro")}</p>}
    {!firstRun ? <>
      {inSheet ? <SheetParts t={t} language={language} title={t("share.title")} effect={previewTitle ? undefined : t("sheet.share.effect")} options={[
        { family: "list", id: "export", title: t("share.export"), description: t("share.portable"), target: { kind: "none" }, action: { label: t("sheet.trim.exportAction"), ...exportControl, run: () => onIntent({ type: "export" }) } },
        { family: "list", id: "import", title: t("share.importAction"), description: file?.name ?? t("share.noFile"), target: { kind: "none" }, action: { label: file ? t("threadSettings.change") : t("sheet.share.choose"), ...importControl, run: () => onIntent({ type: "toggle" }) } },
      ]} /> : <>      <div class="band"><div><strong>{t("share.export")}</strong><p class="muted caption">{t("share.portable")}</p></div>
        <Button variant="ghost" reasonSlot {...exportControl} onClick={() => onIntent({ type: "export" })}>{t("share.export")}</Button></div>
      <div class="band"><div><strong>{t("share.importAction")}</strong><p class="muted caption">{file?.name ?? t("share.noFile")}</p></div>
        <Button variant="ghost" aria-expanded={importControl.expanded} state={importControl.state} onClick={() => onIntent({ type: "toggle" })}>{t("threadSettings.change")}</Button></div></>}
    </> : null}
    {!supported ? <Notice tone="wait"><Rich text={t("config.unavailable")} /></Notice> : null}
    {error ? <Notice tone="bad">{t(...error)}</Notice> : null}
    {omitted.length ? <Notice tone="wait">{t("share.omitted", { names: omitted.join(", ") })}</Notice> : null}
    {open && refusal ? <Notice tone="bad" actions={refusal.removal ? <Button variant="ghost" state={pending} onClick={() => onIntent({ type: "omitRefused" })}>{t(refusal.removal.wholeConnection ? "share.removeRefusedConnection" : "share.removeRefused", { field: refusal.removal.label })}</Button> : undefined}>{refusal.diagnostic ? t("share.refusedField", { field: refusal.diagnostic, reason: refusal.reason }) : refusal.reason}</Notice> : null}
    {open && removed.length ? <Notice tone="wait">{t("share.importOmitted", { names: removed.map(({ label }) => label).join(", ") })}</Notice> : null}
    {open && !hash && plan?.limit ? <Notice tone="bad">{t(...importLimitMessage(plan.limit))}</Notice> : null}
    {open && !file ? pick : null}
    {open && plan && file ? <>
      {!hash ? <>
        <Notice tone="wait">{t("share.intro")}</Notice>
        <Section t={t} subject="settings-share-preview" spec={{ title: previewTitle!, state: SUBJECT_READY, rows: [
          ...plan.added.map((name): PropertyRowSpec => ({ family: "property", id: `added:${name}`, label: name, value: { kind: "scope", name: t("share.added") } })),
          ...plan.replaced.map((name): PropertyRowSpec => ({ family: "property", id: `replaced:${name}`, label: name, value: { kind: "scope", name: t("share.replaced") } })),
          ...transitions(plan.rows),
        ] }} />
        {plan.warnings.map(warning => <div class="stack" key={warning.name}>
          <Notice tone="wait">{t(warning.source === "stored" ? "share.savedKeyRoute" : "share.otherKeyRoute", { name: warning.name, url: warning.url })}</Notice>
          <Section t={t} subject="settings-share-preview" spec={{ title: warning.name, state: SUBJECT_READY,
            rows: transitions(warning.routing.map(row => ({ ...row, field: `${warning.name}.${row.field}` }))),
          }} />
        </div>)}
        {warningIdentity ? <Check checked={!needsConfirmation} onChange={checked => onIntent({ type: "ack", checked })}>{t("share.confirmRouting")}</Check> : null}
        <div class="setup-actions"><Button variant="primary" reasonSlot {...(held && !locked ? { state: HELD } : control(blocked(block, t), connectionStatus))} onClick={() => onIntent({ type: "apply" })}>{t("share.apply")}</Button><Button variant="ghost" state={pending} onClick={() => onIntent({ type: "reset" })}>{t("share.cancel")}</Button></div>
      </> : null}
      {hash && !confirmed ? invalidated ? <Notice tone="wait">{t("share.changed")}</Notice> : <Notice>{t("share.applying")}</Notice> : null}
      {restart && confirmed && !next ? restartControl : null}
      {next ? <form class="setup-key-step" key={next} onSubmit={event => {
        event.preventDefault();
        onIntent({ type: "key", input: event.currentTarget.querySelector('input[type="password"]') });
      }}>
        <Field label={t("share.keyLabel", { name: next })} help={t("share.keyNote")} type="password" autoComplete="new-password" required disabled={locked} />
        <div class="setup-actions"><Button type="submit" variant="primary" state={pending}>{t("share.saveKey")}</Button><Button variant="ghost" state={pending} onClick={() => onIntent({ type: "skip", name: next })}>{t("share.skipKey")}</Button></div>
      </form> : null}
      {confirmed && !next ? <><Notice actions={defaultConnection && skipped.includes(defaultConnection) ? <Button variant="ghost" onClick={() => onIntent({ type: "unskip", name: defaultConnection })}>{t("share.enterKey")}</Button> : undefined}>
        {t("share.done")}
        {firstRun ? <div>{t("share.firstDefault", { connection: defaultConnection ?? t("share.unset"), model: defaultModel ?? t("share.unset") })}</div> : null}
        {firstRun && defaultConnection ? <div>{t(defaultSource === "env" || defaultSource === "stored" ? "share.keyAvailable" : skipped.includes(defaultConnection) ? "share.keySkipped" : "share.keyUnconfirmed")}</div> : null}
      </Notice>{firstRun ? <a class="nav-link" href={formatRoute({ view: "conversation" })} onClick={() => onIntent({ type: "start" })}>{t("share.start")}</a> : null}</> : null}
      {hash && (invalidated || (confirmed && !next)) ? <div class="band"><Button variant="ghost" state={pending} onClick={() => onIntent({ type: "reset" })}>{t("share.cancel")}</Button></div> : null}
    </> : null}
  </div>;
}
