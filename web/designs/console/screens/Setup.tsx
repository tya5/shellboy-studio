import { AgentCommandEditor } from "./AgentConnectionSettings";
import { useRef, useState } from "preact/hooks";
import { CAPABILITY_CONNECTION_SETUP, DIALECTS, formatRoute, OLLAMA_CONTEXT_URL, SERVICES, type AppModel, type DesignContext, type MessageKey } from "../../../ui-core/src";
import { ActionRow, Button } from "../system/components/Button";
import { Check } from "../system/components/Check";
import { ChoiceList } from "../system/components/ChoiceList";
import { Field } from "../system/components/Field";
import { Section as TypedSection } from "../system/section/Section";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Rich } from "../system/InlineText";
import { SetupEmbedding } from "./SetupEmbedding";
import { External, FIRST_SETUP_GUIDE, RestartAfterSetup, TestResult, Unavailable } from "./SetupParts";
import { SettingsShare } from "./SettingsShare";
import { blocked, control, running } from "../system/connection-status";

/** Longest model list drawn at once; the filter narrows the rest. */
const MODELS_SHOWN = 50;

function SavedNext({ model, secondary }: { model: AppModel; secondary: boolean }) {
  const [first] = useState(() => model.canCreateFirstThread());
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const t = model.t.value;
  const href = formatRoute({ view: "conversation" });
  if (secondary) return <a class="nav-link" href={href}>{t("setup.done")}</a>;
  if (!first) return <Button variant="primary" href={href}>{t("setup.done")}</Button>;
  return <Button variant="primary" state={pending ? running(t("activity.actionPending")) : undefined} onClick={async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    const route = model.route.peek();
    try { await model.createThread(() => model.route.peek() === route); }
    finally { busy.current = false; setPending(false); }
  }}>{t("action.new")}</Button>;
}

export function Setup({ context }: { context: DesignContext }) {
  const model = context.model;
  const t = model.t.value;
  const s = model.setup;
  const [filter, setFilter] = useState("");
  const [external, setExternal] = useState(false);
  const probe = s.probe.value;
  const service = s.service.value;
  const env = s.env.value;
  const test = s.test.value;
  const save = s.saveState.value;
  const testBlock = s.testBlock.value;
  const saveBlock = s.saveBlock.value;
  const lang = model.lang.value;
  const available = model.data.capabilities.value.includes(CAPABILITY_CONNECTION_SETUP);

  const head = (
    <PageHeader title={t(external ? "view.setup" : "setup.title")} description={t(external ? "agentConnection.setupIntro" : "setup.intro")} />
  );
  if (!available)
    return (
      <div class="mon">
        <div class="setup">
          {head}
          <Unavailable t={t} />
        </div>
      </div>
    );
  if (probe.state !== "ready")
    return (
      <div class="mon">
        <div class="setup">
          {head}
          {probe.state === "unreadable" ? <Notice tone="bad" actions={<>
            <Button variant="retry" onClick={() => void s.readFile()}>{t("action.retry")}</Button>
            <External href={FIRST_SETUP_GUIDE}>{t("setup.guide")}</External>
          </>}>
            {t("setup.fileRepair")}{probe.path ? <div class="mono">{probe.path}</div> : null}
            {probe.message ? <div class="caption">{probe.message}</div> : null}
          </Notice> : <Notice>{t("setup.reading")}</Notice>}
        </div>
      </div>
    );

  if (model.route.value.step === "embedding") return <SetupEmbedding context={context} />;
  if (model.route.value.step === "share") return <div class="mon"><div class="setup">{head}<SettingsShare model={model} firstRun /></div></div>;

  if (save.kind === "saved") {
    const embed = model.embedding;
    return (
      <div class="mon">
        <div class="setup">
          <div class="stack" role="region" aria-label={t("setup.saved.title")}>
            <h3>{t("setup.saved.title")}</h3>
            <p class="muted">{<Rich text={save.madeDefault ? t("setup.saved.body", { name: save.connection, model: save.model }) : t("setup.saved.bodyKept", { name: save.connection })} />}</p>
            {save.replaced ? <p><Rich text={t("setup.saved.replaced")} /></p> : null}
            <p>
              <Rich text={save.usesStoredKey ? (save.keyPath ? t("setup.saved.keyAt", { path: save.keyPath }) : t("setup.saved.keyAtUnknown")) : service?.envName ? t("setup.saved.keyEnv", { name: service.envName }) : ""} />
            </p>
            {save.restart === "required" ? <RestartAfterSetup model={model} /> : <Notice tone={save.restart === "none" ? undefined : "wait"}>
              <Rich text={t(`setup.saved.restart.${save.restart}` as MessageKey)} />
            </Notice>}
            <div class="setup-actions">
              {embed.returning.value ? (
                <Button variant="primary" href={formatRoute({ view: "setup", step: "embedding" })} onClick={() => embed.comeBack(save.connection)}>
                  {t("setup.embed.back")}
                </Button>
              ) : null}
              <SavedNext model={model} secondary={embed.returning.value} />
            </div>
          </div>
          {embed.returning.value ? null : (
            <div class="stack" role="region" aria-label={t("setup.embed.offerTitle")}>
              <h3>{t("setup.embed.offerTitle")}</h3>
              <p class="muted">{t("setup.embed.offerBody")}</p>
              <div class="setup-actions">
                <a class="nav-link" href={formatRoute({ view: "setup", step: "embedding" })} onClick={() => embed.comeBack(save.connection)}>
                  {t("setup.embed.open")}
                </a>
                <a class="nav-link" href={formatRoute({ view: "conversation" })}>
                  {t("setup.embed.skip")}
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const saving = save.kind === "saving";
  const manualModel = s.catalogMissing.value;
  // The saving part stands once the test passed or the catalog is missing; then Save is the one main action and Test a Text action (Studio issue 658).
  const savePart = !!service && (test.kind === "ok" || manualModel);
  const needle = filter.trim().toLowerCase();
  const matching = s.models.value.filter((m) => m.toLowerCase().includes(needle));
  const shown = matching.slice(0, MODELS_SHOWN);

  return (
    <div class="mon"><div class="setup">{head}
      <div class="stack" role="region" aria-label={t(external ? "agentConnection.provider" : "setup.connectionDetails")}>
        <PageHeader title={t(external ? "agentConnection.provider" : "setup.connectionDetails")} actions={saving ? undefined : <a class="nav-link" href={formatRoute({ view: "setup", step: "share" })}>{t("share.importAction")}</a>} />
        <fieldset class="setup-fields" disabled={saving}>
        <Field as="select" label={t("setup.svc.label")} value={external ? "external" : service?.id ?? ""} onSelectChange={(id) => {
          setExternal(id === "external");
          const preset = SERVICES.find((entry) => entry.id === id);
          if (id === "external") model.config.ensure();
          if (preset) { setFilter(""); s.choose(preset.id); }
        }} options={[{ value: "", label: t("setup.svc.choose"), disabled: true }, ...SERVICES.map((p) => ({ value: p.id, label: p.label[lang] })), { value: "external", label: t("agentConnection.provider") }]} help={!external && service ? t(`setup.svc.${service.id}` as MessageKey) : undefined} />
        {external ? <AgentCommandEditor model={model} hash={model.config.read.value.value?.file.contentHash ?? ""} /> : <>
        {service ? <>
          {service.askUrl || s.editing.value ? <Field label={t("setup.url.label")} class="mono" placeholder="https://" autoComplete="off" spellcheck={false} value={s.baseUrl.value} onInput={(e) => s.setBaseUrl(e.currentTarget.value)} help={t(service.id === "local" ? "setup.url.local" : service.id === "litellm" ? "setup.url.litellm" : "setup.url.other")} /> : <TypedSection t={t} subject="setup-endpoint" spec={{ title: t("setup.url.fixed"), state: "ready", headingAction: { kind: "action", label: t("setup.edit.short"), name: t("setup.edit"), run: () => s.editConnection() }, rows: [{ family: "property", id: "endpoint", label: t("setup.url.fixed"), value: service.baseUrl ? { kind: "command", command: service.baseUrl } : { kind: "missing" } }] }} />}
          {service.askDialect || s.editing.value ? <Field as="select" label={t("setup.dialect.label")} value={s.api.value} onSelectChange={(value) => {
            const dialect = DIALECTS.find((entry) => entry === value);
            if (dialect) s.setApi(dialect);
          }} options={DIALECTS.map((value) => ({ value, label: t(`setup.dialect.${value}` as MessageKey) }))} /> : null}
          {!s.editing.value && service.askUrl && !service.askDialect ? <Button variant="ghost" onClick={() => s.editConnection()}>{t("setup.edit")}</Button> : null}
          {service.needsKey ? <>
            {env.kind === "checking" ? <div class="muted">{t("setup.env.checking", { name: service.envName ?? "" })}</div> : null}
            {env.kind === "offered" ? <Notice actions={<><Button variant="primary" onClick={() => s.useEnv()}>{t("setup.env.use", { name: env.name })}</Button><Button variant="ghost" onClick={() => s.declineEnv()}>{t("setup.env.other")}</Button></>}><Rich text={t("setup.env.found", { name: env.name })} /></Notice> : null}
            {env.kind === "using" ? <Notice actions={<Button variant="ghost" onClick={() => s.replaceKey()}>{t("setup.env.other")}</Button>}><Rich text={t("setup.env.using", { name: env.name })} /></Notice> : null}
            {env.kind !== "offered" && env.kind !== "using" && env.kind !== "checking" ? s.keyHeld.value ? <Notice actions={<Button variant="ghost" onClick={() => s.replaceKey()}>{t("setup.key.replace")}</Button>}>{t("setup.key.held")}</Notice> : <>
              <Field label={t("setup.key.label")} placeholder={t("setup.key.label")} type="password" help={t("setup.apiKeyNote")} autoComplete="off" spellcheck={false} value={s.keyDraft.value} onInput={(e) => s.setKeyDraft(e.currentTarget.value)} />
              {service.keyPageUrl && !saving ? <External href={service.keyPageUrl}>{t("setup.key.page")}</External> : null}
            </> : null}
          </> : null}
          <p class="muted caption">{t("setup.test.sub")}</p>
        </> : null}
        <ActionRow>{savePart ? <Button variant="ghost" {...control(blocked(testBlock, t), undefined)} reasonSlot onClick={() => void s.runTest()}>{t("setup.test.run")}</Button>
          : <Button variant="primary" {...control(blocked(testBlock, t), undefined)} reasonSlot onClick={() => void s.runTest()}>{t("setup.test.run")}</Button>}
          {model.setup.needed.value && !saving ? <a class="nav-link" href={formatRoute({ view: "conversation" })}>{t("setup.later")}</a> : null}</ActionRow>
        {service ? <>
          {manualModel ? <Notice tone="wait">{t("setup.model.catalogMissing", { status: test.kind === "failed" ? test.status ?? "" : "" })}</Notice> : <TestResult t={t} state={test} />}
          {service.listSkipsKey && test.kind === "ok" ? <div class="muted caption">{t("setup.test.listSkipsKey")}</div> : null}
          {savePart ? <>
            {s.hasDefault.value ? <Check checked={s.makeDefault.value} onChange={(on) => s.setMakeDefault(on)} note={t("setup.default.have")}>{t("setup.default.label")}</Check> : null}
            {s.makeDefault.value ? <>
              <h4 class="card-subheading">{t("setup.model.list")}</h4>
              {service.id === "local" ? <Notice tone="wait" actions={saving ? undefined : <External href={OLLAMA_CONTEXT_URL}>{t("setup.model.localLink")}</External>}>{t("setup.model.localWarn")}</Notice> : null}
              {s.models.value.length > MODELS_SHOWN ? <Field ariaLabel={t("setup.model.filter")} placeholder={t("setup.model.filter")} autoComplete="off" value={filter} onInput={(e) => setFilter(e.currentTarget.value)} /> : null}
              {shown.length > 0 ? <ChoiceList label={t("setup.model.list")} mono scroll value={s.model.value} onChange={(m) => s.setModel(m)} choices={shown.map((m) => ({ value: m, label: m }))} /> : manualModel ? null : <div class="muted">{t("setup.model.none")}</div>}
              {matching.length > shown.length ? <div class="muted caption">{t("setup.model.shown", { n: shown.length, total: matching.length })}</div> : null}
              <Field label={t("setup.model.type")} class="mono" placeholder={t("setup.model.type")} autoComplete="off" spellcheck={false} value={s.model.value} help={t(s.models.value.length ? "setup.model.hint" : "setup.model.manual")} onInput={(e) => s.setModel(e.currentTarget.value)} />
            </> : null}
            <Field label={t("setup.name.label")} class="mono" placeholder={t("setup.name.label")} autoComplete="off" spellcheck={false} value={s.nameDraft.value ?? s.suggestedName.value} onInput={(e) => s.setName(e.currentTarget.value)} help={<Rich text={t("setup.name.hint")} />} />
            {s.nameProblem.value ? <Notice tone="bad"><Rich text={t(`setup.name.${s.nameProblem.value}` as MessageKey)} /></Notice> : null}
            {s.replaces.value && !s.nameProblem.value ? <Notice tone="wait"><Rich text={t("setup.name.replaces", { name: s.connectionName.value })} /><Check checked={s.confirmReplace.value} onChange={(on) => s.setConfirmReplace(on)}>{t("setup.name.confirm", { name: s.connectionName.value })}</Check></Notice> : null}
            {save.kind === "failed" ? <Notice tone="bad">{save.message}</Notice> : null}
            <div class="setup-actions"><Button variant="primary" {...control(blocked(saveBlock, t), undefined)} reasonSlot onClick={() => void s.save()}>{t("setup.save.run")}</Button></div>
          </> : null}
        </> : null}
        </>}
        </fieldset>
      </div>
    </div></div>
  );
}
