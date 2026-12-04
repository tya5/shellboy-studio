import { useEffect, useRef, useState } from "preact/hooks";
import type { GuideSource } from "../../../data/src";
import { errorMessage } from "../../../ui-core/src/model";
import { CorePathPicker, pathPickerOwner } from "./CorePathPicker";
import { Field } from "../system/components/Field";
import { WorkSheet } from "../system/components/WorkSheet";
import { settingSearch } from "./setting-search";
import type { DesignContext } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { GuideCopy } from "../system/components/GuideCopy";
import { Notice } from "../system/components/Notice";
import { Section } from "../system/components/Section";
import { FactList } from "../system/components/FactList";
import { SettingRow } from "../system/components/SettingRow";

export function guideSearchRows(context: DesignContext) {
  const t = context.model.t.value;
  return [
    ...(context.model.guidePreference.value ? [settingSearch(t, "guide.registration", "guide.registration", ["guide.enable", "guide.disable"])] : []),
    ...(configuredInstructions(context).length ? [settingSearch(t, "guide.configured", "guide.configured", ["guide.configuredSource", "guide.configuredRemove"])] : []),
    settingSearch(t, "guide.sources", "guide.sources", ["guide.addSource", "guide.removeSource"]),
    settingSearch(t, "guide.manual", "guide.title", ["guide.note"]),
  ];
}

function configuredInstructions(context: DesignContext): string[] {
  const { value, error } = context.model.config.read.value;
  const paths = !error && value?.file.valid ? value.file.values?.extra_instructions : undefined;
  return Array.isArray(paths) ? paths.filter((path): path is string => typeof path === "string") : [];
}

function AttachedServeLine({ context, instance }: { context: DesignContext; instance: string }) {
  const { model, readGuideServeLine } = context;
  const [line, setLine] = useState<string>();
  useEffect(() => {
    if (!instance || !readGuideServeLine) return;
    const request = new AbortController();
    void readGuideServeLine(request.signal).then(value => {
      if (!request.signal.aborted && value?.instance === instance) setLine(value.line);
    }).catch(() => { /* The optional copy line is unavailable. */ });
    return () => request.abort();
  }, [instance, readGuideServeLine]);
  if (!line) return null;
  const t = model.t.value;
  return <GuideCopy title={t("guide.serveTitle")} line={line} note={t("guide.serveNote")} copy={t("guide.serveCopy")} copied={t("code.copied")} failed={t("guide.copyFailed")} />;
}

export function GuideRegistrationView({ context, collapsed = false }: { context: DesignContext; collapsed?: boolean }) {
  const { model, setGuideEnabled } = context;
  const t = model.t.value;
  const preference = model.guidePreference.value;
  const paths = collapsed ? [] : configuredInstructions(context);
  const owner = model.data.owner.value;
  const launcher = model.data.launcher.value;
  const instance = model.data.connection.value === "open" && owner.state === "connected" ? owner.info.instance_id : undefined;
  return <>
    {preference && !collapsed ? <Section settingId="guide.registration" title={t("guide.registration")}>
      <Button variant="ghost" aria-pressed={preference.enabled} disabled={preference.busy || !setGuideEnabled} disabledReason={t(preference.busy ? "guide.saving" : "guide.unavailable")} onClick={() => setGuideEnabled?.(!preference.enabled)}>{t(preference.enabled ? "guide.disable" : "guide.enable")}</Button>
      <p class="muted caption">{t("guide.restart")}</p>
      {preference.error ? <Notice tone="bad">{preference.error}</Notice> : null}
    </Section> : null}
    {paths.length ? <Section settingId="guide.configured" title={t("guide.configured")} sub={t("guide.configuredSource")}>
      <ul class="steps-list">{paths.map((path, index) => <li key={index}><code style={{ overflowWrap: "anywhere" }}>{path}</code></li>)}</ul>
      <p class="muted caption">{t("guide.configuredRemove")}</p>
    </Section> : null}
    {!collapsed && <Sources context={context} />}
    <div data-setting-id="guide.manual"><GuideCopy collapsed={collapsed} title={t("guide.title")} line={t("guide.line")} note={t("guide.note")} copy={t("code.copy")} copied={t("code.copied")} failed={t("guide.copyFailed")} /></div>
    {!collapsed && !context.teamSession?.confirmed && instance ? <AttachedServeLine key={`${instance}/${launcher?.phase}/${launcher?.instance_id}`} context={context} instance={instance} /> : null}
  </>;
}

function Sources({ context }: { context: DesignContext }) {
  const { model } = context;
  const t = model.t.value;
  const instance = model.guideSources.owner();
  const { rows, acceptedHint, error: readError } = model.guideSources.value;
  if (!instance) return null;
  return <SourceEditor key={instance} context={context} instance={instance} rows={rows} acceptedHint={acceptedHint} readError={readError && errorMessage(readError)} />;
}

function SourceEditor({ context, instance, rows, acceptedHint, readError }: { context: DesignContext; instance: string; rows?: readonly GuideSource[]; acceptedHint?: number; readError?: string }) {
  const { model } = context;
  const t = model.t.value;
  const [editor, setEditor] = useState<{ kind: "add" } | { kind: "remove"; source: GuideSource }>();
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [path, setPath] = useState("");
  const [browse, showBrowse] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirmed, setConfirmed] = useState<{ path: string; afterHint: number }>();
  const [superseded, setSuperseded] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState<string>();
  const add = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const browseButton = useRef<HTMLButtonElement>(null);
  const browseOwner = pathPickerOwner(model);
  function updatePath(value: string) {
    setPath(value);
    if (!nameEdited) setName(value.trim().split(/[/\\]/).filter(Boolean).at(-1) ?? "");
  }
  function close() {
    if (locked.current && !confirmed) return;
    locked.current = false; setPending(false);
    setEditor(undefined); showBrowse(false); setError(undefined); setConfirmed(undefined);
  }
  useEffect(() => {
    if (!editor || !pending || !confirmed || !rows || acceptedHint === undefined || acceptedHint <= confirmed.afterHint) return;
    // A config hint invalidates the whole registry, not a particular operation or row.
    // Only the receipt confirms the write; the accepted cut says what is visible now.
    if (editor.kind === "add") setSuperseded(!rows.some(row => row.name === name.trim() && row.path === confirmed.path && !row.readOnly));
    locked.current = false;
    close();
  }, [editor, pending, confirmed, rows, acceptedHint]);
  async function save() {
    if (!editor || locked.current || model.guideSources.owner() !== instance) return;
    locked.current = true;
    setPending(true); setError(undefined); setSuperseded(false);
    let afterHint = model.guideSources.hintAtDispatch();
    const dispatch = { selectedInstance: instance, canSend: () => model.guideSources.owner() === instance,
      onSent() { afterHint = model.guideSources.hintAtDispatch(); } };
    const result = editor.kind === "add" ? await model.ops.addGuideSource(name.trim(), path, dispatch)
      : await model.ops.removeGuideSource(editor.source, dispatch);
    if (model.guideSources.owner() !== instance || !locked.current) return;
    if (!result.ok || result.value.written !== true) {
      locked.current = false;
      setPending(false);
      if (!result.ok) setError(errorMessage(result.error));
      else if (editor.kind === "remove") setError(t("guide.sourceChanged"));
      else close(); // A no-op add has no owner change hint.
      return;
    }
    const source = result.value.source as { path?: unknown } | undefined;
    if (typeof source?.path === "string") setConfirmed({ path: source.path, afterHint });
    else {
      locked.current = false;
      setPending(false);
      setError(t("guide.sourceReceiptUnknown"));
    }
  }
  return <Section settingId="guide.sources" title={t("guide.sources")} source={t("guide.registryOwner")} actions={<Button buttonRef={add} disabled={!rows} onClick={() => {
    opener.current = add.current; setName(""); setNameEdited(false); setPath(""); setEditor({ kind: "add" });
  }}>{t("guide.addSource")}</Button>}>
    {superseded && <Notice tone="advisory">{t("guide.sourceNotInList")}</Notice>}
    {readError && <Notice tone="bad">{readError}</Notice>}
    {!rows && !readError && <p role="status" class="muted caption">{t("common.loadingRows")}</p>}
    {rows?.map(source => <SettingRow key={source.name} label={source.name} read={<>
      <code>{source.path}</code>
      {source.readOnly && <div class="muted caption">{t("guide.configOwned")}</div>}
    </>} control={source.readOnly ? null : <Button variant="ghost" onClick={event => {
      opener.current = event.currentTarget; setEditor({ kind: "remove", source });
    }}>{t("guide.removeSource")}</Button>} />)}
    {rows?.length === 0 && <p class="muted caption">{t("guide.noSources")}</p>}
    {editor && <WorkSheet open title={t(editor.kind === "add" ? "guide.addSource" : "guide.removeSource")}
      close={{ placement: "footer", label: t("threadSettings.cancel") }} onClose={close} role={editor.kind === "remove" ? "alertdialog" : "dialog"} dismissOnOutside={!pending}
      getReturnFocusTarget={() => opener.current?.isConnected ? opener.current : add.current} committedReturn
      footerActions={<Button variant={editor.kind === "remove" ? "stop-confirm" : "primary"}
        disabled={pending || editor.kind === "add" && (!name.trim() || !path.trim())} onClick={() => void save()}>{t(editor.kind === "add" ? "threadSettings.save" : "guide.removeSource")}</Button>}>
      {editor.kind === "add" ? <>
        <Field label={t("guide.sourcePath")} value={path} disabled={pending} onInput={event => updatePath(event.currentTarget.value)} />
        {browseOwner ? <Button variant="ghost" buttonRef={browseButton} disabled={pending} onClick={() => showBrowse(true)}>{t("picker.browse")}</Button>
          : <p class="muted caption">{t("guide.manualPath")}</p>}
        <Field label={t("guide.sourceName")} value={name} disabled={pending} onInput={event => { setNameEdited(true); setName(event.currentTarget.value); }} />
      </> : <FactList missing={t("config.cardUnavailable")} facts={[{ label: editor.source.name, value: editor.source.path, mono: true }]} />}
      {error && <Notice tone="bad">{error}</Notice>}
    </WorkSheet>}
    {browse && <CorePathPicker model={model} kind="folder" initial={path} returnFocus={() => browseButton.current} onClose={() => showBrowse(false)} onChoose={updatePath} />}
  </Section>;
}
