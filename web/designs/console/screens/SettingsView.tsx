import { Instructions } from "./Instructions";
import { SettingsLocations } from "./SettingsLocations";
import { CoreSettings } from "./CoreSettings";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { GuideSourcesSettings, guideSearchRows } from "./GuideRegistration";
import { isImeKeydown, CAPABILITY_CONFIG, DEFAULT_RETAINED_BYTES, RETAINED_MIB, parseRetainedBudgetMiB, CONFIG_FIELDS, fieldOf, formatRoute, settingsSection, SETTINGS_SECTIONS, valueAt, translator, type ConfigKey, type MessageKey, type DesignContext, type SettingsSection } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { EffortControl } from "../system/components/ModelPicker/EffortControl";
import { Field } from "../system/components/Field";
import { SettingRow } from "../system/components/SettingRow";
import { FactList, type Fact } from "../system/components/FactList";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { PairingQr } from "../system/components/PairingQr";
import { Section } from "../system/components/Section";
import { SubView } from "../system/components/SubView";
import { Icon, type IconRole } from "../system/components/Icon";
import { AppearanceChoices, appearanceSearchRows } from "./Appearance";
import { StudioUpdates } from "./StudioUpdates";
import { LoginStartup } from "./LoginStartup";
import { ListRow, rowButton } from "../system/components/ListRow";
import { WorkSheet } from "../system/components/WorkSheet";
import { SettingsShare } from "./SettingsShare";
import { connectionSettings, ConnectionDetail, ConnectionActionSurface, ConnectionModelRow, ConfigControl, ConfigPanel, SettingFeedback, configRowValue, receiptLabel, type ConnectionConfirmation } from "./SettingsConfig";

import { settingSearch, type SettingSearch } from "./setting-search";

const ICONS: Record<SettingsSection, IconRole> = { general: "settings.general", connections: "settings.connections", appearance: "settings.appearance", storage: "settings.storage", index: "settings.index", instructions: "settings.agent", docs: "settings.agent", studio: "settings.studio", core: "settings.core" };

export function SettingsView({ context }: { context: DesignContext }) {
  return <SettingsScreen context={context} canEdit={context.model.data.capabilities.value.includes(CAPABILITY_CONFIG)} />;
}

export function SettingsScreen({ context, canEdit }: { context: DesignContext; canEdit: boolean }) {
  const model = context.model;
  const t = model.t.value;
  const addConnection = useRef<HTMLButtonElement>(null);
  const shareConnection = useRef<HTMLButtonElement>(null);
  const backToConnections = useRef<HTMLButtonElement>(null);
  const connectionsHost = useRef<HTMLDivElement>(null);
  const connectionRows = useRef(new Map<string, HTMLButtonElement>());
  const origin = useRef<{ name: string; scrollTop: number }>();
  const [selectedConnection, selectConnection] = useState<string>();
  useEffect(() => () => { if (selectedConnection) model.config.discardCommandDraft(selectedConnection); }, [model, selectedConnection]);
  const [shareOpen, setShareOpen] = useState(false);
  const section = settingsSection(model.route.value);
  const returnToConversation = formatRoute({ view: "conversation", threadId: model.selectedId.value });
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !isImeKeydown(event)) window.location.hash = returnToConversation.slice(1);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [returnToConversation]);
  const [confirmation, setConfirmation] = useState<ConnectionConfirmation>();
  const present = (opening: ConnectionConfirmation) => {
    if (!model.config.presentConfirmation(opening.intent)) return false;
    setConfirmation(opening);
    return true;
  };
  useEffect(() => {
    if (section === "connections") return;
    origin.current = undefined;
    selectConnection(undefined);
    setShareOpen(false);
    const presented = model.config.presentedConfirmation.peek();
    if (presented) model.config.closeConnectionAction(presented.intent);
    setConfirmation(undefined);
  }, [section]);
  useEffect(() => { if (section === "studio") void model.loadPairingHosts(); }, [section, model]);
  const facts = model.config.read.value.value;
  const editable = canEdit && !model.config.read.value.error && facts?.file.valid === true;
  const pendingSettingFocus = model.pendingSettingFocus.value;
  const config = facts?.file.values ?? facts?.loaded.values;
  const connectionNames = canEdit && !model.config.read.value.error ? Object.keys(config?.connections ?? {}) : [];
  const settings = connectionSettings(connectionNames, editable);
  const targetSetting = settings.find(setting => setting.settingId === pendingSettingFocus);
  const activeConnection = connectionNames.includes(selectedConnection ?? "") ? selectedConnection : undefined;
  const actionTarget = pendingSettingFocus === "connections.add" ? addConnection : pendingSettingFocus === "connections.share" ? shareConnection : undefined;
  const lastConnectionLayout = useRef<{ section: SettingsSection; name?: string }>();
  useLayoutEffect(() => {
    const previous = lastConnectionLayout.current;
    lastConnectionLayout.current = { section, name: activeConnection };
    if (section !== "connections") return;
    const pane = connectionsHost.current?.closest<HTMLElement>(".subview-main");
    if (!pane) return;
    const scroller = settingsScroller(pane);
    const changed = previous?.section !== section || previous.name !== activeConnection;
    if (activeConnection && changed) scroller.scrollTop = 0;
    if (targetSetting || actionTarget) {
      const name = targetSetting?.name;
      if (name !== activeConnection) { selectConnection(name); return; }
      const row = targetSetting && [...(connectionsHost.current?.querySelectorAll<HTMLElement>("[data-setting-id]") ?? [])]
        .find(element => element.dataset.settingId === targetSetting.settingId);
      const destination = actionTarget?.current ?? row;
      if (!destination) return;
      const disclosure = targetSetting?.field.placement === "advanced" && row?.closest("details");
      if (disclosure) disclosure.open = true;
      destination.scrollIntoView?.({ block: "nearest" });
      const control = actionTarget?.current ?? row?.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), button:not(:disabled)");
      control?.focus({ preventScroll: true });
      model.pendingSettingFocus.value = undefined;
      return;
    }
    if (!changed) return;
    if (activeConnection) {
      if (confirmation) return;
      backToConnections.current?.focus({ preventScroll: true });
      return;
    }
    const target = origin.current;
    if (!target) return;
    origin.current = undefined;
    if (confirmation) return;
    scroller.scrollTop = target.scrollTop;
    const row = connectionRows.current.get(target.name) ?? addConnection.current;
    row?.scrollIntoView?.({ block: "nearest" });
    row?.focus({ preventScroll: true });
  });
  const rows = new Map<SettingsSection, SettingSearch[]>();
  const body = (section: SettingsSection) => {
    const search = (settingId: string, key: MessageKey, notes: readonly MessageKey[] = [], scope?: string) => {
      const entry = settingSearch(t, settingId, key, notes, scope);
      const list = rows.get(section) ?? [];
      list.push(entry);
      rows.set(section, list);
      return { settingId, label: t(key) };
    };
    const fileFact = (keyLabel: MessageKey, key: ConfigKey, noteKey?: MessageKey): Fact => {
      const props = search(key, keyLabel, noteKey ? [noteKey] : []);
      const { label } = props;
      const note = noteKey ? t(noteKey) : undefined;
      const spec = CONFIG_FIELDS[key];
      const path = key.split(".");
      if (spec && editable) return { ...props, note, control: <ConfigControl model={model} path={path} label={label} spec={spec} /> };
      const value = spec && facts ? configRowValue(t, facts, path) : undefined;
      return { ...props, note, ...(value !== undefined ? { value } : {}) };
    };
    const missing = t("common.notReadable");
    const defaultConnection = valueAt(facts?.file.values, ["default_connection"]);
    const effortPath = typeof defaultConnection === "string" ? ["connections", defaultConnection, "default_effort"] : undefined;
    const effortLabel = t("set.models.defaultEffort");
    const effortValue = effortPath ? valueAt(facts?.file.values, effortPath) : undefined;
    const effortProps = section === "general" ? search("default-effort", "set.models.defaultEffort", ["set.models.effortNote"]) : { label: effortLabel };
    const effort: Fact = effortPath && editable
      ? { ...effortProps, note: t("set.models.effortNote"), control: <div class="stack"><EffortControl revealOther label={effortLabel} value={typeof effortValue === "string" ? effortValue : ""} reset={model.config.fieldError.value?.field === fieldOf(effortPath) ? model.config.fieldError.value : undefined} labels={{ default: t("model.effort.default"), low: "low", medium: "medium", high: "high", other: t("model.effort.other") }} disabled={model.config.fieldSaving.value} disabledReason={t("activity.actionPending")} onSelect={(value) => void model.config.saveField(effortPath, value, "text")} onCommit={(value) => void model.config.saveField(effortPath, value, "text")} /><SettingFeedback model={model} paths={[effortPath]} /></div> }
      : { ...effortProps, ...(effortPath && facts ? { value: configRowValue(t, facts, effortPath) } : {}) };

    switch (section) {
      case "core": return <CoreSettings model={model} />;
      case "general":
        return <><Section title={t("set.models.defaults")}><ConfigPanel model={model}><FactList missing={missing} unavailable={t("config.cardUnavailable")} facts={[
            ...(editable ? [{ ...search("default_model", "set.models.defaultModel", ["set.models.modelNote"]), note: t("set.models.modelNote"), control: <ConnectionModelRow model={model} path={["default_connection"]} modelPath={["default_model"]} label={t("set.models.defaultConn")} /> }] : [fileFact("set.models.defaultConn", "default_connection"), fileFact("set.models.defaultModel", "default_model")]),
            effort,
            {
              ...fileFact("set.coreLanguage", "ui.language", "set.coreLanguageNote"),
              note: <>{t("set.coreLanguageNote")} <a class="nav-link" href={formatRoute({ view: "settings", section: "appearance" })}>{t("set.section.appearance")}</a></>,
            },
          ]} /></ConfigPanel></Section><SettingsLocations model={model}
            config={search("locations.config", "set.locationsConfig")} data={search("locations.data", "set.locationsData")} /></>;
      case "connections": {
        const title = t("set.section.connections");
        const share = search("connections.share", "share.title", ["share.intro"]);
        const add = search("connections.add", "setup.add", ["setup.intro"]);
        for (const setting of settings) search(setting.settingId, setting.label, setting.notes, setting.name);
        const detached = model.config.detachedConnectionReceipt();
        const retiredCurrent = model.config.currentConnectionNotice();
        const detailName = activeConnection;
        const detail = detailName ? <ConnectionDetail key={detailName} model={model} {...(activeConnection === detailName && facts ? { facts } : {})} name={detailName} settings={settings}
          toolbar={<Button variant="ghost" buttonRef={backToConnections} onClick={() => { model.pendingSettingFocus.value = undefined; selectConnection(undefined); }}><Icon role="panel.back" size="small" />{t("panel.backToTab", { tab: title })}</Button>}
          onConfirm={present} /> : null;
        return <>
          {!activeConnection && <PageHeader title={title} description={t("set.sub.connections")} actions={<>
              <Button variant="primary" buttonRef={addConnection} data-setting-id={add.settingId} onClick={() => { model.setup.beginAdd(); model.navigate({ view: "setup" }); }}>{t("setup.add")}</Button>
              <Button variant="ghost" buttonRef={shareConnection} data-setting-id={share.settingId} onClick={() => setShareOpen(true)}>{t("share.title")}</Button>
            </>} />}
          {detached && detached.intent !== confirmation?.intent && <Notice><strong>{detached.intent.name}</strong>: {receiptLabel(model, detached)}</Notice>}
          {retiredCurrent && retiredCurrent.intent !== confirmation?.intent && <Notice><strong>{retiredCurrent.intent.name}</strong>: {receiptLabel(model, retiredCurrent)}</Notice>}
          <div ref={connectionsHost}><ConfigPanel model={model}>{detail ? detail : connectionNames.length ? connectionNames.map(name => {
            const isDefault = name === config?.default_connection;
            const modelName = isDefault && typeof config?.default_model === "string" ? config.default_model : undefined;
            const source = facts?.loaded.credentialSource?.[name];
            const credential = source === "stored" || source === "env" || source === "none" ? source : "unknown";
            return <ListRow key={name} id={name} title={name} icon="connection.item" stacked navigation
              subtitle={<>{modelName ? <code>{modelName}</code> : t("config.noDefaultModel")}{isDefault ? ` / ${t("model.effort.default")}` : ""}{` / ${t(`config.connectionCredential.${credential}`)}`}</>}
              target={rowButton(button => {
                const pane = button.closest<HTMLElement>(".subview-main");
                origin.current = { name, scrollTop: pane ? settingsScroller(pane).scrollTop : 0 };
                model.pendingSettingFocus.value = undefined;
                selectConnection(name);
              }, undefined, button => { if (button) connectionRows.current.set(name, button); else connectionRows.current.delete(name); })} />;
          }) : facts && !model.config.read.value.error && canEdit ? <Notice>{t("config.noConnections")}</Notice> : null}</ConfigPanel></div>
          {shareOpen ? <WorkSheet open title={t("share.title")} close={{ label: t("common.close"), placement: "compact-footer" }} onClose={() => setShareOpen(false)} getReturnFocusTarget={() => shareConnection.current}><SettingsShare model={model} /></WorkSheet> : null}
          {confirmation ? <ConnectionActionSurface model={model} {...confirmation} getSurvivingFocusTarget={() => backToConnections.current ?? addConnection.current}
            onClose={() => setConfirmation(current => current === confirmation ? undefined : current)} /> : null}
        </>;
      }
      case "storage":
        return <Section title={t("set.store.file")} sub={t("set.store.see")} actions={<a class="nav-link" href={formatRoute({ view: "analytics", section: "storage" })}>{t("set.store.open")}</a>}><ConfigPanel model={model}><FactList missing={missing} unavailable={t("config.cardUnavailable")} facts={[
          fileFact("set.store.warnBytes", "limits.data_warning_bytes"),
          fileFact("set.store.maxBytes", "limits.data_max_bytes"),
          fileFact("set.store.freeBytes", "limits.disk_free_min_bytes"),
          fileFact("set.limit.attachment_file_bytes", "limits.attachment_file_bytes"),
          fileFact("set.limit.attachment_request_bytes", "limits.attachment_request_bytes"),
          fileFact("set.limit.shell_raw_bytes", "limits.shell_raw_bytes"),
          fileFact("set.limit.tool_excerpt_bytes", "limits.tool_excerpt_bytes"),
          fileFact("set.limit.shell_stdin_bytes", "limits.shell_stdin_bytes"),
          fileFact("set.limit.draft_bytes", "limits.draft_bytes"),
          fileFact("set.store.rawDays", "retention.tool_raw_days"),
          fileFact("set.store.rawBytes", "retention.tool_raw_bytes"),
          fileFact("set.store.clipDays", "retention.clipboard_days"),
          fileFact("set.store.clipBytes", "retention.clipboard_bytes"),
        ]} /></ConfigPanel></Section>;
      case "instructions":
        return <Instructions model={model} focus={model.route.value.instruction} />;
      case "docs":
        rows.set(section, guideSearchRows(context));
        return <GuideSourcesSettings context={context} />;
      case "appearance":
        rows.set(section, appearanceSearchRows(context));
        return <Section title={t("set.section.appearance")}><AppearanceChoices context={context} searchable /></Section>;
      case "studio": {
        const owner = model.data.owner.value;
        const info = owner.state === "connected" ? owner.info : undefined;
        const retained = search("studio.retained-budget", "studio.retainedBudget", ["studio.retainedHelp"]);
        search("studio.startup", "studio.startup.open", ["studio.startup.hint"]);
        return <>
          <LoginStartup t={t} />
          <StudioUpdates context={context} t={t} />
          <Section settingId={search("studio.pair", "pair.title", ["pair.help"]).settingId} title={t("pair.title")} sub={t("pair.help")}>
            {model.pairing.value.error ? <Notice tone="bad">{t("pair.error")}</Notice> : null}
            {!model.pairing.value.hosts.length ? <p>{t("pair.noHosts")}</p> : model.pairing.value.hosts.map(host => {
              const link = model.pairing.value.links[host];
              return <div key={host}><p><code>{host}</code></p>{link ? <><PairingQr value={link.url} label={t("pair.qr")} url={link.url} /><p>{t("pair.expires", { time: new Date(link.expires).toLocaleTimeString() })}</p><CopyButton text={link.url} label={t("pair.copy")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} /></> : null}<Button variant="ghost" onClick={() => void model.createPairing(host)}>{t(link ? "pair.reissue" : "pair.create")}</Button></div>;
            })}
          </Section>
          <Section settingId={search("studio.remote", "studio.remote", ["studio.remoteGuide"]).settingId} title={t("studio.remote")} sub={t("studio.remoteGuide")}><FactList missing={missing} unavailable={t("config.cardUnavailable")} facts={[{ ...search("studio.fact.listen", "studio.listen"), value: model.data.listen.value, mono: true }]} /><p><code>shellboy-studio guide user</code></p><p><code>shellboy-studio --allow-host HOSTNAME</code></p><p>{t("studio.hostGuide")}</p></Section>
          <Section settingId={search("studio.token", "studio.token", ["studio.tokenGuide"]).settingId} title={t("studio.token")}><p>{t("studio.tokenGuide")}</p></Section>
          <Section settingId={search("studio.info", "studio.info").settingId} title={t("studio.info")}><RetainedBudgetSetting context={context} settingId={retained.settingId} /><FactList missing={missing} unavailable={t("config.cardUnavailable")} facts={[{ ...search("studio.fact.version", "studio.version"), value: model.data.bridgeVersion.value, mono: true }, { ...search("studio.fact.ownerVersion", "studio.ownerVersion"), value: info?.owner_version, mono: true }, { ...search("studio.fact.coreProtocol", "studio.coreProtocol"), value: info?.protocol_version?.toString(), mono: true }, ...(model.data.desktop.value ? [{ ...search("studio.fact.servicesVersion", "studio.servicesVersion"), value: model.data.bundledServicesVersion.value, mono: true }] : []), {label:t("studio.ownerDataFolder"), value:model.data.dataDir.value, mono:true}]} /></Section>
        </>;
      }
      case "index":
        return <>
        <Notice tone="wait">{t("set.index.cost")}</Notice>
        <ConfigPanel model={model}>
        <Section title={t("set.embed.file")}><FactList missing={missing} unavailable={t("config.cardUnavailable")} facts={[
          ...(editable ? [{ ...search("embedding.model", "set.conn.model", ["set.embed.modelNote"]), note: t("set.embed.modelNote"), control: <ConnectionModelRow model={model} path={["embedding", "connection"]} modelPath={["embedding", "model"]} label={t("set.conn.model")} /> }] : [fileFact("set.models.defaultConn", "embedding.connection"), fileFact("set.conn.model", "embedding.model", "set.embed.modelNote")]),
        ]} /></Section>
        <Section title={t("set.section.index")}><FactList missing={missing} facts={[
          fileFact("set.embed.auto", "indexing.auto_history"),
          fileFact("set.index.kinds", "indexing.auto_kinds"),
        ]} /></Section>
        </ConfigPanel>
        </>;
    }
  };
  const bodies = new Map(SETTINGS_SECTIONS.map((key) => [key, body(key)]));
  const groupFor = (s: SettingsSection) => s === "general" || s === "connections" ? t("set.group.start") : s === "index" || s === "instructions" || s === "docs" ? t("set.group.agent") : s === "appearance" ? t("set.group.display") : s === "storage" ? t("set.group.data") : t("set.group.app");
  return <SubView view="settings" title={t("set.title")} groupedNav onSearchResult={id => {
    if (!settings.some(setting => setting.settingId === id) && id !== "connections.add" && id !== "connections.share") return false;
    model.navigateToSettingFocus({ view: "settings", section: "connections" }, id);
    return true;
  }} searchLabel={t("set.search")} items={SETTINGS_SECTIONS.map((s) => ({ key: s, href: formatRoute({ view: "settings", section: s }), role: ICONS[s], label: t(`set.section.${s}`), description: t(`set.sub.${s}`), searchTerms: (["en", "ja"] as const).flatMap((lang) => { const translate = translator(lang); return [translate(`set.section.${s}`), translate(`set.sub.${s}`)]; }), searchRows: rows.get(s), group: groupFor(s), current: s === section }))}>
    {section !== "core" && section !== "connections" && section !== "instructions" ? <PageHeader title={t(`set.section.${section}`)} description={t(`set.sub.${section}`)} /> : null}
    {bodies.get(section)}
  </SubView>;
}

function settingsScroller(pane: HTMLElement): HTMLElement {
  return getComputedStyle(pane).overflowY === "auto" ? pane : pane.closest<HTMLElement>(".subview") ?? pane;
}

function RetainedBudgetSetting({ context, settingId }: { context: DesignContext; settingId: string }) {
  const t = context.model.t.value;
  const budget = context.model.data.retainedBudget;
  const { used, pinned } = budget.usage.value;
  const bytes = context.prefs.value.retainedDataBudgetBytes ?? DEFAULT_RETAINED_BYTES;
  const shown = String(bytes / RETAINED_MIB);
  const [draft, setDraft] = useState<string>();
  const invalid = draft !== undefined && parseRetainedBudgetMiB(draft) === undefined;
  const label = t("studio.retainedBudget");
  const display = new Intl.NumberFormat(context.prefs.value.lang, { maximumFractionDigits: 2 });
  const mib = (value: number) => display.format(value / RETAINED_MIB);
  const commit = (value: string) => {
    const next = parseRetainedBudgetMiB(value);
    if (next === undefined) return;
    if (next !== bytes) context.setPrefs({ retainedDataBudgetBytes: next });
    setDraft(undefined);
  };
  return <>
    <SettingRow settingId={settingId} label={label} description={t("studio.retainedHelp")}
      feedback={invalid ? t("studio.retainedInvalid") : undefined}
      control={<Field ariaLabel={label} inputMode="numeric" value={draft ?? shown}
        onInput={event => setDraft(event.currentTarget.value)}
        onBlur={event => commit(event.currentTarget.value)}
        onKeyDown={event => { if (isImeKeydown(event)) return; if (event.key === "Enter") commit(event.currentTarget.value); if (event.key === "Escape") setDraft(undefined); }} />}
    />
    <FactList missing="" facts={[{ label: t("studio.retainedUsed"), value: `${mib(used)} / ${mib(bytes)} MiB` }, { label: t("studio.retainedPinned"), value: `${mib(pinned)} MiB` }]} />
  </>;
}
