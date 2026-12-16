import { RestartAfterSetup } from "./SetupParts";
import type { ComponentChildren } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { CAPABILITY_CONFIG, formatRoute, type AppModel, type MessageKey } from "../../../ui-core/src";
import type { SettingsTarget } from "../../../ui-core/src/config";
import { exportableSettings, parseSharedSettings, SETTINGS_FILE_LIMIT, type ConfigPreviewValue, type SettingsImportLimit } from "../../../ui-core/src/settings-share";
import { Button } from "../system/components/Button";
import { Check } from "../system/components/Check";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";

import { initShare, projectShare, transitionShare, type ShareEvent, type ShareFacts, type ShareIntent, type ShareState } from "./settings-share-state";

function importLimitMessage(limit: SettingsImportLimit): [MessageKey, Record<string, string | number>] {
  switch (limit.kind) {
    case "batch": return ["share.batchLimit", { count: limit.count }];
    case "path": return ["share.pathLimit", { field: limit.field }];
    case "value": return ["share.valueLimit", { field: limit.field }];
  }
}

type ShareProps = { model: AppModel; firstRun?: boolean; settingId?: string };

export function SettingsShare(props: ShareProps) {
  const owner = props.model.data.owner.value;
  const epoch = owner.state === "connected" && props.model.connection.value === "connected" ? JSON.stringify([owner.info.instance_id, owner.info.operation_epoch]) : "offline";
  return <ShareForm key={epoch} {...props} />;
}

function ShareForm({ model, firstRun = false, settingId }: ShareProps) {
  return <SettingsShareBinding firstRun={firstRun} settingId={settingId} t={model.t.value}
    facts={() => ({ read: model.config.read.value, connected: model.connection.value === "connected", supported: model.data.capabilities.value.includes(CAPABILITY_CONFIG),
      saving: model.config.fieldSaving.value, saved: model.config.lastSaved.value })}
    applyChanges={(hash, changes, target) => model.config.applyChanges(hash, changes, target)} ops={model.ops}
    target={() => model.config.settingsTarget()}
    keyDispatch={(target, hash) => model.config.settingsDispatch(target, hash)}
    onStart={() => model.setup.takeAutoShow()}
    restartControl={<RestartAfterSetup model={model} />} />;
}

export function SettingsShareBinding({ firstRun, settingId, t, facts, applyChanges, ops, target, keyDispatch, onStart, restartControl }: {
  firstRun: boolean; settingId?: string; t: AppModel["t"]["value"]; facts(): ShareFacts;
  applyChanges: AppModel["config"]["applyChanges"]; ops: Pick<AppModel["ops"], "credentialsSet">;
  target?(): SettingsTarget | undefined;
  keyDispatch?(target: SettingsTarget, hash: string): ReturnType<AppModel["config"]["settingsDispatch"]>;
  onStart(): void; restartControl?: ComponentChildren;
}) {
  const state = useSignal(initShare(firstRun));
  const previewTarget = useRef<SettingsTarget>();
  function advance(event: ShareEvent) {
    const next = transitionShare(state.peek(), facts(), event);
    state.value = next;
    return next;
  }
  useEffect(() => () => { advance({ type: "retire" }); }, []);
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
      previewTarget.current = target?.();
      void parseSharedSettings(file).then(result => advance({ type: "fileResult", id, name: file.name, result }), () => advance({ type: "failed", id }));
    } else if (intent.type === "apply" && request.kind === "apply") {
      const changes = request.plan.operations.map(({ change }) => change);
      const approved = previewTarget.current;
      if (target && (!approved || approved.owner !== target()?.owner || approved.hash !== request.plan.hash)) { advance({ type: "failed", id }); return; }
      if (!changes.length) advance({ type: "applyResult", id });
      else void (approved ? applyChanges(request.plan.hash, changes, approved) : applyChanges(request.plan.hash, changes)).then(result => advance({ type: "applyResult", id, result }), () => advance({ type: "failed", id }));
    } else if (intent.type === "key" && request.kind === "key" && intent.input) {
      const value = intent.input.value;
      intent.input.value = "";
      const approved = previewTarget.current;
      const hash = state.peek().receipt?.hash;
      if (target && (!approved || !hash || approved.owner !== target()?.owner)) { advance({ type: "failed", id }); return; }
      const dispatch = approved && hash ? keyDispatch?.(approved, hash) : undefined;
      void (dispatch ? ops.credentialsSet(request.name, value, undefined, dispatch) : ops.credentialsSet(request.name, value)).then(
        result => advance({ type: "keyResult", id, stored: result.ok && result.value.stored === true }),
        () => advance({ type: "failed", id }));
    }
  }
  return <SettingsShareView state={state.value} facts={facts()} t={t} firstRun={firstRun} settingId={settingId} restartControl={restartControl} onIntent={onIntent} />;
}

export function SettingsShareView({ state, facts, t, firstRun, settingId, restartControl, onIntent }: {
  state: ShareState; facts: ShareFacts; t: AppModel["t"]["value"]; firstRun: boolean; settingId?: string;
  restartControl?: ComponentChildren; onIntent(intent: ShareIntent): void;
}) {
  const { file, open, error, omitted, refusal, removed, skipped } = state;
  const { supported } = facts;
  const { hash, plan, warningIdentity, needsConfirmation, confirmed, defaultConnection, defaultModel, defaultSource, next, restart, invalidated, ready, locked, block } = projectShare(state, facts);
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
    <h3>{t("share.title")}</h3>
    {!previewTitle && <p class="muted caption">{t("share.intro")}</p>}
    {!firstRun ? <>
      <div class="band"><div><strong>{t("share.export")}</strong><p class="muted caption">{t("share.portable")}</p></div>
        <Button variant="ghost" disabled={!ready || locked} reasonSlot disabledReason={t(locked ? "activity.actionPending" : !facts.connected ? "activity.actionDisconnected" : "config.fileUnavailable")} onClick={() => onIntent({ type: "export" })}>{t("share.export")}</Button></div>
      <div class="band"><div><strong>{t("share.importAction")}</strong><p class="muted caption">{file?.name ?? t("share.noFile")}</p></div>
        <Button variant="ghost" aria-expanded={open} disabled={locked} reasonSlot disabledReason={t("activity.actionPending")} onClick={() => onIntent({ type: "toggle" })}>{t("threadSettings.change")}</Button></div>
    </> : null}
    {!supported ? <Notice tone="wait">{t("config.readonlyError")}</Notice> : null}
    {error ? <Notice tone="bad">{t(...error)}</Notice> : null}
    {omitted.length ? <Notice tone="wait">{t("share.omitted", { names: omitted.join(", ") })}</Notice> : null}
    {open && refusal ? <Notice tone="bad" actions={refusal.removal ? <Button disabled={locked} reasonSlot disabledReason={t("activity.actionPending")} onClick={() => onIntent({ type: "omitRefused" })}>{t(refusal.removal.wholeConnection ? "share.removeRefusedConnection" : "share.removeRefused", { field: refusal.removal.label })}</Button> : undefined}>{refusal.diagnostic ? t("share.refusedField", { field: refusal.diagnostic, reason: refusal.reason }) : refusal.reason}</Notice> : null}
    {open && removed.length ? <Notice tone="wait">{t("share.importOmitted", { names: removed.map(({ label }) => label).join(", ") })}</Notice> : null}
    {open && !hash && plan?.limit ? <Notice tone="bad">{t(...importLimitMessage(plan.limit))}</Notice> : null}
    {open && !file ? pick : null}
    {open && plan && file ? <>
      {!hash ? <>
        <Notice tone="wait">{t("share.intro")}</Notice>
        <Section t={t} subject="settings-share-preview" spec={{ title: previewTitle!, state: "ready", rows: [
          ...plan.added.map((name): PropertyRowSpec => ({ family: "property", id: `added:${name}`, label: name, value: { kind: "scope", name: t("share.added") } })),
          ...plan.replaced.map((name): PropertyRowSpec => ({ family: "property", id: `replaced:${name}`, label: name, value: { kind: "scope", name: t("share.replaced") } })),
          ...transitions(plan.rows),
        ] }} />
        {plan.warnings.map(warning => <div class="stack" key={warning.name}>
          <Notice tone="wait">{t(warning.source === "stored" ? "share.savedKeyRoute" : "share.otherKeyRoute", { name: warning.name, url: warning.url })}</Notice>
          <Section t={t} subject="settings-share-preview" spec={{ title: warning.name, state: "ready",
            rows: transitions(warning.routing.map(row => ({ ...row, field: `${warning.name}.${row.field}` }))),
          }} />
        </div>)}
        {warningIdentity ? <Check checked={!needsConfirmation} onChange={checked => onIntent({ type: "ack", checked })}>{t("share.confirmRouting")}</Check> : null}
        <div class="setup-actions"><Button variant="primary" disabled={!!block} reasonSlot disabledReason={block ? t(block) : ""} onClick={() => onIntent({ type: "apply" })}>{t("share.apply")}</Button><Button variant="ghost" disabled={locked} reasonSlot disabledReason={t("activity.actionPending")} onClick={() => onIntent({ type: "reset" })}>{t("share.cancel")}</Button></div>
      </> : null}
      {hash && !confirmed ? invalidated ? <Notice tone="wait">{t("share.changed")}</Notice> : <Notice>{t("share.applying")}</Notice> : null}
      {restart && confirmed && !next ? restartControl : null}
      {next ? <form class="setup-key-step" key={next} onSubmit={event => {
        event.preventDefault();
        onIntent({ type: "key", input: event.currentTarget.querySelector('input[type="password"]') });
      }}>
        <Field label={t("share.keyLabel", { name: next })} help={t("share.keyNote")} type="password" autoComplete="new-password" required disabled={locked} />
        <div class="setup-actions"><Button type="submit" variant="primary" disabled={locked} reasonSlot disabledReason={t("activity.actionPending")}>{t("share.saveKey")}</Button><Button variant="ghost" disabled={locked} reasonSlot disabledReason={t("activity.actionPending")} onClick={() => onIntent({ type: "skip", name: next })}>{t("share.skipKey")}</Button></div>
      </form> : null}
      {confirmed && !next ? <><Notice actions={defaultConnection && skipped.includes(defaultConnection) ? <Button onClick={() => onIntent({ type: "unskip", name: defaultConnection })}>{t("share.enterKey")}</Button> : undefined}>
        {t("share.done")}
        {firstRun ? <div>{t("share.firstDefault", { connection: defaultConnection ?? t("share.unset"), model: defaultModel ?? t("share.unset") })}</div> : null}
        {firstRun && defaultConnection ? <div>{t(defaultSource === "env" || defaultSource === "stored" ? "share.keyAvailable" : skipped.includes(defaultConnection) ? "share.keySkipped" : "share.keyUnconfirmed")}</div> : null}
      </Notice>{firstRun ? <a class="nav-link" href={formatRoute({ view: "conversation" })} onClick={() => onIntent({ type: "start" })}>{t("share.start")}</a> : null}</> : null}
      {hash && (invalidated || (confirmed && !next)) ? <Button variant="ghost" disabled={locked} reasonSlot disabledReason={t("activity.actionPending")} onClick={() => onIntent({ type: "reset" })}>{t("share.cancel")}</Button> : null}
    </> : null}
  </div>;
}
