import { panelPageState, subjectState, sectionRetry } from "./panel-read";
import { countFact } from "../system/components/StableValue";
import type { ComponentProps } from "preact";
import { SchedulerContext } from "../system/scheduler-context";
import { Cancel, pageContinuationBlock, type ArtifactRevealError, type ArtifactSummary, type ArtifactRevealPlatform, type ArtifactContentTarget, type ArtifactFiles, type ArtifactVersion } from "../../../data/src";
import { formatRoute, type AppModel } from "../../../ui-core/src";
import { Notice } from "../system/components/Notice";
import { countFromCut, readFailed } from "../../../ui-core/src/accepted-page";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button } from "../system/components/Button";
import { ACTION_PENDING, blocked, ConnectionStatus, control, LOST_CONNECTION, running } from "../system/connection-status";
import { CopyButton } from "../system/components/CopyButton";
import { Section } from "../system/section/Section";
import type { ListRowSpec, PropertyRowSpec } from "../system/section/spec";
import { Icon } from "../system/components/Icon";
import { IconButton } from "../system/components/Button";
import type { IconRole } from "../system/components/Icon";

import { useSignal } from "@preact/signals";
import { artifactReadIn, selectedArtifactVersion, transitionArtifactRead, transitionArtifactVersion, type ArtifactRead, type ArtifactVersionState } from "./artifact-panel-state";

import { Markdown } from "../system/components/Message";
import { ImageViewerHost, ImageViewerOpener } from "../system/components/ImageViewer";
import { ownerScope, peekOwnerScope, type OwnerScope } from "../../../ui-core/src/owner-connection";

const media = (mime: string | null) => mime?.split(";", 1)[0]?.trim().toLowerCase();
function artifactIcon(mime: string | null): IconRole {
  const kind = media(mime);
  return kind?.startsWith("image/") ? "artifact.image" : kind?.startsWith("text/") ? "artifact.text"
    : kind === "application/pdf" ? "artifact.pdf" : "artifact.unknown";
}

export function useArtifactReveal(files: ArtifactFiles, active: boolean, owner: OwnerScope, readable: boolean) {
  const scope = useMemo(() => ({}), [files, active, owner, readable]);
  const [state, setState] = useState<ArtifactRead<ArtifactRevealPlatform | null>>();
  useEffect(() => {
    if (!active || !readable) return;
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

function useRevealAction(files: ArtifactFiles, owner: OwnerScope, target: ArtifactContentTarget | undefined, platform?: ArtifactRevealPlatform) {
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
  const action = <IconButton glyph="artifact.reveal" label={label} state={status === "busy_request" ? running(t("activity.actionPending")) : undefined} onClick={reveal} />;
  const feedback = <><span role="status" data-artifact-reveal-status="" class={status === "revealed" ? "artifact-reveal-message" : undefined}>{status === "revealed" ? t("artifact.reveal.revealed") : null}</span>
    {status && status !== "busy_request" && status !== "revealed" ? <span role="alert" class="artifact-reveal-message">{t(`artifact.reveal.${status}`)}</span> : null}</>;
  return { action, feedback };
}

type ArtifactPage = AppModel["artifacts"]["list"]["state"]["value"];
type ArtifactAttempt = { controller: AbortController; status: RevealStatus; clear?: () => void };

export function useArtifactListRows(model: AppModel | undefined, platform: ArtifactRevealPlatform | undefined, page: ArtifactPage | undefined,
  onSelect?: (id: string, opener: HTMLButtonElement) => void): ListRowSpec[] {
  const owner = model && ownerScope(model.data);
  const files = model?.data.artifactFiles;
  const scheduler = useContext(SchedulerContext);
  const attempts = useMemo(() => new Map<string, ArtifactAttempt>(), [owner, platform, files, scheduler]);
  const [, update] = useState(0);
  const notify = () => update(n => n + 1);
  const key = (row: ArtifactSummary) => JSON.stringify([row.thread_id, row.artifact_id, row.latest.version, row.latest.uri]);
  useLayoutEffect(() => () => {
    for (const request of attempts.values()) { request.controller.abort(); request.clear?.(); }
    attempts.clear();
  }, [attempts]);
  useLayoutEffect(() => {
    const selected = new Set(page?.items.map(key));
    for (const [id, request] of attempts) {
      if (selected.has(id)) continue;
      request.controller.abort(); request.clear?.(); attempts.delete(id);
    }
  }, [attempts, page?.items]);
  if (!model || !files) return [];
  const t = model.t.value;
  const selected = model.panelOpener.value.outputs;
  const reveal = async (row: ArtifactSummary) => {
    const id = key(row);
    const prior = attempts.get(id);
    if (prior?.status === "busy_request" || peekOwnerScope(model.data) !== owner) return;
    prior?.clear?.();
    const request: ArtifactAttempt = { controller: new AbortController(), status: "busy_request" };
    attempts.set(id, request); notify();
    let failure: ArtifactRevealError | undefined;
    try {
      failure = await files.revealArtifact({ thread: model.data.threadContext(row.thread_id), artifact_id: row.artifact_id, version: row.latest.version }, request.controller.signal);
    } catch { failure = "reveal_failed"; }
    if (request.controller.signal.aborted || attempts.get(id) !== request) return;
    request.status = failure ?? "revealed"; notify();
    if (!failure) request.clear = scheduler.timeout(() => {
      if (attempts.get(id) === request) { attempts.delete(id); notify(); }
    }, 1500);
  };
  return page?.items.map((row): ListRowSpec => {
    const local = platform && fileArtifact(row.latest.uri, platform) ? platform : undefined;
    const status = attempts.get(key(row))?.status;
    return { family: "list", id: row.artifact_id, title: row.latest.title, mark: { kind: "icon", icon: artifactIcon(row.latest.mime) },
      line2: { left: row.latest.version > 1 ? { kind: "revision", version: row.latest.version } : undefined, right: { kind: "compact-date", iso: row.updated_at } },
      selected: !!onSelect && selected?.kind === "artifact" && selected.id === row.artifact_id,
      control: local ? { kind: "icon", icon: "artifact.reveal", label: t(`artifact.reveal.${local}`), block: status === "busy_request" ? { kind: "running", words: t(ACTION_PENDING) } : undefined, run: () => void reveal(row) } : undefined,
      artifactReveal: local ? { status } : undefined,
      target: onSelect ? { kind: "open", open: opener => onSelect(row.artifact_id, opener) } : { kind: "none" },
    };
  }) ?? [];
}

export function artifactListSection({ view, onMore, onRetry, rows = [] }: {
  view: { t: AppModel["t"]["value"]; page?: ArtifactPage; disconnected: boolean; language?: string };
  onMore(): void; onRetry?(): void; rows?: readonly ListRowSpec[];
}): ComponentProps<typeof Section> {
  const { t, page, disconnected, language } = view;
  return { subject: "artifacts", t, language, spec: {
    title: t("artifact.band"), rows,
    count: countFact(countFromCut(page, page?.items.length ?? 0)),
    state: panelPageState(page, disconnected), retry: sectionRetry(onRetry, disconnected),
    more: page?.cursor !== undefined ? { hidden: "unknown", blocked: pageContinuationBlock(page), pending: page.loadingMore, open: onMore } : undefined,
  } } as const;
}

export function ArtifactListView(props: Parameters<typeof artifactListSection>[0]) {
  return <Section {...artifactListSection(props)} />;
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

/** Outputs image previews open the shared image viewer. */
function PreviewImage({ src, alt }: { src: string; alt: string }) {
  const viewer = useContext(ImageViewerHost);
  return viewer ? <ImageViewerOpener label={alt} fill onOpen={opener => viewer([{ src, alt }], 0, opener)}><img src={src} alt={alt} /></ImageViewerOpener>
    : <img src={src} alt={alt} />;
}

function PreviewView({ t, mime, title, content }: { t: AppModel["t"]["value"]; mime: string; title: string; content: PreviewContent | undefined }) {
  return <div class="artifact-preview" aria-label={t("artifact.preview")}>
    {content === undefined ? <p role="status">{t("artifact.loading")}</p> : content === "unavailable" ? <p role="status">{t("artifact.noPreview")}</p>
      : content.kind === "image" ? <PreviewImage src={content.value} alt={title} />
      : mime === "text/markdown" ? <Markdown text={content.value} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />
      : <pre>{content.value}</pre>}
  </div>;
}

type DetailIntent = { type: "select"; version: number | undefined } | { type: "more" | "open" | "reveal" | "retryHistory" };

export function ArtifactDetail({ model, platform }: { model: AppModel; platform: ArtifactRevealPlatform | undefined }) {
  const cut = model.artifacts.history.state.value;
  const row = cut.header;
  const [versionState, setVersionState] = useState<ArtifactVersionState>({});
  const { selection } = versionState;
  const thread = row?.thread_id;
  const artifact = row?.artifact_id;
  const owner = ownerScope(model.data);
  const versionScope = useMemo(() => ({}), [model, owner, thread, artifact, selection]);
  useEffect(() => {
    if (thread === undefined || artifact === undefined || selection === undefined) return;
    const cancel = new Cancel();
    const request = { scope: versionScope };
    setVersionState(state => transitionArtifactVersion(state, { type: "request", request }));
    void model.data.operations.artifactVersion(model.data.threadContext(thread), artifact, selection, { cancel }).then(out => {
      if (cancel.cancelled || peekOwnerScope(model.data) !== owner) return;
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
  const preview = usePreview(model.data.artifactFiles, contentScope, model.connection.value === "connected" ? target : undefined, mime);
  const [open, setOpen] = useState<ArtifactRead<boolean>>();
  const intent = (event: DetailIntent) => {
    switch (event.type) {
      case "select": setVersionState(state => transitionArtifactVersion(state, event)); return;
      case "retryHistory": void (cut.loaded ? model.artifacts.history.refreshPrefix() : model.artifacts.history.refresh()); return;
      case "more": void model.artifacts.history.more(); return;
      case "reveal": if (localPlatform) void reveal.reveal(); return;
      case "open": {
        if (!target || action?.kind !== "open" || model.connection.peek() !== "connected") return;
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
    revealStatus: reveal.status, preview, failed: result === "refused", openFailed: artifactReadIn(open, contentScope)?.result === false,
    disconnected: model.connection.value !== "connected" }} onIntent={intent} />;
}

export type ArtifactDetailViewState = {
  t: AppModel["t"]["value"]; lang: string; cut: AppModel["artifacts"]["history"]["state"]["value"];
  selection: number | undefined; version: ArtifactVersion | undefined; action: ReturnType<typeof artifactAction>;
  platform: ArtifactRevealPlatform | undefined; revealStatus: RevealStatus | undefined; preview: PreviewContent | undefined;
  failed: boolean; openFailed: boolean;
  /** Open is placed by the version and the desktop record; the lost connection only blocks it (Studio issue 603). */
  disconnected: boolean;
};

export function ArtifactDetailView({ view, onIntent }: { view: ArtifactDetailViewState; onIntent(event: DetailIntent): void }) {
  const { t, lang, cut, selection, version, action, platform, revealStatus, preview, failed, openFailed, disconnected } = view;
  const openControl = control(blocked(disconnected ? LOST_CONNECTION : undefined, t), useContext(ConnectionStatus));
  const row = cut.header;
  const artifact = row?.artifact_id;
  const { action: reveal, feedback } = artifactRevealView(t, platform, revealStatus, () => onIntent({ type: "reveal" }));
  const retry = { run: () => onIntent({ type: "retryHistory" }), busy: cut.loading || cut.refreshing, blockedBy: cut.transportReady === false ? "connection" as const : undefined };
  if (!row) return <Section t={t} language={lang} subject="artifact-history" spec={{ title: t("artifact.versions"),
    state: subjectState({ loaded: !!cut.loaded, firstLoading: cut.loading, error: cut.error, readiness: cut.transportReady === false ? "unavailable" : "ready" }),
    failureSubject: t("artifact.versions"), retry, rows: [] }} />;
  return <>
    <Section t={t} language={lang} subject="artifact-detail" spec={{ title: row.latest.title, state: "ready", rows: [
      { family: "property", id: "mime", label: "MIME", value: { kind: "scope", name: version?.mime ?? t("artifact.unknownMime") } },
      { family: "property", id: "created", label: t("artifact.created"), value: { kind: "time", iso: row.created_at } },
      { family: "property", id: "updated", label: t("artifact.updated"), value: { kind: "time", iso: row.updated_at } },
      ...(version ? [{ family: "property", id: "uri", label: "URI", value: { kind: "path", path: version.uri } } satisfies PropertyRowSpec] : []),
    ] }} />
    {selection !== undefined ? <Button variant="ghost" onClick={() => onIntent({ type: "select", version: undefined })}>{t("artifact.latest")}</Button> : null}
    {version ? <>
      <CopyButton text={version.uri} label={t("artifact.copyPath")} copiedLabel={t("code.copied")} failedLabel={t("guide.copyFailed")} />
      {platform ? <>{reveal}{feedback}</> : null}
      {action && (action.kind === "app" || action.kind === "page") && artifact && selection === undefined ? <a class="nav-link" href={formatRoute({ view: "apps", appName: artifact })}>{t(action.kind === "app" ? "artifact.openApp" : "artifact.openPage")}</a> : null}
      {action?.kind === "link" ? <a class="nav-link" href={action.href} target="_blank" rel="noopener noreferrer">{t("artifact.open")}</a> : null}
      {action?.kind === "preview" ? <PreviewView t={t} mime={action.mime} title={version.title} content={preview} /> : null}
      {action?.kind === "open" ? <Button variant="ghost" {...openControl} onClick={() => onIntent({ type: "open" })}>{t("artifact.open")}</Button> : null}
      {openFailed ? <Notice tone="bad">{t("artifact.openFailed")}</Notice> : null}
    </> : failed ? <Notice tone="bad">{t("artifact.failed")}</Notice> : <p role="status">{t("artifact.loading")}</p>}
    {(row.latest.version > 1 || readFailed(cut.error)) && <Section t={t} language={lang} subject="artifact-history" spec={{ title: t("artifact.versions"),
      failureSubject: t("artifact.versions"), retry, state: subjectState({ loaded: !!cut.loaded, firstLoading: false, error: cut.error, readiness: "ready" }),
      rows: cut.items.filter(item => item.version < row.latest.version).map((item): ListRowSpec => ({
        family: "list", id: `${row.artifact_id}:v${item.version}`, title: `v${item.version}`,
        mark: { kind: "icon", icon: "artifact.unknown" }, line2: { right: { kind: "time", iso: item.created_at } },
        selected: selection === item.version, target: { kind: "choose", choose: () => onIntent({ type: "select", version: item.version }) },
      })),
      more: cut.cursor === undefined ? undefined : { hidden: "unknown", pending: cut.loadingMore, blocked: cut.loadingMore ? "busy" : undefined, open: () => onIntent({ type: "more" }) },
    }} />}
  </>;
}
