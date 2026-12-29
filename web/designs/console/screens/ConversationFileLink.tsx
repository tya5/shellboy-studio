import { MountedConversation } from "./conversation-host";
import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { openFileLink, saveFileLinkDownload, type FileLinkReason } from "../../../data/src/file-links";
import type { HistoryItem, ThreadHandle } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { MessageFileAction, MessageFileLinks, MessageFileNotice } from "../system/components/Message";
import { fileDestination, resolveFileDestination } from "../system/components/Message/file-destination";
import { ownerScope, peekOwnerScope, scopeInfo, type OwnerScope, type OwnerSource, type ScreenData } from "../../../ui-core/src/owner-connection";

type LinkModel = Pick<AppModel, "t" | "selectedId" | "details"> & { data: OwnerSource };
type Target = { instance: string; path: string };

export function bindFileLink(href: string, node: Pick<HistoryItem, "cwd">, selected: string | undefined,
  details: LinkModel["details"]["value"], instance: string | null | undefined) {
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
} | undefined>(undefined);

export function ConversationFileFeedback({ model, children, port = browser }: {
  model: LinkModel; children: ComponentChildren; port?: FileLinkPort;
}) {
  const owner = ownerScope(model.data);
  const thread = model.selectedId.value;
  const [failure, setNotice] = useState<{ owner: typeof owner; thread: typeof thread; reason: Failure; path: string; origin: HTMLElement }>();
  const latest = useRef<symbol>();
  const revealing = useRef(new Set<AbortController>());
  useLayoutEffect(() => {
    setNotice(undefined);
    return () => { latest.current = undefined; for (const request of revealing.current) request.abort(); revealing.current.clear(); };
  }, [owner, thread]);
  const current = failure?.owner === owner && failure.thread === thread ? failure : undefined;
  const begin = useCallback((target: Target, origin: HTMLElement) => {
    const action = latest.current = Symbol();
    setNotice(undefined);
    return (reason: Failure) => {
      if (latest.current === action && model.selectedId.peek() === thread && peekOwnerScope(model.data) === owner)
        setNotice({ owner, thread, reason, path: target.path, origin });
    };
  }, [model, owner, thread]);
  async function reveal(target: Target, origin: HTMLElement) {
    if (model.selectedId.peek() !== thread || peekOwnerScope(model.data) !== owner) return;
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
  return <FileFeedback.Provider value={{ port, begin, reveal, dismiss: () => setNotice(undefined) }}>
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
  data: OwnerSource & Pick<ScreenData, "pathBrowse" | "sidebarOwner" | "connectionGeneration">;
};

export function ConversationFileLinks({ model, scope: suppliedScope, node, children }: {
  model: NodeLinkModel; scope?: Pick<NonNullable<AppModel["binding"]["value"]>, "threadId" | "longReader">; node?: Pick<HistoryItem, "cwd">; children: ComponentChildren;
}) {
  const cwd = node?.cwd;
  const owner = ownerScope(model.data);
  const mounted = useContext(MountedConversation);
  const binding = suppliedScope ?? mounted;
  const thread = binding?.threadId;
  const details = model.details.value;
  const t = model.t.value;
  const info = scopeInfo(owner);
  const instance = info?.instance_id;
  const epoch = info?.operation_epoch;
  const localCapability = model.data.pathBrowse.value === "available";
  const local = model.connection.value === "connected" && localCapability && !!binding;
  const scope = model.data.sidebarOwner.value;
  const generation = model.data.connectionGeneration.value;
  const reader = binding?.longReader.value;
  const snapshot = reader?.acceptedView.current;
  const current = !reader || !!snapshot && reader.acceptedView.isCurrent(snapshot);
  const context = useMemo(() => {
    const bind = (href: string) => bindFileLink(href, { cwd }, thread, details, instance);
    const action = (bound: ReturnType<typeof bindFileLink>, label: ComponentChildren) =>
      <ConversationFileLink model={model} bound={bound} boundOwner={owner} boundThread={thread}>{label}</ConversationFileLink>;
    return {
      render: (href: string, label: ComponentChildren) => action(bind(href), label),
      image: (href: string) => {
        const bound = bind(href);
        const target = bound.target;
        const path = bound.path;
        if (!localCapability || !thread || !path || !scope) return undefined;
        const url = local && epoch && target && current
          ? `/markdown-image/${[target.instance, epoch, path].map(encodeURIComponent).join("/")}` : undefined;
        return { key: JSON.stringify([scope, thread, path]), href: url, read: url ? { url, generation } : undefined,
          fallback: action(bound, <code>{path}</code>) };
      },
      unavailable: t("convo.imageUnavailable"),
      inertImageReason: t(local ? "convo.imageUnavailable" : "convo.imageLocalOnly"),
    };
  }, [model, cwd, owner, thread, details, instance, epoch, local, localCapability, scope, generation, current, t]);
  return <MessageFileLinks.Provider value={context}>{children}</MessageFileLinks.Provider>;
}

function ConversationFileLink({ model, bound, boundOwner, boundThread, children }: {
  model: LinkModel; bound: ReturnType<typeof bindFileLink>; boundOwner: OwnerScope;
  boundThread: string | undefined; children: ComponentChildren;
}) {
  const feedback = useContext(FileFeedback);
  const t = model.t.value;
  const owner = ownerScope(model.data);
  const thread = model.selectedId.value;
  const { path } = bound;
  const target = boundOwner === owner && boundThread === thread ? bound.target : undefined;
  const active = useRef<AbortController>();
  const [action, setAction] = useState<{ owner: typeof owner; thread: typeof thread; path: string; error: FileLinkReason }>();
  const error = action?.owner === owner && action.thread === thread && action.path === path ? action.error : undefined;
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    setBusy(false);
    setAction(undefined);
    return () => { active.current?.abort(); active.current = undefined; };
  }, [model, owner, thread, path]);
  async function activate(target: Target, origin: HTMLElement) {
    if (!feedback || active.current || model.selectedId.peek() !== thread || peekOwnerScope(model.data) !== owner) return;
    const request = active.current = new AbortController();
    const current = () => active.current === request && !request.signal.aborted && model.selectedId.peek() === thread
      && peekOwnerScope(model.data) === owner;
    const scope = { owner, thread, path: target.path };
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
