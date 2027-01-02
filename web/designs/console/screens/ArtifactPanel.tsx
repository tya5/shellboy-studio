import { panelPageState, subjectState, sectionRetry } from "./panel-read";
import { countFact } from "../system/components/StableValue";
import type { ComponentChildren, ComponentProps } from "preact";
import { Cancel, pageContinuationBlock, shownFileUrl, type ArtifactContentTarget, type ArtifactFiles, type ArtifactSummary, type ArtifactVersion } from "../../../data/src";
import { formatRoute, type AppModel } from "../../../ui-core/src";
import { Notice } from "../system/components/Notice";
import { countFromCut, readFailed } from "../../../ui-core/src/accepted-page";
import { useContext, useEffect, useLayoutEffect, useState } from "preact/hooks";
import { blocked, LOST_CONNECTION } from "../system/connection-status";
import { Section } from "../system/section/Section";
import type { ListRowSpec, PropertyRowSpec } from "../system/section/spec";
import { mediaByType } from "../system/components/MediaFrame";
import type { NativeImage } from "../system/components/RetainedImage";
import { FileFrame, type FrameFile } from "./FileFrame";
import { fileBlock, fileRefusal, noFiles, saveFile, useFileAttempts, type FileAttempts } from "./file-actions";

import { useSignal } from "@preact/signals";
import { artifactPage, artifactReadIn, selectedArtifactVersion, shownArtifactVersion, transitionArtifactRead, transitionArtifactVersion, type ArtifactRead, type ArtifactVersionEvent, type ArtifactVersionState } from "./artifact-panel-state";

import { Markdown } from "../system/components/Message";
import { ImageViewerHost, ImageViewerOpener } from "../system/components/ImageViewer";
import { ownerScope, peekOwnerScope, scopeInfo } from "../../../ui-core/src/owner-connection";

const media = (mime: string | null) => mime?.split(";", 1)[0]?.trim().toLowerCase();

/** A file on the Core's own disk, which the bridge reads; anything else has its own way to open. */
function localFile(uri: string): boolean {
  if (/^(?:\/|[a-z]:[\\/])/i.test(uri)) return true;
  try {
    const url = new URL(uri);
    return url.protocol === "file:" && !url.host && !url.search && !url.hash;
  } catch { return false; }
}

function fileName(uri: string): string {
  const last = uri.split(/[\\/]/).filter(Boolean).at(-1) ?? uri;
  if (!/^file:/i.test(uri)) return last;
  try { return decodeURIComponent(last); } catch { return last; }
}

/** One version's file: where the bridge serves it, and how this computer shows it in its folder. */
function versionFile(model: AppModel, thread: string, artifact: string, version: number): Pick<FrameFile, "url" | "reveal"> & { address: () => FrameFile["url"] } {
  const selected = scopeInfo(ownerScope(model.data));
  const at = (info: typeof selected, connected: boolean) =>
    connected && info?.instance_id && info.instance_id === selected?.instance_id && info.operation_epoch
      ? shownFileUrl("artifact-file", info.instance_id, info.operation_epoch, thread, artifact, String(version)) : undefined;
  const target = { thread: model.data.threadContext(thread), artifact_id: artifact, version };
  return {
    url: at(selected, model.connection.value === "connected"),
    address: () => at(scopeInfo(peekOwnerScope(model.data)), model.connection.peek() === "connected"),
    reveal: async signal => {
      return fileRefusal(await model.data.artifactFiles.revealArtifact(target, signal).catch(() => "reveal_failed" as const));
    },
  };
}

type ArtifactPage = AppModel["artifacts"]["list"]["state"]["value"];

export function useArtifactListRows(model: AppModel | undefined, page: ArtifactPage | undefined,
  onSelect?: (id: string, opener: HTMLButtonElement) => void): ListRowSpec[] {
  const owner = model && ownerScope(model.data);
  const attempts = useFileAttempts(owner);
  const key = (row: ArtifactSummary) => JSON.stringify([row.thread_id, row.artifact_id, row.latest.version, row.latest.uri]);
  useLayoutEffect(() => {
    const listed = new Set(page?.items.map(key));
    attempts.forget(id => listed.has(id));
  }, [page?.items]);
  if (!model) return [];
  const t = model.t.value;
  const selected = model.panelOpener.value.outputs;
  const platform = model.data.revealPlatform.value;
  const readable = model.data.pathBrowse.value === "available";
  return page?.items.map((row): ListRowSpec => {
    const { latest } = row, id = key(row);
    const file = readable && localFile(latest.uri) ? versionFile(model, row.thread_id, row.artifact_id, latest.version) : undefined;
    const said = attempts.said(id);
    // The row's one control: the folder on this computer, the file itself on any other.
    const act = (run: () => void) => ({ kind: "icon", block: fileBlock(model, said.running), run } as const);
    return { family: "list", id: row.artifact_id, title: latest.title, mark: { kind: "icon", icon: mediaByType(latest.mime).icon },
      line2: { left: latest.version > 1 ? { kind: "revision", version: latest.version } : undefined, right: { kind: "compact-date", iso: row.updated_at } },
      selected: !!onSelect && selected?.kind === "artifact" && selected.id === row.artifact_id,
      control: !file ? undefined : platform
        ? { ...act(() => attempts.run(id, file.reveal, "artifact.reveal.revealed")), icon: "artifact.reveal", label: t(`artifact.reveal.${platform}`) }
        : { ...act(() => { attempts.run(id, saveFile(model, file.address)); }), icon: "artifact.download", label: t("artifact.download") },
      fileAction: file && said,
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
  if (!localFile(version.uri)) return;
  if (mime.startsWith("text/") && mime !== "text/html") return { kind: "preview", mime } as const;
  // One HTML file is shown as a static page in the same frame.
  if (mime === "text/html") return { kind: "page" } as const;
  if (desktop && mime === "application/pdf") return { kind: "open" } as const;
}

type PreviewContent = { text: string } | "unavailable";

async function readPreview(files: ArtifactFiles, target: ArtifactContentTarget, signal: AbortSignal): Promise<PreviewContent> {
  const response = await files.artifactContent(target, "preview", signal);
  return response.status === 200 ? { text: await response.text() } : "unavailable";
}

/** The text of `scope`, read once: what is shown stays over a lost connection, and a failure is asked for again after it. */
function usePreview(files: ArtifactFiles, scope: string, target: ArtifactContentTarget | undefined, mime: string | undefined) {
  const state = useSignal<ArtifactRead<PreviewContent>>(undefined);
  const readable = target !== undefined;
  useLayoutEffect(() => {
    const given = artifactReadIn(state.peek(), scope)?.result;
    if (!target || !mime || given && given !== "unavailable") return;
    const abort = new AbortController();
    const request = { scope };
    state.value = transitionArtifactRead(state.peek(), { type: "request", request });
    const publish = (value: PreviewContent) => {
      if (!abort.signal.aborted) state.value = transitionArtifactRead(state.peek(), { type: "result", request, value });
    };
    void readPreview(files, target, abort.signal).then(publish, () => publish("unavailable"));
    return () => abort.abort();
  }, [files, scope, readable]);
  return artifactReadIn(state.value, scope)?.result;
}

/** An artifact's picture opens the shared image viewer. */
function ArtifactPicture({ image, alt }: { image: NativeImage; alt: string }) {
  const viewer = useContext(ImageViewerHost);
  const picture = <img {...image} alt={alt} />;
  return viewer ? <ImageViewerOpener label={alt} onOpen={opener => viewer([{ src: image.src, alt }], 0, opener)}>{picture}</ImageViewerOpener> : picture;
}

function PreviewView({ t, mime, content }: { t: AppModel["t"]["value"]; mime: string; content: PreviewContent | undefined }) {
  return <div class="artifact-preview" aria-label={t("artifact.preview")}>
    {content === undefined ? <p role="status">{t("artifact.loading")}</p> : content === "unavailable" ? <p role="status">{t("artifact.noPreview")}</p>
      : mime === "text/markdown" ? <Markdown text={content.text} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />
      : <pre>{content.text}</pre>}
  </div>;
}

type DetailIntent = { type: "select"; version: number | undefined } | { type: "more" | "open" | "retryHistory" };

export function ArtifactDetail({ model }: { model: AppModel }) {
  const cut = model.artifacts.history.state.value;
  const row = cut.header;
  const page = artifactPage(row);
  const [kept, setVersionState] = useState<ArtifactVersionState>({ page });
  const versionState: ArtifactVersionState = kept.page === page ? kept : { page };
  const publishVersion = (event: ArtifactVersionEvent) => setVersionState(state => transitionArtifactVersion(state, page, event));
  const selection = selectedArtifactVersion(versionState);
  const thread = row?.thread_id;
  const artifact = row?.artifact_id;
  const owner = ownerScope(model.data);
  const connected = model.connection.value === "connected";
  // The owner's record stays over a lost connection, so what was read from it does too.
  const instance = model.data.sidebarOwner.value ?? undefined;
  const settled = !versionState.asked && versionState.accepted?.owner === instance;
  useEffect(() => {
    if (!connected || settled || thread === undefined || artifact === undefined || selection === undefined) return;
    const cancel = new Cancel();
    const request = { scope: page };
    publishVersion({ type: "request", request });
    void model.data.operations.artifactVersion(model.data.threadContext(thread), artifact, selection, { cancel }).then(out => {
      if (cancel.cancelled || peekOwnerScope(model.data) !== owner) return;
      publishVersion({ type: "result", request, owner: instance, value: out.ok ? out.value.version : "refused" });
    });
    return () => cancel.cancel();
  }, [model, page, selection, owner, instance, connected]);
  const version = shownArtifactVersion(versionState, instance, row?.latest);
  const action = version ? artifactAction(version, model.data.desktop.value) : undefined;
  const target = thread && artifact && version ? { thread: model.data.threadContext(thread), artifact_id: artifact, version: version.version } : undefined;
  const mime = action?.kind === "preview" ? action.mime : undefined;
  const contentScope = JSON.stringify([instance, page, version?.version, action?.kind, mime]);
  const preview = usePreview(model.data.artifactFiles, contentScope, connected ? target : undefined, mime);
  const [open, setOpen] = useState<ArtifactRead<boolean>>();
  const intent = (event: DetailIntent) => {
    switch (event.type) {
      case "select": publishVersion(event); return;
      case "retryHistory": void (cut.loaded ? model.artifacts.history.refreshPrefix() : model.artifacts.history.refresh()); return;
      case "more": void model.artifacts.history.more(); return;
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
  const fileActions = useFileAttempts(model);
  const frame = row && version && localFile(version.uri) ? <VersionFrame key={versionPlace(thread, artifact, version)} model={model} thread={row.thread_id} artifact={row.artifact_id} version={version} owner={fileActions} /> : null;
  return <ArtifactDetailView frame={frame} view={{ t: model.t.value, lang: model.lang.value, cut, selection, version, action, preview, failed: !!versionState.asked?.refused, openFailed: artifactReadIn(open, contentScope)?.result === false,
    disconnected: !connected }} onIntent={intent} />;
}

const versionPlace = (thread: string | undefined, artifact: string | undefined, version: ArtifactVersion) => JSON.stringify([thread, artifact, version.version, version.uri]);

/** The version's file in the shared frame, above its facts (Studio issue 769). */
function VersionFrame({ model, thread, artifact, version, owner }: { model: AppModel; thread: string; artifact: string; version: ArtifactVersion; owner: FileAttempts }) {
  const browse = model.data.pathBrowse.value;
  const found = browse === "available" ? versionFile(model, thread, artifact, version.version) : undefined;
  return <FileFrame model={model} media={mediaByType(version.mime)} name={fileName(version.uri)} path={version.uri} place={versionPlace(thread, artifact, version)} words={noFiles(browse)}
    file={found && { ...found, actions: { owner, save: saveFile(model, found.address) }, read: found.url && { url: found.url, generation: model.data.connectionGeneration.value } }}
    picture={image => <ArtifactPicture image={image} alt={version.title} />} />;
}

export type ArtifactDetailViewState = {
  t: AppModel["t"]["value"]; lang: string; cut: AppModel["artifacts"]["history"]["state"]["value"];
  selection: number | undefined; version: ArtifactVersion | undefined; action: ReturnType<typeof artifactAction>;
  preview: PreviewContent | undefined;
  failed: boolean; openFailed: boolean;
  /** Open is placed by the version and the desktop record; the lost connection only blocks it (Studio issue 603). */
  disconnected: boolean;
};

export function ArtifactDetailView({ view, frame, onIntent }: { view: ArtifactDetailViewState; frame?: ComponentChildren; onIntent(event: DetailIntent): void }) {
  const { t, lang, cut, selection, version, action, preview, failed, openFailed, disconnected } = view;
  const row = cut.header;
  const artifact = row?.artifact_id;
  const retry = { run: () => onIntent({ type: "retryHistory" }), busy: cut.loading || cut.refreshing, blockedBy: cut.transportReady === false ? "connection" as const : undefined };
  if (!row) return <Section t={t} language={lang} subject="artifact-history" spec={{ title: t("artifact.versions"),
    state: subjectState({ loaded: !!cut.loaded, firstLoading: cut.loading, error: cut.error, readiness: cut.transportReady === false ? "unavailable" : "ready" }),
    failureSubject: t("artifact.versions"), retry, rows: [] }} />;
  return <div class="stack">
    {frame}
    <Section t={t} language={lang} subject="artifact-detail" spec={{ title: row.latest.title, state: "ready",
      headingAction: action?.kind === "open" ? { kind: "action", label: t("artifact.open"), block: blocked(disconnected ? LOST_CONNECTION : undefined, t), run: () => onIntent({ type: "open" }) } : undefined,
      rows: [
      { family: "property", id: "mime", label: "MIME", value: { kind: "scope", name: version?.mime ?? t("artifact.unknownMime") } },
      { family: "property", id: "created", label: t("artifact.created"), value: { kind: "time", iso: row.created_at } },
      { family: "property", id: "updated", label: t("artifact.updated"), value: { kind: "time", iso: row.updated_at } },
      ...(version ? [{ family: "property", id: "uri", label: "URI", value: { kind: "path", path: version.uri }, editor: { kind: "copy", text: version.uri, label: t("artifact.copyPath") } } satisfies PropertyRowSpec] : []),
    ] }} />
    {version ? <>
      {action && (action.kind === "app" || action.kind === "page") && artifact && selection === undefined ? <a class="nav-link" href={formatRoute({ view: "conversation", appName: artifact })}>{t(action.kind === "app" ? "artifact.openApp" : "artifact.openPage")}</a> : null}
      {action?.kind === "link" ? <a class="nav-link" href={action.href} target="_blank" rel="noopener noreferrer">{t("artifact.open")}</a> : null}
      {action?.kind === "preview" ? <PreviewView t={t} mime={action.mime} content={preview} /> : null}
      {openFailed ? <Notice tone="bad">{t("artifact.openFailed")}</Notice> : null}
    </> : failed ? <Notice tone="bad">{t("artifact.failed")}</Notice> : <p role="status">{t("artifact.loading")}</p>}
    {(selection !== undefined || row.latest.version > 1 || readFailed(cut.error)) && <Section t={t} language={lang} subject="artifact-history" spec={{ title: t("artifact.versions"),
      headingAction: selection === undefined ? undefined : { kind: "action", label: t("artifact.latest"), run: () => onIntent({ type: "select", version: undefined }) },
      failureSubject: t("artifact.versions"), retry, state: subjectState({ loaded: !!cut.loaded, firstLoading: false, error: cut.error, readiness: "ready" }),
      rows: cut.items.filter(item => item.version < row.latest.version).map((item): ListRowSpec => ({
        family: "list", id: `${row.artifact_id}:v${item.version}`, title: `v${item.version}`,
        mark: { kind: "icon", icon: "artifact.unknown" },
        selected: selection === item.version, target: { kind: "choose", date: { kind: "time", iso: item.created_at }, choose: () => onIntent({ type: "select", version: item.version }) },
      })),
      more: cut.cursor === undefined ? undefined : { hidden: "unknown", pending: cut.loadingMore, blocked: cut.loadingMore ? "busy" : undefined, open: () => onIntent({ type: "more" }) },
    }} />}
  </div>;
}
