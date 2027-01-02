import { MountedConversation } from "./conversation-host";
import { createContext, type ComponentChildren, type ComponentProps } from "preact";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { openFileLink, saveFileLinkDownload, type FileLinkReason } from "../../../data/src/file-links";
import { shownFileUrl, type HistoryItem, type ThreadDetails } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { FileFrame, type FrameFile } from "./FileFrame";
import { fileRefusal, noFiles, saveFile, useFileAttempts, type FileAct, type Said } from "./file-actions";
import { MessageFileAction, MessageFileLinks, MessageFileNotice } from "../system/components/Message";
import { fileDestination, resolveFileDestination } from "../system/components/Message/file-destination";
import { ownerScope, peekOwnerScope, scopeInfo, type OwnerScope, type OwnerSource, type ScreenData } from "../../../ui-core/src/owner-connection";

type LinkModel = Pick<AppModel, "t"> & { data: OwnerSource };
type LinkLifetime = Pick<NonNullable<AppModel["binding"]["value"]>, "capture">;
type Target = { instance: string; path: string };

export function bindFileLink(href: string, node: Pick<HistoryItem, "cwd">, selected: string | undefined,
  details: ThreadDetails | undefined, instance: string | null | undefined) {
  const destination = fileDestination(href);
  const base = typeof node.cwd === "string" ? node.cwd : details?.thread_id === selected ? details?.cwd : undefined;
  const path = destination === undefined ? undefined : resolveFileDestination(destination, base);
  const target: Target | undefined = path && selected && instance ? { instance, path } : undefined;
  return { path, target };
}

export type FileLinkPort = { perform: typeof openFileLink; save: typeof saveFileLinkDownload };
const browser: FileLinkPort = { perform: openFileLink, save: saveFileLinkDownload };
type Failure = FileLinkReason | "open_failed_download";
const FileFeedback = createContext<{
  port: FileLinkPort;
  begin: (target: Target, origin: HTMLElement) => (reason: Failure) => void;
  reveal: (target: Target, origin: HTMLElement) => void;
  dismiss: () => void;
  download: { said(key: string): Said; run(key: string, act: FileAct): void };
} | undefined>(undefined);

export function ConversationFileFeedback({ model, scope, children, port = browser }: {
  model: LinkModel; scope?: LinkLifetime; children: ComponentChildren; port?: FileLinkPort;
}) {
  const owner = ownerScope(model.data);
  const mounted = useContext(MountedConversation);
  const binding = scope ?? mounted;
  const downloads = useFileAttempts(binding);
  const [failure, setNotice] = useState<{ owner: typeof owner; binding: typeof binding; reason: Failure; path: string; origin: HTMLElement }>();
  const latest = useRef<symbol>();
  const revealing = useRef(new Set<AbortController>());
  useLayoutEffect(() => {
    setNotice(undefined);
    return () => { latest.current = undefined; for (const request of revealing.current) request.abort(); revealing.current.clear(); };
  }, [owner, binding]);
  const current = failure?.owner === owner && failure.binding === binding ? failure : undefined;
  const begin = useCallback((target: Target, origin: HTMLElement) => {
    const live = binding?.capture(() => peekOwnerScope(model.data) === owner);
    const action = latest.current = Symbol();
    setNotice(undefined);
    return (reason: Failure) => {
      if (latest.current === action && live?.())
        setNotice({ owner, binding, reason, path: target.path, origin });
    };
  }, [model, owner, binding]);
  async function reveal(target: Target, origin: HTMLElement) {
    if (!binding?.capture(() => peekOwnerScope(model.data) === owner)()) return;
    const request = new AbortController();
    revealing.current.add(request);
    const fail = begin(target, origin);
    try {
      const result = await port.perform(target.instance, target.path, "reveal", request.signal);
      if (!request.signal.aborted && result.kind !== "revealed") fail(result.kind === "refused" ? result.reason : "unavailable");
    } catch {
      if (!request.signal.aborted) fail("unavailable");
    } finally {
      revealing.current.delete(request);
    }
  }
  const t = model.t.value;
  return <FileFeedback.Provider value={{ port, begin, reveal, download: downloads, dismiss: () => setNotice(undefined) }}>
    {children}<MessageFileNotice failure={current ? {
      status: t(`fileLink.${current.reason}`), path: current.path, label: t("fileLink.dismiss"),
      dismiss: ownsFocus => {
        setNotice(undefined);
        if (ownsFocus && current.origin.isConnected) current.origin.focus({ preventScroll: true });
      },
    } : undefined} />
  </FileFeedback.Provider>;
}

type NodeLinkModel = LinkModel & Pick<AppModel, "connection"> & {
  data: OwnerSource & Pick<ScreenData, "pathBrowse" | "sidebarOwner" | "connectionGeneration" | "shownFiles" | "revealPlatform">;
};

export function ConversationFileLinks({ model, scope: suppliedScope, node, children }: {
  model: NodeLinkModel; scope?: LinkLifetime & { threadId?: string; longReader?: NonNullable<AppModel["binding"]["value"]>["longReader"]; handle?: { detail: { value: { value?: ThreadDetails } } } }; node?: Pick<HistoryItem, "cwd">; children: ComponentChildren;
}) {
  const cwd = node?.cwd;
  const owner = ownerScope(model.data);
  const mounted = useContext(MountedConversation);
  const binding = suppliedScope ?? mounted;
  const thread = binding?.threadId;
  const details = binding?.handle?.detail.value.value;
  const t = model.t.value;
  const info = scopeInfo(owner);
  const instance = info?.instance_id;
  const epoch = info?.operation_epoch;
  const localCapability = model.data.pathBrowse.value === "available";
  const local = model.connection.value === "connected" && localCapability && !!binding;
  const scope = model.data.sidebarOwner.value;
  const generation = model.data.connectionGeneration.value;
  const reader = binding?.longReader?.value;
  const snapshot = reader?.acceptedView.current;
  const current = !reader || !!snapshot && reader.acceptedView.isCurrent(snapshot);
  const context = useMemo((): ComponentProps<typeof MessageFileLinks.Provider>["value"] => {
    const address = (target: Target) => local && epoch ? shownFileUrl("message-file", target.instance, epoch, target.path) : undefined;
    const bind = (href: string) => bindFileLink(href, { cwd }, thread, details, instance);
    const action = (bound: ReturnType<typeof bindFileLink>, label: ComponentChildren) =>
      <ConversationFileLink model={model} bound={bound} boundOwner={owner} binding={binding}>{label}</ConversationFileLink>;
    return {
      render: (href: string, label: ComponentChildren) => action(bind(href), label),
      image: (href: string) => {
        const bound = bind(href);
        const target = bound.target;
        const path = bound.path;
        if (!localCapability || !thread || !path || !scope) return undefined;
        const url = current && target ? address(target) : undefined;
        return { key: JSON.stringify([scope, thread, path]), href: url, read: url ? { url, generation } : undefined,
          fallback: action(bound, <code>{path}</code>) };
      },
      frame: (href: string, { media, name, live, picture }) => {
        const { path, target } = bind(href);
        const url = target && address(target);
        // The file is the same one while the connection is lost; only its address waits.
        const file = localCapability && thread && path && scope
          ? { url, read: url && current ? { url, generation } : undefined, target } : undefined;
        const place = JSON.stringify([scope, thread, path ?? href]);
        return <ConversationFileFrame key={place} place={place} live={live} model={model} media={media} name={name} path={path ?? href}
          file={file} downloadAddress={() => {
            const info = scopeInfo(peekOwnerScope(model.data));
            return model.connection.peek() === "connected" && model.data.pathBrowse.peek() === "available"
              && scope === model.data.sidebarOwner.peek() && path && info?.instance_id && info.operation_epoch
              ? shownFileUrl("message-file", info.instance_id, info.operation_epoch, path) : undefined;
          }} words={noFiles(model.data.pathBrowse.value) ?? (path || !details ? undefined : "fileLink.noBase")} picture={props => picture(props, url)} />;
      },
      unavailable: t("convo.imageUnavailable"),
      inertImageReason: t(local ? "convo.imageUnavailable" : "convo.imageLocalOnly"),
    };
  }, [model, cwd, owner, binding, thread, details, instance, epoch, local, localCapability, scope, generation, current, t]);
  return <MessageFileLinks.Provider value={context}>{children}</MessageFileLinks.Provider>;
}

/** The file a message shows, with the reveal of the conversation's own file links; its failure is said in the frame. */
function ConversationFileFrame({ file, downloadAddress, ...frame }: Omit<ComponentProps<typeof FileFrame>, "file"> & {
  downloadAddress: () => FrameFile["url"];
  file: { url: FrameFile["url"]; read: FrameFile["read"]; target: Target | undefined } | undefined;
}) {
  const feedback = useContext(FileFeedback);
  const perform = feedback?.port.perform ?? openFileLink;
  const downloads = feedback?.download;
  const download = downloads && { said: downloads.said(frame.place), run: () => downloads.run(frame.place, saveFile(frame.model, downloadAddress)) };
  return <FileFrame {...frame} file={file && { url: file.url, read: file.read, download, reveal: async signal => {
    if (!file.target) return "fileLink.owner_changed";
    const result = await perform(file.target.instance, file.target.path, "reveal", signal);
    return result.kind === "revealed" ? undefined : fileRefusal(result.kind === "refused" ? result.reason : "unavailable");
  } }} />;
}

function ConversationFileLink({ model, bound, boundOwner, binding, children }: {
  model: LinkModel; bound: ReturnType<typeof bindFileLink>; boundOwner: OwnerScope;
  binding?: LinkLifetime; children: ComponentChildren;
}) {
  const feedback = useContext(FileFeedback);
  const t = model.t.value;
  const owner = ownerScope(model.data);
  const { path } = bound;
  const target = boundOwner === owner && binding ? bound.target : undefined;
  const active = useRef<AbortController>();
  const [action, setAction] = useState<{ owner: typeof owner; binding: typeof binding; path: string; error: FileLinkReason }>();
  const error = action?.owner === owner && action.binding === binding && action.path === path ? action.error : undefined;
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    setBusy(false);
    setAction(undefined);
    return () => { active.current?.abort(); active.current = undefined; };
  }, [model, owner, binding, path]);
  async function activate(target: Target, origin: HTMLElement) {
    const live = binding?.capture(() => peekOwnerScope(model.data) === owner);
    if (!feedback || active.current || !live?.()) return;
    const request = active.current = new AbortController();
    const current = () => active.current === request && !request.signal.aborted && live();
    const scope = { owner, binding, path: target.path };
    const fail = feedback.begin(target, origin);
    setBusy(true);
    setAction(undefined);
    try {
      const result = await feedback.port.perform(target.instance, target.path, "open", request.signal);
      if (!current()) return;
      if (result.kind === "refused") { setAction({ ...scope, error: result.reason }); return; }
      if ("file" in result) feedback.port.save(result.file, result.name);
      if (result.kind === "open_failed_download") fail(result.kind);
    } catch {
      if (current()) setAction({ ...scope, error: "unavailable" });
    } finally {
      if (active.current === request) { active.current = undefined; setBusy(false); }
    }
  }
  return <MessageFileAction path={path} available={!!feedback && !!target} busy={busy}
    activate={origin => { if (target) void activate(target, origin); }}
    folder={feedback && target ? { label: t("fileLink.showInFolder"), activate: origin => feedback.reveal(target, origin) } : undefined}
    onEscape={feedback ? feedback.dismiss : undefined}
    noBase={t("fileLink.noBase")} error={error ? t(`fileLink.${error}`) : undefined}>{children}</MessageFileAction>;
}
