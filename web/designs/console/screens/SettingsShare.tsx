import { RestartAfterSetup } from "./SetupParts";
import { useEffect, useRef, useState } from "preact/hooks";
import { CAPABILITY_CONFIG, formatRoute, showConfigValue, type AppModel, type MessageKey } from "../../../ui-core/src";
import { exportableSettings, settingsPreview, parseSharedSettings, SETTINGS_FILE_LIMIT, type ImportScope, type ImportedSettings, type SettingsImportFailure, type SettingsImportLimit } from "../../../ui-core/src/settings-share";
import { Button } from "../system/components/Button";
import { Check } from "../system/components/Check";
import { FactList } from "../system/components/FactList";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { SettingRow } from "../system/components/SettingRow";

function importFailureMessage(error: SettingsImportFailure): [MessageKey, Record<string, string | number>?] {
  switch (error.kind) {
    case "too_large": return ["share.tooLarge"];
    case "read_failed": return ["share.readFailed"];
    case "invalid_utf8": return ["share.invalidUtf8"];
    case "nothing_importable": return ["share.nothingImportable"];
    case "syntax": return ["share.syntax", { line: error.line, column: error.column }];
    case "not_serializable": return ["share.notSerializable", { field: error.field }];
  }
}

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
  return <ShareForm key={owner.state === "connected" ? owner.info.instance_id : owner.state} {...props} />;
}

function ShareForm({ model, firstRun = false, settingId }: ShareProps) {
  const t = model.t.value;
  const read = model.config.read.value;
  const facts = read.value;
  const [file, setFile] = useState<{ name: string; imported: ImportedSettings }>();
  const [error, setError] = useState<[MessageKey, Record<string, string | number>?]>();
  const [refusal, setRefusal] = useState<{ removal?: ImportScope; diagnostic?: string; reason: string }>();
  const [removed, setRemoved] = useState<readonly ImportScope[]>([]);
  const [omitted, setOmitted] = useState<string[]>([]);
  const [ack, setAck] = useState<string>();
  const [receipt, setReceipt] = useState<{ hash: string; wrote: boolean }>();
  const hash = receipt?.hash;
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const [open, setOpen] = useState(firstRun);
  const active = useRef(true);
  const pending = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const supported = model.data.capabilities.value.includes(CAPABILITY_CONFIG);
  const ready = supported && model.connection.value === "connected" && !!facts?.file.valid && !!facts.file.contentHash && !read.error && !read.loading;
  const plan = file && facts ? settingsPreview(file.imported, facts, removed.map(({ sourcePath }) => sourcePath)) : undefined;
  const warningIdentity = plan?.routingIdentity;
  const needsConfirmation = !!warningIdentity && ack !== warningIdentity;
  const confirmed = !!receipt && ready && facts?.file.contentHash === hash
    && (!receipt.wrote || model.config.lastSaved.value?.hash === hash);
  const values = facts?.file.values;
  const defaultConnection = typeof values?.default_connection === "string" ? values.default_connection : undefined;
  const defaultModel = typeof values?.default_model === "string" ? values.default_model : undefined;
  const defaultSource = defaultConnection ? facts?.file.credentialSource?.[defaultConnection] : undefined;
  const keys = plan?.connectionNames ?? [];
  const next = confirmed ? [
    ...keys.filter(name => name === defaultConnection),
    ...keys.filter(name => name !== defaultConnection),
  ].find(name => {
    const source = facts?.file.credentialSource?.[name];
    return source !== "env" && source !== "stored" && !skipped.includes(name);
  }) : undefined;
  const restart = hash && model.config.lastSaved.value?.hash === hash && model.config.lastSaved.value.restartRequired;
  const invalidated = hash && !confirmed && !model.config.fieldSaving.value && !read.loading;
  const locked = busy || model.config.fieldSaving.value;
  const run = async (work: () => Promise<void>, failed: MessageKey = "share.failed") => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true); setError(undefined);
    try { await work(); }
    catch { if (active.current) setError([failed]); }
    finally { pending.current = false; if (active.current) setBusy(false); }
  };
  const reset = () => { setFile(undefined); setReceipt(undefined); setError(undefined); setSkipped([]); setAck(undefined); setRefusal(undefined); setRemoved([]); };
  const readFile = (picked?: File) => {
    if (!picked || locked || !ready || !open || pending.current) return;
    reset();
    void run(async () => {
      const result = await parseSharedSettings(picked);
      if (!active.current) return;
      if (result.ok) setFile({ name: picked.name, imported: result.settings });
      else setError(importFailureMessage(result.error));
    });
  };
  const download = () => {
    if (!ready || !facts) return;
    try {
      setOmitted([]);
      setError(undefined);
      const { text: body, omitted } = exportableSettings(facts);
      if (new Blob([body]).size > SETTINGS_FILE_LIMIT) throw new Error();
      const url = URL.createObjectURL(new Blob([body], { type: "application/toml;charset=utf-8" }));
      try {
        const link = document.createElement("a");
        link.href = url; link.download = "shellboy-settings.toml"; link.click(); setOmitted(omitted);
      } finally { URL.revokeObjectURL(url); }
    } catch { setError(["share.failed"]); }
  };
  const decideApply = () => {
    if (locked || pending.current) return { block: "activity.actionPending" } as const;
    if (model.connection.value !== "connected") return { block: "activity.actionDisconnected" } as const;
    if (!ready) return { block: "config.fileUnavailable" } as const;
    if (hash) return { block: "share.alreadyApplied" } as const;
    if (needsConfirmation) return { block: "share.confirmRoutingNeeded" } as const;
    if (refusal?.removal || !plan?.canApply || plan.limit) return { block: "share.resolvePreview" } as const;
    return { plan } as const;
  };
  const decision = decideApply();
  const apply = () => {
    const next = decideApply();
    if (!next.plan) return;
    const candidate = next.plan;
    void run(async () => {
      setRefusal(undefined);
      const changes = candidate.operations.map(({ change }) => change);
      if (!changes.length) {
        setReceipt({ hash: candidate.hash, wrote: false });
        return;
      }
      const outcome = await model.config.applyChanges(candidate.hash, changes);
      if (!active.current) return;
      if (outcome.kind === "admitted") {
        setReceipt({ hash: outcome.hash, wrote: true });
      } else if (outcome.kind === "refused" && outcome.error) {
        const failure = outcome.error;
        const details = failure.kind === "owner" && failure.details && typeof failure.details === "object" ? failure.details as Record<string, unknown> : undefined;
        const index = details?.change_index;
        const at = details?.written === false && typeof index === "number" && Number.isSafeInteger(index) && index >= 0 ? index : undefined;
        const removal = at === undefined ? undefined : candidate.operations[at]?.scope;
        const diagnostic = typeof details?.field === "string" ? details.field : removal?.label;
        setRefusal({ removal, diagnostic, reason: failure.message });
      } else {
        setError(["share.failed"]);
      }
    });
  };
  const saveKey = (input: HTMLInputElement | null) => {
    if (!next || !input?.value || locked || !hash || pending.current || model.config.read.peek().value?.file.contentHash !== hash) return;
    const value = input.value;
    input.value = "";
    void run(async () => {
      const result = await model.ops.credentialsSet(next, value);
      if (!result.ok || result.value.stored !== true) throw new Error();
      if (active.current) {
        // Credential writes do not necessarily emit a config hint. Re-read the owner's key sources once.
        model.config.configChanged();
      }
    });
  };
  const pick = <div onDragOver={event => event.preventDefault()} onDrop={event => {
    event.preventDefault();
    if (event.dataTransfer?.files.length === 1) readFile(event.dataTransfer.files[0]);
  }}><Field label={t("share.choose")} help={t("share.drop")} type="file" accept=".toml,application/toml,text/plain" disabled={!ready || locked} onChange={event => {
    const input = event.currentTarget;
    readFile(input.files?.[0]); input.value = "";
  }} /></div>;
  const transitions = (changes: readonly { field: string; before: unknown; value?: unknown }[]) => changes.map(({ field, before, value }) => ({
    label: field, mono: true, value: `${showConfigValue(before) ?? t("share.unset")} → ${showConfigValue(value) ?? t("share.unset")}`,
  }));
  return <Section title={t("share.title")} sub={file && !hash ? t("share.preview", { name: file.name }) : t("share.intro")} {...(settingId ? { settingId } : {})}>
    {!firstRun ? <>
      <SettingRow label={t("share.export")} read={t("share.portable")} control={<Button variant="ghost" disabled={!ready || locked} disabledReason={t(locked ? "activity.actionPending" : model.connection.value !== "connected" ? "activity.actionDisconnected" : "config.fileUnavailable")} onClick={download}>{t("share.export")}</Button>} />
      <SettingRow label={t("share.importAction")} read={file?.name ?? t("share.noFile")} control={<Button variant="ghost" aria-expanded={open} disabled={locked} disabledReason={t("activity.actionPending")} onClick={() => { if (open) reset(); setOpen(!open); }}>{t("threadSettings.change")}</Button>} />
    </> : null}
    {!supported ? <Notice tone="wait">{t("config.readonlyError")}</Notice> : null}
    {error ? <Notice tone="bad">{t(...error)}</Notice> : null}
    {omitted.length ? <Notice tone="wait">{t("share.omitted", { names: omitted.join(", ") })}</Notice> : null}
    {open && refusal ? <Notice tone="bad" actions={refusal.removal ? <Button disabled={locked} disabledReason={t("activity.actionPending")} onClick={() => {
      const removal = refusal.removal;
      if (!removal) return;
      setRemoved([...removed, removal]); setAck(undefined); setRefusal(undefined);
    }}>{t(refusal.removal.wholeConnection ? "share.removeRefusedConnection" : "share.removeRefused", { field: refusal.removal.label })}</Button> : undefined}>{refusal.diagnostic ? t("share.refusedField", { field: refusal.diagnostic, reason: refusal.reason }) : refusal.reason}</Notice> : null}
    {open && removed.length ? <Notice tone="wait">{t("share.importOmitted", { names: removed.map(({ label }) => label).join(", ") })}</Notice> : null}
    {open && !hash && plan?.limit ? <Notice tone="bad">{t(...importLimitMessage(plan.limit))}</Notice> : null}
    {open && !file ? pick : null}
    {open && plan && file ? <>
      {!hash ? <>
        <Notice tone="wait">{t("share.intro")}</Notice>
        <FactList missing={t("share.unset")} facts={[
          ...plan.added.map(name => ({ label: name, value: t("share.added") })),
          ...plan.replaced.map(name => ({ label: name, value: t("share.replaced") })),
          ...transitions(plan.rows),
        ]} />
        {plan.warnings.map(warning => <div class="stack" key={warning.name}>
          <Notice tone="wait">{t(warning.source === "stored" ? "share.savedKeyRoute" : "share.otherKeyRoute", { name: warning.name, url: warning.url })}</Notice>
          <FactList missing={t("share.unset")} facts={transitions(warning.routing.map(row => ({ ...row, field: `${warning.name}.${row.field}` })))} />
        </div>)}
        {warningIdentity ? <Check checked={!needsConfirmation} onChange={checked => setAck(checked ? warningIdentity : undefined)}>{t("share.confirmRouting")}</Check> : null}
        <div class="setup-actions"><Button variant="primary" disabled={!!decision.block} disabledReason={decision.block ? t(decision.block) : ""} onClick={apply}>{t("share.apply")}</Button><Button variant="ghost" disabled={locked} disabledReason={t("activity.actionPending")} onClick={reset}>{t("share.cancel")}</Button></div>
      </> : null}
      {hash && !confirmed ? invalidated ? <Notice tone="wait">{t("share.changed")}</Notice> : <Notice>{t("share.applying")}</Notice> : null}
      {restart && confirmed && !next ? <RestartAfterSetup model={model} /> : null}
      {next ? <form class="setup-key-step" key={next} onSubmit={event => {
        event.preventDefault();
        saveKey(event.currentTarget.querySelector('input[type="password"]'));
      }}>
        <Field label={t("share.keyLabel", { name: next })} help={t("share.keyNote")} type="password" autoComplete="new-password" required disabled={locked} />
        <div class="setup-actions"><Button type="submit" variant="primary" disabled={locked} disabledReason={t("activity.actionPending")}>{t("share.saveKey")}</Button><Button variant="ghost" disabled={locked} disabledReason={t("activity.actionPending")} onClick={() => setSkipped([...skipped, next])}>{t("share.skipKey")}</Button></div>
      </form> : null}
      {confirmed && !next ? <><Notice actions={defaultConnection && skipped.includes(defaultConnection) ? <Button onClick={() => setSkipped(skipped.filter(name => name !== defaultConnection))}>{t("share.enterKey")}</Button> : undefined}>
        {t("share.done")}
        {firstRun ? <div>{t("share.firstDefault", { connection: defaultConnection ?? t("share.unset"), model: defaultModel ?? t("share.unset") })}</div> : null}
        {firstRun && defaultConnection ? <div>{t(defaultSource === "env" || defaultSource === "stored" ? "share.keyAvailable" : skipped.includes(defaultConnection) ? "share.keySkipped" : "share.keyUnconfirmed")}</div> : null}
      </Notice>{firstRun ? <a class="nav-link" href={formatRoute({ view: "conversation" })} onClick={() => model.setup.takeAutoShow()}>{t("share.start")}</a> : null}</> : null}
      {hash && (invalidated || (confirmed && !next)) ? <Button variant="ghost" disabled={locked} disabledReason={t("activity.actionPending")} onClick={reset}>{t("share.cancel")}</Button> : null}
    </> : null}
  </Section>;
}
