import { SchedulerContext } from "../system/scheduler-context";
import type { ComponentChildren } from "preact";
import { SectionRow } from "../system/components/Section";
import { Cancel, type ArtifactRevealError, type ArtifactSummary, type ArtifactRevealPlatform, type ArtifactContentTarget, type ArtifactFiles, type ArtifactVersion } from "../../../data/src";
import { formatRoute, parseTime, type AppModel } from "../../../ui-core/src";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { Disclosure } from "../system/components/Disclosure";
import { Icon } from "../system/components/Icon";
import { KeyValue } from "../system/components/KeyValue";
import { PanelSection } from "./PanelSection";
import { ListRow } from "../system/components/ListRow";
import { IconButton } from "../system/components/Button";
import type { IconRole } from "../system/components/Icon";

import { useSignal } from "@preact/signals";
import { artifactReadIn, selectedArtifactVersion, transitionArtifactRead, transitionArtifactVersion, type ArtifactRead, type ArtifactVersionState } from "./artifact-panel-state";

import { Markdown } from "../system/components/Message";

const media = (mime: string | null) => mime?.split(";", 1)[0]?.trim().toLowerCase();
function artifactIcon(mime: string | null): IconRole {
  const kind = media(mime);
  return kind?.startsWith("image/") ? "artifact.image" : kind?.startsWith("text/") ? "artifact.text"
    : kind === "application/pdf" ? "artifact.pdf" : "artifact.unknown";
}

function time(iso: string, lang: string): string {
  const at = parseTime(iso);
  return at === undefined ? iso : new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(at);
}

export function useArtifactReveal(files: ArtifactFiles, active: boolean, owner: AppModel["data"]["owner"]["value"]) {
  const scope = useMemo(() => ({}), [files, active, owner]);
  const [state, setState] = useState<ArtifactRead<ArtifactRevealPlatform | null>>();
  useEffect(() => {
    if (!active || owner.state !== "connected") return;
    const abort = new AbortController();
    const request = { scope };
    setState(state => transitionArtifactRead(state, { type: "request", request }));
    void files.revealPlatform(abort.signal).then(platform => {
      if (!abort.signal.aborted) setState(state => transitionArtifactRead(state, { type: "result", request, value: platform ?? null }));
    }, () => {});
    return () => abort.abort();
  }, [scope]);
  return artifactReadIn(state, scope)?.result ?? undefined;
}

function fileArtifact(uri: string, platform: ArtifactRevealPlatform): boolean {
  if (platform === "explorer" ? /^[a-z]:[\\/]/i.test(uri) : uri.startsWith("/")) return true;
  try {
    const url = new URL(uri);
    return url.protocol === "file:" && !url.host && !url.search && !url.hash
      && (platform !== "explorer" || /^\/[a-z]:\//i.test(url.pathname));
  } catch { return false; }
}

type RevealStatus = ArtifactRevealError | "busy_request" | "revealed";

function useRevealAction(files: ArtifactFiles, owner: AppModel["data"]["owner"]["value"], target: ArtifactContentTarget | undefined, platform?: ArtifactRevealPlatform) {
  const scheduler = useContext(SchedulerContext);
  const scope = useMemo(() => ({}), [files, owner, target?.thread.owner, target?.thread.threadId, target?.artifact_id, target?.version, platform]);
  const read = useSignal<ArtifactRead<ArtifactRevealError | "revealed">>(undefined);
  const timer = useRef<() => void>();
  const abortRef = useRef<AbortController>();
  useLayoutEffect(() => () => {
    abortRef.current?.abort();
    timer.current?.();
  }, [scope]);
  const active = artifactReadIn(read.value, scope);
  const reveal = async () => {
    if (!target || !platform) return;
    const previous = artifactReadIn(read.peek(), scope);
    if (previous && previous.result === undefined) return;
    const request = { scope };
    const abort = new AbortController();
    abortRef.current = abort;
    timer.current?.();
    read.value = transitionArtifactRead(read.peek(), { type: "request", request });
    let error: ArtifactRevealError | undefined;
    try { error = await files.revealArtifact(target, abort.signal); }
    catch { error = "reveal_failed"; }
    if (abort.signal.aborted) return;
    read.value = transitionArtifactRead(read.peek(), { type: "result", request, value: error ?? "revealed" });
    if (!error) timer.current = scheduler.timeout(() => { read.value = transitionArtifactRead(read.peek(), { type: "clear", request }); }, 1500);
  };
  const status: RevealStatus | undefined = active && (active.result ?? "busy_request");
  return { status, reveal };
}

function artifactRevealView(t: AppModel["t"]["value"], platform: ArtifactRevealPlatform | undefined, status: RevealStatus | undefined, reveal: () => void) {
  if (!platform) return {};
  const label = t(`artifact.reveal.${platform}`);
  const action = <IconButton glyph="artifact.reveal" label={label} disabled={status === "busy_request"} disabledReason={t("activity.actionPending")} onClick={reveal} />;
  const feedback = <><span role="status" data-artifact-reveal-status="" class={status === "revealed" ? "artifact-reveal-message" : undefined}>{status === "revealed" ? t("artifact.reveal.revealed") : null}</span>
    {status && status !== "busy_request" && status !== "revealed" ? <span role="alert" class="artifact-reveal-message">{t(`artifact.reveal.${status}`)}</span> : null}</>;
  return { action, feedback };
}

type ArtifactListProps = { model: AppModel; observation?: AppModel["artifacts"]; page?: AppModel["artifacts"]["list"]["state"]["value"]; context?: import("../../../data/src").ThreadContext; platform: ArtifactRevealPlatform | undefined; onSelect?: (id: string, opener: HTMLButtonElement) => void };

function ArtifactRow({ model, platform, onSelect, row }: ArtifactListProps & { row: ArtifactSummary }) {
  const target = { thread: model.data.threadContext(row.thread_id), artifact_id: row.artifact_id, version: row.latest.version };
  const localPlatform = platform && fileArtifact(row.latest.uri, platform) ? platform : undefined;
  const { status, reveal } = useRevealAction(model.data.artifactFiles, model.data.owner.value, target, localPlatform);
  const opener = model.panelOpener.value.thread;
  return <ArtifactRowView view={{ row, platform: localPlatform, status, t: model.t.value, lang: model.lang.value,
    selected: !!onSelect && opener?.kind === "artifact" && opener.id === row.artifact_id }} onReveal={() => void reveal()}
    onSelect={onSelect ? opener => onSelect(row.artifact_id, opener) : undefined} />;
}

function ArtifactRowView({ view, onReveal, onSelect }: {
  view: { row: ArtifactSummary; platform: ArtifactRevealPlatform | undefined; status: RevealStatus | undefined;
    t: AppModel["t"]["value"]; lang: string; selected: boolean };
  onReveal(): void; onSelect?(opener: HTMLButtonElement): void;
}) {
  const { row, platform, status, t, lang, selected } = view;
  const { action, feedback } = artifactRevealView(t, platform, status, onReveal);
  return <ListRow card stacked id={row.artifact_id} title={row.latest.title} icon={artifactIcon(row.latest.mime)}
    subtitle={`${row.latest.version > 1 ? `v${row.latest.version} · ` : ""}${time(row.updated_at, lang)}`}
    selected={selected} afterActions={action} feedback={feedback} disabled={!onSelect} onSelect={opener => onSelect?.(opener)}><Icon role="artifact.detail" size="small" /></ListRow>;
}

export function ArtifactList(props: ArtifactListProps) {
  const { model } = props;
  const observation = props.observation ?? model.artifacts;
  const received = props.page ?? observation.list.state.value;
  const page = props.context && received.context && (props.context.owner !== received.context.owner || props.context.threadId !== received.context.threadId) ? { items: [], loading: true } : received;
  return <ArtifactListView view={{ t: model.t.value, page, disconnected: model.connection.value !== "connected" }}
    onMore={() => void observation.list.more()}>
    {page.items.map(row => <SectionRow key={row.artifact_id}><ArtifactRow {...props} row={row} /></SectionRow>)}
  </ArtifactListView>;
}

export function ArtifactListView({ view, onMore, children }: {
  view: { t: AppModel["t"]["value"]; page: AppModel["artifacts"]["list"]["state"]["value"]; disconnected: boolean };
  onMore(): void; children: ComponentChildren;
}) {
  const { t, page, disconnected } = view;
  return <PanelSection label={t("artifact.band")} count={page.loaded ? page.items.length : undefined}
    resource={{ value: page.loaded ? page.items : undefined, loading: page.loading, error: page.error }} disconnected={disconnected}
    partial={page.loaded && !page.complete} loadingLabel={t("artifact.loading")} unavailableLabel={t("artifact.failed")} refreshFailedLabel={t("activity.refreshFailed")} empty={{ role: "empty.panelArtifacts", title: t("artifact.empty") }}>
    {children}
    {page.loadingMore ? <p role="status">{t("artifact.loading")}</p> : null}
    {page.cursor !== undefined ? <Button variant="list-action" disabled={page.loadingMore} disabledReason={t("common.loadingRows")} onClick={onMore}>{t("panel.attachmentsMore")}</Button> : null}
  </PanelSection>;
}

export function artifactAction(version: ArtifactVersion, desktop: boolean) {
  // An app folder opens in the Apps frame whatever its MIME.
  if (/^shellboy-app:/i.test(version.uri)) return { kind: "app" } as const;
  const mime = media(version.mime);
  if (!mime) return;
  try {
    const url = new URL(version.uri);
    if (url.protocol === "https:" || url.protocol === "http:") return { kind: "link", href: url.href } as const;
  } catch { /* Plain absolute paths are not URLs. */ }
  const local = /^(?:file:|\/|[a-z]:[\\/])/i.test(version.uri);
  if (!local) return;
  if (mime.startsWith("image/") || mime.startsWith("text/") && mime !== "text/html") return { kind: "preview", mime } as const;
  // One HTML file is shown as a static page in the same frame.
  if (mime === "text/html") return { kind: "page" } as const;
  if (desktop && mime === "application/pdf") return { kind: "open" } as const;
}

type PreviewContent = { kind: "image" | "text"; value: string } | "unavailable";

async function readPreview(files: ArtifactFiles, target: ArtifactContentTarget, mime: string, signal: AbortSignal): Promise<PreviewContent> {
  const response = await files.artifactContent(target, "preview", signal);
  if (response.status !== 200) return "unavailable";
  if (!mime.startsWith("image/")) return { kind: "text", value: await response.text() };
  const bytes = await response.blob();
  if (signal.aborted) return "unavailable";
  const value = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(bytes.slice(0, bytes.size, mime));
  });
  return { kind: "image", value };
}

function usePreview(files: ArtifactFiles, scope: object, target: ArtifactContentTarget | undefined, mime: string | undefined) {
  const state = useSignal<ArtifactRead<PreviewContent>>(undefined);
  useLayoutEffect(() => {
    if (!target || !mime) return;
    const abort = new AbortController();
    const request = { scope };
    state.value = transitionArtifactRead(state.peek(), { type: "request", request });
    const publish = (value: PreviewContent) => {
      state.value = transitionArtifactRead(state.peek(), { type: "result", request, value });
    };
    void readPreview(files, target, mime, abort.signal).then(publish, () => publish("unavailable"));
    return () => {
      state.value = transitionArtifactRead(state.peek(), { type: "clear", request });
      abort.abort();
    };
  }, [scope]);
  return artifactReadIn(state.value, scope)?.result;
}

function PreviewView({ t, mime, title, content }: { t: AppModel["t"]["value"]; mime: string; title: string; content: PreviewContent | undefined }) {
  return <div class="artifact-preview" aria-label={t("artifact.preview")}>
    {content === undefined ? <p role="status">{t("artifact.loading")}</p> : content === "unavailable" ? <p role="status">{t("artifact.noPreview")}</p>
      : content.kind === "image" ? <img src={content.value} alt={title} />
      : mime === "text/markdown" ? <Markdown text={content.value} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />
      : <pre>{content.value}</pre>}
  </div>;
}

type DetailIntent = { type: "select"; version: number | undefined } | { type: "more" | "open" | "reveal" };

export function ArtifactDetail({ model, platform }: { model: AppModel; platform: ArtifactRevealPlatform | undefined }) {
  const cut = model.artifacts.history.state.value;
  const row = cut.header;
  const [versionState, setVersionState] = useState<ArtifactVersionState>({});
  const { selection } = versionState;
  const thread = row?.thread_id;
  const artifact = row?.artifact_id;
  const owner = model.data.owner.value;
  const versionScope = useMemo(() => ({}), [model, owner, thread, artifact, selection]);
  useEffect(() => {
    if (thread === undefined || artifact === undefined || selection === undefined) return;
    const cancel = new Cancel();
    const request = { scope: versionScope };
    setVersionState(state => transitionArtifactVersion(state, { type: "request", request }));
    void model.data.operations.artifactVersion(model.data.threadContext(thread), artifact, selection, { cancel }).then(out => {
      if (cancel.cancelled || model.data.owner.peek() !== owner) return;
      setVersionState(state => transitionArtifactVersion(state, { type: "result", request, value: out.ok ? out.value : "refused" }));
    });
    return () => cancel.cancel();
  }, [versionScope]);
  const result = artifactReadIn(versionState.read, versionScope)?.result;
  const version = selectedArtifactVersion(versionState, versionScope, row);
  const action = version ? artifactAction(version, model.data.desktop.value) : undefined;
  const target = thread && artifact && version ? { thread: model.data.threadContext(thread), artifact_id: artifact, version: version.version } : undefined;
  const localPlatform = version && platform && fileArtifact(version.uri, platform) ? platform : undefined;
  const reveal = useRevealAction(model.data.artifactFiles, owner, target, localPlatform);
  const mime = action?.kind === "preview" ? action.mime : undefined;
  const contentScope = useMemo(() => ({}), [model, owner, thread, artifact, version?.version, action?.kind, mime]);
  const preview = usePreview(model.data.artifactFiles, contentScope, owner.state === "connected" ? target : undefined, mime);
  const [open, setOpen] = useState<ArtifactRead<boolean>>();
  const intent = (event: DetailIntent) => {
    switch (event.type) {
      case "select": setVersionState(state => transitionArtifactVersion(state, event)); return;
      case "more": void model.artifacts.history.more(); return;
      case "reveal": if (localPlatform) void reveal.reveal(); return;
      case "open": {
        if (!target || action?.kind !== "open") return;
        const request = { scope: contentScope };
        setOpen(state => transitionArtifactRead(state, { type: "request", request }));
        const publish = (value: boolean) => {
          setOpen(state => transitionArtifactRead(state, { type: "result", request, value }));
        };
        void model.data.artifactFiles.artifactContent(target, "open").then(res => publish(res.status === 200), () => publish(false));
      }
    }
  };
  return <ArtifactDetailView view={{ t: model.t.value, lang: model.lang.value, cut, selection, version, action, platform: localPlatform,
    revealStatus: reveal.status, preview, failed: result === "refused", openFailed: artifactReadIn(open, contentScope)?.result === false }} onIntent={intent} />;
}

export type ArtifactDetailViewState = {
  t: AppModel["t"]["value"]; lang: string; cut: AppModel["artifacts"]["history"]["state"]["value"];
  selection: number | undefined; version: ArtifactVersion | undefined; action: ReturnType<typeof artifactAction>;
  platform: ArtifactRevealPlatform | undefined; revealStatus: RevealStatus | undefined; preview: PreviewContent | undefined;
  failed: boolean; openFailed: boolean;
};

export function ArtifactDetailView({ view, onIntent }: { view: ArtifactDetailViewState; onIntent(event: DetailIntent): void }) {
  const { t, lang, cut, selection, version, action, platform, revealStatus, preview, failed, openFailed } = view;
  const row = cut.header;
  const artifact = row?.artifact_id;
  const { action: reveal, feedback } = artifactRevealView(t, platform, revealStatus, () => onIntent({ type: "reveal" }));
  if (!row) return <p role={cut.error ? "alert" : "status"}>{t(cut.error ? "artifact.failed" : "artifact.loading")}</p>;
  return <>
    <h3 class="artifact-detail-title">{row.latest.title}</h3>
    <KeyValue rows={[
      { key: "MIME", value: version?.mime ?? t("artifact.unknownMime") },
      { key: t("artifact.created"), value: time(row.created_at, lang) },
      { key: t("artifact.updated"), value: time(row.updated_at, lang) },
    ]} />
    {selection !== undefined ? <Button variant="ghost" onClick={() => onIntent({ type: "select", version: undefined })}>{t("artifact.latest")}</Button> : null}
    {version ? <>
      <KeyValue rows={[{ key: `v${version.version} · URI`, value: <bdi class="mono artifact-uri">{version.uri}</bdi> }]} />
      <CopyButton text={version.uri} label={t("artifact.copyPath")} copiedLabel={t("code.copied")} failedLabel={t("guide.copyFailed")} />
      {platform ? <>{reveal}{feedback}</> : null}
      {action && (action.kind === "app" || action.kind === "page") && artifact && selection === undefined ? <a class="nav-link" href={formatRoute({ view: "apps", appName: artifact })}>{t(action.kind === "app" ? "artifact.openApp" : "artifact.openPage")}</a> : null}
      {action?.kind === "link" ? <a class="nav-link" href={action.href} target="_blank" rel="noopener noreferrer">{t("artifact.open")}</a> : null}
      {action?.kind === "preview" ? <PreviewView t={t} mime={action.mime} title={version.title} content={preview} /> : null}
      {action?.kind === "open" ? <Button variant="ghost" onClick={() => onIntent({ type: "open" })}>{t("artifact.open")}</Button> : null}
      {openFailed ? <p role="alert">{t("artifact.openFailed")}</p> : null}
    </> : <p role={failed ? "alert" : "status"}>{t(failed ? "artifact.failed" : "artifact.loading")}</p>}
    {row.latest.version > 1 ? <Disclosure>
      <summary>{t("artifact.versions")} ({row.latest.version - 1})</summary>
      {cut.items.filter(item => item.version < row.latest.version).map(item => <ListRow key={item.version} id={`${row.artifact_id}:v${item.version}`}
        title={`v${item.version}`} subtitle={time(item.created_at, lang)} selected={selection === item.version}
        onSelect={() => onIntent({ type: "select", version: item.version })} />)}
      {cut.error ? <p role="alert">{t("artifact.failed")}</p> : null}
      {cut.cursor !== undefined ? <Button variant="list-action" disabled={cut.loadingMore} disabledReason={t("common.loadingRows")} onClick={() => onIntent({ type: "more" })}>{t("panel.attachmentsMore")}</Button> : null}
    </Disclosure> : null}
  </>;
}
