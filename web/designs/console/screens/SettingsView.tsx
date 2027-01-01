import { ShortcutsSettings } from "./ShortcutsSettings";
import { HomeSettings } from "./HomeSelection";
import { Fragment } from "preact";
import { subviewScrollport } from '../system/owned-scrollport';
import { Instructions } from "./Instructions";
import { SettingsLocations } from "./SettingsLocations";
import { CoreSettings } from "./CoreSettings";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { GuideSourcesSettings, guideSearchRows } from "./GuideRegistration";
import { configSubjectState } from "../../../ui-core/src/config";
import { SUBJECT_READY, subjectState } from "../../../ui-core/src/accepted-page";
import { CAPABILITY_CONFIG, CONFIG_FIELDS, DEFAULT_RETAINED_BYTES, RETAINED_MIB, parseRetainedBudgetMiB, fieldOf, SETTING_WORDS, type ShownConfigKey, formatRoute, isHidden, settingsSection, settingText, SETTINGS_SECTIONS, valueAt, translator, type ConfigKey, type MessageKey, type DesignContext, type SettingsSection } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { hasKeyboardLayer, isLayerEscape } from "../system/components/OverlayHost";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Section as TypedSection } from "../system/section/Section";
import type { ListRowSpec, PropertyRowSpec, PropertyValue } from "../system/section/spec";
import { SubView } from "../system/components/SubView";
import { Icon, type IconRole } from "../system/components/Icon";
import { AppearanceChoices, appearanceSearchRows } from "./Appearance";
import { StudioUpdates } from "./StudioUpdates";
import { LoginStartup } from "./LoginStartup";
import { External } from "../system/components/External";
import { userGuide } from "../../../ui-core/src/guide-links";
import { WorkSheet } from "../system/components/WorkSheet";
import { SettingsShare } from "./SettingsShare";
import { admissionControl, connectionSettings, ConnectionDetail, ConnectionActionSurface, ConfigPanel, configTextEditor, draftConflictFeedback, settingFeedbackSpec, receiptLabel, settledReceipt, type ConnectionConfirmation } from "./SettingsConfig";

import { settingSearch, type SettingSearch } from "./setting-search";
import { bridgeOpen, ownerInfo, ownerLacks } from "../../../ui-core/src/owner-connection";

const ICONS: Record<SettingsSection, IconRole> = { home: "nav.home", general: "settings.general", connections: "settings.connections", appearance: "settings.appearance", storage: "settings.storage", index: "settings.index", instructions: "settings.agent", docs: "settings.agent", studio: "settings.studio", core: "settings.core", shortcuts: "settings.shortcuts" };

export function SettingsView({ context, sidebarAvailable }: { context: DesignContext; sidebarAvailable: boolean }) {
  return <SettingsScreen context={context} sidebarAvailable={sidebarAvailable} canEdit={context.model.data.capabilities.value.includes(CAPABILITY_CONFIG)} />;
}

export function SettingsScreen({ context, canEdit, sidebarAvailable }: { context: DesignContext; canEdit: boolean; sidebarAvailable: boolean }) {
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
      if (isLayerEscape(event) && !hasKeyboardLayer(document)) window.location.hash = returnToConversation.slice(1);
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
  // What this Studio is comes with its first message and stays; a card of another installation is not shown (Studio #761).
  const known = model.data.bridgeVersion.value !== undefined;
  const desktop = model.data.desktop.value, team = model.data.team.value;
  const phone = known && !desktop && !team;
  useEffect(() => { if (section === "studio" && phone) void model.loadPairingHosts(); }, [section, model, phone]);
  // What is shown is the last accepted snapshot, kept over a loss, a new instance and a refusal; whether anything may act on
  // it is the owner's write authority, never a reason to hide it (Studio issue 676).
  const facts = model.config.read.value.value;
  const editable = facts?.file.valid === true;
  const control = admissionControl(t, model.config.admission.value);
  const pendingSettingFocus = model.pendingSettingFocus.value;
  const fileConfig = facts?.file.values ?? facts?.loaded.values;
  const connectionNames = Object.keys(fileConfig?.connections ?? {});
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
    const scroller = subviewScrollport(pane);
    const changed = previous?.section !== section || previous.name !== activeConnection;
    if (activeConnection && changed) scroller?.setTop(0);
    if (targetSetting || actionTarget) {
      const name = targetSetting?.name;
      if (name !== activeConnection) { selectConnection(name); return; }
      const row = targetSetting && [...(connectionsHost.current?.querySelectorAll<HTMLElement>("[data-setting-id]") ?? [])]
        .find(element => element.dataset.settingId === targetSetting.settingId);
      const destination = actionTarget?.current ?? row;
      if (!destination) return;
      const disclosure = targetSetting?.field.placement === "advanced" && row?.closest("details");
      if (disclosure) disclosure.open = true;
      scroller?.reveal(destination);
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
    scroller?.setTop(target.scrollTop);
    const row = connectionRows.current.get(target.name) ?? addConnection.current;
    scroller?.reveal(row);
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
    const missing = t("common.notReadable");
    const config = model.config;
    const value = (path: readonly string[]): PropertyValue => {
      const raw = valueAt(facts?.file.values ?? facts?.loaded.values, path);
      return { kind: "scope", name: typeof raw === "string" ? raw : t(isHidden(raw) ? "config.hiddenValue" : facts ? "config.notSet" : "common.notReadable") };
    };
    const configRow = (key: string, label: MessageKey, path: readonly string[], note?: MessageKey): PropertyRowSpec => ({
      family: "property", id: key, ...search(key, label, note ? [note] : []), value: value(path),
      help: note ? { id: `${key}-help`, text: t(note) } : undefined,
    });
    const modelRows = (connectionKey: ShownConfigKey, modelKey: ShownConfigKey, chooserLabel: MessageKey, note: MessageKey): PropertyRowSpec[] => {
      const path = connectionKey.split("."), modelPath = modelKey.split(".");
      const row = configRow(modelKey, SETTING_WORDS[modelKey].label, modelPath, editable || path.length > 1 ? note : undefined);
      // Read only, the connection is shown on its own row; editable, it is chosen in the model's row (SETTING_WORDS).
      if (!editable) return [configRow(connectionKey, "set.models.defaultConn", path), row];
      const fileValues = () => config.read.value.value?.file.values;
      const text = (path: readonly string[]) => { const raw = valueAt(fileValues(), path); return typeof raw === "string" ? raw : ""; };
      return [{ ...row, editor: { kind: "config-model", chooserLabel: t(chooserLabel), browse: model.browseModels,
        control, readConnections: () => Object.keys(fileValues()?.connections ?? {}),
        readChoice: () => ({ connection: text(path), model: text(modelPath) }),
        change: next => void config.saveModelPair(path, modelPath, next.connection, next.model),
      }, feedback: settingFeedbackSpec({ model, paths: [path, modelPath] }) }];
    };
    const loadingConfig = canEdit && config.read.value.loading && !facts && !config.read.value.error;
    const configState = configSubjectState(config.read.value, canEdit);

    switch (section) {
      case "shortcuts": return <ShortcutsSettings model={model} sidebarAvailable={sidebarAvailable} />;
      case "home": return <HomeSettings model={model} />;
      case "core": return <CoreSettings model={model} />;
      case "general": {
        const defaultConnection = valueAt(facts?.file.values, ["default_connection"]);
        const effortPath = typeof defaultConnection === "string" ? ["connections", defaultConnection, "default_effort"] : undefined;
        const effortValue = effortPath && valueAt(facts?.file.values, effortPath);
        const effortRow = configRow("default-effort", "set.models.defaultEffort", effortPath ?? ["default_effort"], "set.models.effortNote");
        const rejection = config.fieldError.value;
        const effort: PropertyRowSpec = effortPath && editable ? { ...effortRow, editor: { kind: "config-effort",
          current: typeof effortValue === "string" ? effortValue : "", control,
          rejection: rejection?.field === fieldOf(effortPath) ? rejection : undefined,
          change: next => void config.saveField(effortPath, next, "text"),
        }, feedback: settingFeedbackSpec({ model, paths: [effortPath] }) } : effortRow;
        const languagePath = ["ui", "language"];
        const languageRow = configRow("ui.language", SETTING_WORDS["ui.language"].label, languagePath, "set.coreLanguageNote");
        const languageValue = valueAt(facts?.file.values, languagePath);
        const coreLanguage: PropertyRowSpec = { ...languageRow,
          help: { ...languageRow.help!, link: { href: formatRoute({ view: "settings", section: "appearance" }), label: t("set.section.appearance") } },
          editor: editable ? { kind: "config-choice", current: typeof languageValue === "string" ? languageValue : undefined,
            choices: ["en", "ja"], control,
            change: next => void config.saveField(languagePath, next, "choice"),
          } : undefined,
          feedback: editable ? settingFeedbackSpec({ model, paths: [languagePath] }) : undefined,
        };
        return <>
          {!loadingConfig && <ConfigPanel model={model}>{null}</ConfigPanel>}
          <TypedSection t={t} subject="settings-defaults" spec={{ title: t("set.models.defaults"), state: configState, retry: { run: () => config.retry() }, rows: [
            ...modelRows("default_connection", "default_model", "set.models.defaultConn", "set.models.modelNote"), effort, coreLanguage,
          ] }} />
          <SettingsLocations model={model} config={search("locations.config", "set.locationsConfig")} data={search("locations.data", "set.locationsData")} />
        </>;
      }
      case "connections": {
        const title = t("set.section.connections");
        const share = search("connections.share", "share.title", ["share.intro"]);
        const add = search("connections.add", "setup.add", ["setup.intro"]);
        for (const setting of settings) search(setting.settingId, setting.label, setting.notes, setting.name);
        const detached = settledReceipt(model, model.config.detachedConnectionReceipt());
        const retiredCurrent = settledReceipt(model, model.config.currentConnectionNotice());
        const detailName = activeConnection;
        const detail = detailName ? <ConnectionDetail key={detailName} model={model} {...(activeConnection === detailName && facts ? { facts } : {})} name={detailName} settings={settings}
          toolbar={<Button variant="ghost" buttonRef={backToConnections} onClick={() => { model.pendingSettingFocus.value = undefined; selectConnection(undefined); }}><Icon role="panel.back" size="small" />{t("panel.backToTab", { tab: title })}</Button>}
          onConfirm={present} /> : null;
        return <>
          {!activeConnection && <PageHeader title={title} description={t("set.sub.connections")} actions={<>
              <Button variant="primary" buttonRef={addConnection} {...control} data-setting-id={add.settingId} onClick={() => { model.setup.beginAdd(); model.navigate({ view: "setup" }); }}>{t("setup.add")}</Button>
              <Button variant="ghost" buttonRef={shareConnection} {...control} data-setting-id={share.settingId} onClick={() => setShareOpen(true)}>{t("share.title")}</Button>
            </>} />}
          {detached && detached.receipt.intent !== confirmation?.intent && <Notice><strong>{detached.receipt.intent.name}</strong>: {receiptLabel(model, detached)}</Notice>}
          {retiredCurrent && retiredCurrent.receipt.intent !== confirmation?.intent && <Notice><strong>{retiredCurrent.receipt.intent.name}</strong>: {receiptLabel(model, retiredCurrent)}</Notice>}
          <div ref={connectionsHost}><ConfigPanel model={model}>{detail ?? ((facts || !ownerLacks(model.data, CAPABILITY_CONFIG)) &&
            <TypedSection t={t} subject="settings-connections" spec={{ title, state: configSubjectState(config.read.value, canEdit, !connectionNames.length), retry: { run: () => config.retry() },
              rows: connectionNames.map((name): ListRowSpec => {
                const isDefault = name === fileConfig?.default_connection;
                const modelName = isDefault && typeof fileConfig?.default_model === "string" ? fileConfig.default_model : undefined;
                const source = facts?.loaded.credentialSource?.[name];
                const credential = source === "stored" || source === "env" || source === "none" ? source : "unknown";
                return { family: "list", id: name, title: name, mark: { kind: "icon", icon: "connection.item" },
                  line2: { left: { kind: "connection", model: modelName, default: isDefault, credential } },
                  target: { kind: "open", open: button => {
                    const pane = button.closest<HTMLElement>(".subview-main");
                    origin.current = { name, scrollTop: subviewScrollport(pane)?.top ?? 0 };
                    model.pendingSettingFocus.value = undefined;
                    selectConnection(name);
                  }, triggerRef: button => { if (button) connectionRows.current.set(name, button); else connectionRows.current.delete(name); } },
                };
              }),
            }} />)}</ConfigPanel></div>
          {shareOpen ? <WorkSheet t={t} open title={t("share.title")} close={{}} onClose={() => setShareOpen(false)} getReturnFocusTarget={() => shareConnection.current}><SettingsShare model={model} inSheet /></WorkSheet> : null}
          {confirmation ? <ConnectionActionSurface model={model} {...confirmation} getSurvivingFocusTarget={() => backToConnections.current ?? addConnection.current}
            onClose={() => setConfirmation(current => current === confirmation ? undefined : current)} /> : null}
        </>;
      }
      case "storage": {
        const config = model.config;
        const read = config.read.value;
        const storageRow = (key: ShownConfigKey & ConfigKey): PropertyRowSpec => {
          const path = key.split(".");
          const label = SETTING_WORDS[key].label;
          const actual = valueAt(facts?.file.values ?? facts?.loaded.values, path);
          const kind = CONFIG_FIELDS[key]!.kind;
          const text = settingText(actual, kind);
          return { family: "property", id: key, ...search(key, label),
            value: { kind: "scope", name: text || t(isHidden(actual) ? "config.hiddenValue" : facts && text === "" ? "config.notSet" : "common.notReadable") },
            editor: editable && text !== undefined ? configTextEditor(model, path, kind, text, enter => void config.commitDraft(path, enter)) : undefined,
            feedback: editable ? draftConflictFeedback(model, path) ?? settingFeedbackSpec({ model, paths: [path] }) : undefined,
          };
        };
        const loading = canEdit && read.loading && !facts && !read.error;
        return <>
          {!loading && <ConfigPanel model={model}>{null}</ConfigPanel>}
          <TypedSection t={t} language={model.lang.value} subject="settings-storage" spec={{ title: t("set.store.file"),
            state: configSubjectState(read, canEdit), retry: { run: () => config.retry() },
            headingAction: { kind: "action", label: t("set.store.open"), href: formatRoute({ view: "analytics", section: "storage" }) },
            rows: [
          storageRow("limits.data_warning_bytes"),
          storageRow("limits.data_max_bytes"),
          storageRow("limits.disk_free_min_bytes"),
          storageRow("limits.attachment_file_bytes"),
          storageRow("limits.attachment_request_bytes"),
          storageRow("limits.shell_raw_bytes"),
          storageRow("limits.tool_excerpt_bytes"),
          storageRow("limits.shell_stdin_bytes"),
          storageRow("limits.draft_bytes"),
          storageRow("retention.tool_raw_days"),
          storageRow("retention.tool_raw_bytes"),
          storageRow("retention.clipboard_days"),
          storageRow("retention.clipboard_bytes"),
            ],
          }} />
          <p class="muted caption">{t("set.store.see")}</p>
        </>;
      }
      case "instructions":
        return <Instructions model={model} focus={model.route.value.instruction} />;
      case "docs":
        rows.set(section, guideSearchRows(context));
        return <GuideSourcesSettings context={context} />;
      case "appearance":
        rows.set(section, appearanceSearchRows(context));
        return <AppearanceChoices context={context} searchable />;
      case "studio": {
        if (!known) return null;
        const info = ownerInfo(model.data);
        const retained = search("studio.retained-budget", "studio.retainedBudget", ["studio.retained.searchWords"]);
        const login = model.data.loginStartup.value;
        if (login) search("studio.startup", "studio.startup.open", ["studio.startup.searchWords"]);
        if (model.data.releaseNotice.value) search("studio.updates", "studio.updates.check", ["studio.updates.searchWords"]);
        const pairing = model.pairing.value;
        const infoRow = (key: string, label: MessageKey, value: PropertyValue | undefined): PropertyRowSpec => ({
          family: "property", id: key, ...search(key, label), value: value ?? { kind: "scope", name: missing },
        });
        const name = (value?: string | null): PropertyValue | undefined => value ? { kind: "scope", name: value } : undefined;
        const infoRows = [
          infoRow("studio.fact.version", "studio.version", name(model.data.bridgeVersion.value)),
          infoRow("studio.fact.ownerVersion", "studio.ownerVersion", name(info?.owner_version)),
          infoRow("studio.fact.coreProtocol", "studio.coreProtocol", info?.protocol_version !== undefined ? { kind: "exact", n: info.protocol_version } : undefined),
          ...(desktop ? [infoRow("studio.fact.servicesVersion", "studio.servicesVersion", name(model.data.bundledServicesVersion.value))] : []),
          { family: "property", id: "data", label: t("studio.ownerDataFolder"), value: model.data.dataDir.value ? { kind: "path", path: model.data.dataDir.value } : { kind: "scope", name: missing } } satisfies PropertyRowSpec,
        ];
        return <>
          {desktop && <LoginStartup t={t} login={login} linkOpen={bridgeOpen(model.data)} />}
          <StudioUpdates context={context} t={t} />
          {phone && pairing.error && pairing.hosts.length > 0 && <Notice tone="bad">{t("pair.error")}</Notice>}
          {!phone ? null : pairing.hosts.length ? pairing.hosts.map((host, index) => {
            const link = pairing.links[host];
            return <Fragment key={host}>
              <TypedSection t={t} subject={`studio-pairing:${host}`} spec={{ title: t("pair.title"), state: subjectState({ loaded: true, firstLoading: false, error: pairing.error, readiness: "ready" }),
                settingId: index === 0 ? search("studio.pair", "pair.title", ["pair.searchWords"]).settingId : undefined,
                headingAction: { kind: "action", label: t(link ? "pair.reissue" : "pair.create"), run: () => void model.createPairing(host) },
                rows: [{ family: "property", id: "host", label: host, value: link ? { kind: "expiry", ms: link.expires } : { kind: "text", text: "" },
                  editor: link ? { kind: "copy", label: t("pair.copy"), text: link.url } : undefined }],
              }} />
              {link && <TypedSection t={t} subject={`studio-pairing-qr:${host}`} spec={{ title: t("pair.qr"), state: SUBJECT_READY, view: { kind: "qr-code", url: link.url, label: t("pair.qr") } }} />}
            </Fragment>;
          }) : <TypedSection t={t} subject="studio-pairing" spec={{ title: t("pair.title"),
            settingId: search("studio.pair", "pair.title", ["pair.searchWords"]).settingId,
            state: subjectState({ loaded: false, firstLoading: !pairing.error && !!pairing.pending?.has(undefined), error: pairing.error, emptyAllowed: true, readiness: "ready" }), rows: [],
          }} />}
          {!team && <TypedSection t={t} subject="studio-remote" spec={{ title: t("studio.remote"),
            settingId: search("studio.remote", "studio.remote", ["studio.remote.searchWords"]).settingId,
            headingAction: { kind: "external", label: t("userGuide.section"), href: userGuide(model.lang.value, "otherDevice") },
            state: subjectState({ loaded: !!model.data.listen.value, firstLoading: false, error: model.data.listen.value ? undefined : "studio-not-listening", readiness: "ready" }),
            rows: [infoRow("studio.fact.listen", "studio.listen", model.data.listen.value ? { kind: "command", command: model.data.listen.value } : undefined)],
          }} />}
          <TypedSection t={t} language={model.lang.value} subject="studio-information" spec={{
            title: t("studio.info"), settingId: search("studio.info", "studio.info").settingId, state: SUBJECT_READY, rows: infoRows,
          }} />
          <RetainedBudgetSetting context={context} settingId={retained.settingId} />
        </>;
      }
      case "index": {
        const config = model.config;
        const indexValues = facts?.file.values ?? facts?.loaded.values;
        const automatic = valueAt(indexValues, ["indexing", "auto_history"]);
        const kinds = valueAt(indexValues, ["indexing", "auto_kinds"]);
        const selected = Array.isArray(kinds) ? kinds.filter((kind): kind is string => typeof kind === "string") : [];
        const indexRow = (key: "auto_history" | "auto_kinds"): PropertyRowSpec => {
          const path = ["indexing", key];
          const id = fieldOf(path);
          const labelKey = SETTING_WORDS[`indexing.${key}`].label;
          const value: PropertyValue = key === "auto_history" && typeof automatic === "boolean" ? { kind: "boolean", on: automatic }
            : key === "auto_kinds" && Array.isArray(kinds) ? { kind: "index-content", selected }
            : { kind: "scope", name: t(facts ? "config.notSet" : "common.notReadable") };
          return { family: "property", id, ...search(id, labelKey), value,
            editor: !editable ? undefined : key === "auto_history"
              ? { kind: "config-boolean", current: typeof automatic === "boolean" ? automatic : undefined, control,
                change: on => void config.saveField(path, String(on), "bool") }
              : { kind: "config-index-content", selected, control,
                change: next => void config.saveField(path, next.join(","), "kinds") },
            feedback: editable ? settingFeedbackSpec({ model, paths: [path] }) : undefined,
          };
        };
        const indexRows = [indexRow("auto_history"), indexRow("auto_kinds")];
        return <>
        <Notice tone="wait">{t("set.index.cost")}</Notice>
        <ConfigPanel model={model}>
        <TypedSection t={t} subject="settings-defaults" spec={{ title: t("set.embed.file"), state: configState, retry: { run: () => config.retry() },
          rows: modelRows("embedding.connection", "embedding.model", "set.conn.model", "set.embed.modelNote"),
        }} />
        <TypedSection t={t} subject="settings-index" spec={{ title: t("set.section.index"), state: SUBJECT_READY, rows: indexRows }} />
        </ConfigPanel>
        </>;
      }
    }
  };
  const bodies = new Map(SETTINGS_SECTIONS.map((key) => [key, body(key)]));
  const groupFor = (s: SettingsSection) => s === "general" || s === "connections" || s === "home" ? t("set.group.start") : s === "index" || s === "instructions" || s === "docs" ? t("set.group.agent") : s === "appearance" ? t("set.group.display") : s === "storage" ? t("set.group.data") : t("set.group.app");
  return <SubView view="settings" title={t("set.title")} groupedNav onSearchResult={id => {
    if (!settings.some(setting => setting.settingId === id) && id !== "connections.add" && id !== "connections.share") return false;
    model.navigateToSettingFocus({ view: "settings", section: "connections" }, id);
    return true;
  }} searchLabel={t("set.search")} items={SETTINGS_SECTIONS.filter(s => s !== "home" || model.homeSelection).map((s) => ({ key: s, href: formatRoute({ view: "settings", section: s }), role: ICONS[s], label: t(`set.section.${s}`), description: s === "home" ? undefined : t(`set.sub.${s}`), searchTerms: (["en", "ja"] as const).flatMap((lang) => { const translate = translator(lang); return s === "home" ? [translate("set.section.home")] : [translate(`set.section.${s}`), translate(`set.sub.${s}`)]; }), searchRows: rows.get(s), group: groupFor(s), current: s === section }))}>
    {section !== "core" && section !== "connections" && section !== "instructions" && section !== "shortcuts" ? <PageHeader title={t(`set.section.${section}`)} description={section === "home" ? undefined : t(`set.sub.${section}`)}
      actions={section === "studio" ? <External href={userGuide(model.lang.value)}>{t("userGuide.title")}</External> : undefined} /> : null}
    {bodies.get(section)}
  </SubView>;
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
  const commit = (value: string) => {
    const next = parseRetainedBudgetMiB(value);
    if (next === undefined) return;
    if (next !== bytes) context.updatePrefs(() => ({ retainedDataBudgetBytes: next }));
    setDraft(undefined);
  };
  return <TypedSection t={t} language={context.prefs.value.lang} subject="retained-budget" spec={{ title: label, state: SUBJECT_READY,
    headingAction: { kind: "external", label: t("userGuide.section"), href: userGuide(context.model.lang.value, "retainedData") }, rows: [
    { family: "property", id: "limit", label, settingId, value: { kind: "memory", bytes },
      feedback: invalid ? { kind: "error", message: t("studio.retainedInvalid") } : undefined,
      editor: { kind: "integer-entry", draft: draft ?? shown, input: setDraft, commit, discard: () => setDraft(undefined) }, },
    { family: "property", id: "used", label: t("studio.retainedUsed"), value: { kind: "bounded-bytes", used, limit: bytes } },
    { family: "property", id: "pinned", label: t("studio.retainedPinned"), value: { kind: "memory", bytes: pinned } },
  ] }} />;
}
