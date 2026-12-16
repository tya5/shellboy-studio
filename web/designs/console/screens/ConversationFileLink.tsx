import type { ReadonlySignal } from "@preact/signals-core";
import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { openFileLink, saveFileLinkDownload, type FileLinkIntent, type FileLinkReason, type FileLinkResult } from "../../../data/src/file-links";
import type { HistoryItem, ThreadHandle } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { MessageFileAction, MessageFileLinks, MessageFileNotice } from "../system/components/Message";
import { fileDestination, resolveFileDestination } from "../system/components/Message/file-destination";

type LinkModel = Pick<AppModel, "t" | "selectedId" | "details"> & { data: Pick<AppModel["data"], "owner"> };
type Success = Exclude<FileLinkResult["kind"], "refused">;
type Target = { instance: string; path: string; intent: FileLinkIntent };

export function bindFileLink(href: string, node: Pick<HistoryItem, "cwd">, selected: string | undefined,
  details: LinkModel["details"]["value"], instance: string | null | undefined) {
  const destination = fileDestination(href);
  const base = typeof node.cwd === "string" ? node.cwd : details?.thread_id === selected ? details?.cwd : undefined;
  const path = destination === undefined ? undefined : resolveFileDestination(destination, base);
  const target: Target | undefined = path && selected && instance ? { instance, path, intent: "open" } : undefined;
  return { path, target };
}

export function fileLinkFeedback(target: Target, result: FileLinkResult) {
  if (result.kind === "refused") return { kind: "refusal" as const, reason: result.reason };
  const reveal: Target | undefined = result.kind === "opened" && target.intent === "open" ? { ...target, intent: "reveal" } : undefined;
  return { kind: "success" as const, outcome: result.kind, path: target.path, reveal,
    download: "file" in result ? { file: result.file, name: result.name } : undefined };
}

export type FileLinkPort = { perform: typeof openFileLink; save: typeof saveFileLinkDownload };
const browser: FileLinkPort = { perform: openFileLink, save: saveFileLinkDownload };
type FileNotice = { kind: Success; path: string; reveal?: Target; error?: FileLinkReason };
const FileFeedback = createContext<{ port: FileLinkPort; publish: (next: FileNotice) => void } | undefined>(undefined);

export function ConversationFileFeedback({ model, children, port = browser }: {
  model: LinkModel; children: ComponentChildren; port?: FileLinkPort;
}) {
  const owner = model.data.owner.value;
  const thread = model.selectedId.value;
  const [fileNotice, setNotice] = useState<{ owner: typeof owner; thread: typeof thread; receipt: FileNotice }>();
  const latest = useRef<FileNotice>();
  const revealing = useRef<AbortController>();
  useLayoutEffect(() => {
    setNotice(undefined);
    return () => { latest.current = undefined; revealing.current?.abort(); revealing.current = undefined; };
  }, [owner, thread]);
  const publish = useCallback((receipt: FileNotice) => {
    revealing.current?.abort();
    revealing.current = undefined;
    latest.current = receipt;
    setNotice({ owner, thread, receipt });
  }, [owner, thread]);
  const current = fileNotice?.owner === owner && fileNotice.thread === thread ? fileNotice.receipt : undefined;
  async function reveal(receipt: FileNotice, handoff: () => void) {
    const target = receipt.reveal;
    if (!target || latest.current !== receipt || revealing.current || model.selectedId.peek() !== thread || model.data.owner.peek() !== owner) return;
    const request = revealing.current = new AbortController();
    const accepted = () => !request.signal.aborted && latest.current === receipt && model.selectedId.peek() === thread && model.data.owner.peek() === owner;
    try {
      const result = await port.perform(target.instance, target.path, target.intent, request.signal);
      if (!accepted()) return;
      const effect = fileLinkFeedback(target, result);
      if (effect.kind === "refusal") publish({ ...receipt, error: effect.reason });
      else if (effect.outcome === "revealed") {
        handoff();
        publish({ kind: effect.outcome, path: effect.path });
      } else publish({ ...receipt, error: "unavailable" });
    } catch {
      if (accepted()) publish({ ...receipt, error: "unavailable" });
    } finally {
      if (revealing.current === request) revealing.current = undefined;
    }
  }
  const t = model.t.value;
  return <FileFeedback.Provider value={{ port, publish }}>
    {children}<MessageFileNotice status={current ? t(`fileLink.${current.error ?? current.kind}`) : undefined} path={current?.path}
      reveal={current?.reveal ? { label: t("fileLink.showInFolder"), activate: handoff => void reveal(current, handoff) } : undefined} />
  </FileFeedback.Provider>;
}

type NodeLinkModel = LinkModel & Pick<AppModel, "connection" | "longReader"> & {
  handle: ReadonlySignal<Pick<ThreadHandle, "threadId"> | undefined>;
  data: Pick<AppModel["data"], "owner" | "pathBrowse" | "sidebarOwner" | "connectionGeneration">;
};

export function ConversationFileLinks({ model, node, children }: {
  model: NodeLinkModel; node?: Pick<HistoryItem, "cwd">; children: ComponentChildren;
}) {
  const cwd = node?.cwd;
  const owner = model.data.owner.value;
  const thread = model.selectedId.value;
  const details = model.details.value;
  const t = model.t.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const epoch = owner.state === "connected" ? owner.info.operation_epoch : undefined;
  const localCapability = model.data.pathBrowse.value === "available";
  const local = model.connection.value === "connected" && localCapability && model.handle.value?.threadId === thread;
  const scope = model.data.sidebarOwner.value;
  const generation = model.data.connectionGeneration.value;
  const reader = model.longReader.value;
  const snapshot = reader?.acceptedView.current;
  const accepted = snapshot && reader?.acceptedView.isCurrent(snapshot) ? `${snapshot.generation}:${snapshot.revision}` : undefined;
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
        const url = local && epoch && target && (!reader || accepted)
          ? `/markdown-image/${[target.instance, epoch, path].map(encodeURIComponent).join("/")}` : undefined;
        return { key: JSON.stringify([scope, thread, path]), read: url ? { url, generation, accepted } : undefined,
          fallback: action(bound, <code>{path}</code>) };
      },
      unavailable: t("convo.imageUnavailable"),
      inertImageReason: t(local ? "convo.imageUnavailable" : "convo.imageLocalOnly"),
    };
  }, [model, cwd, owner, thread, details, instance, epoch, local, localCapability, scope, generation, reader, accepted, t]);
  return <MessageFileLinks.Provider value={context}>{children}</MessageFileLinks.Provider>;
}

function ConversationFileLink({ model, bound, boundOwner, boundThread, children }: {
  model: LinkModel; bound: ReturnType<typeof bindFileLink>; boundOwner: LinkModel["data"]["owner"]["value"];
  boundThread: string | undefined; children: ComponentChildren;
}) {
  const feedback = useContext(FileFeedback);
  const t = model.t.value;
  const owner = model.data.owner.value;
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
  async function activate(target: Target) {
    if (!feedback || active.current || model.selectedId.peek() !== thread || model.data.owner.peek() !== owner) return;
    const request = active.current = new AbortController();
    const current = () => active.current === request && !request.signal.aborted && model.selectedId.peek() === thread
      && model.data.owner.peek() === owner;
    const scope = { owner, thread, path: target.path };
    setBusy(true);
    setAction(undefined);
    try {
      const result = await feedback.port.perform(target.instance, target.path, target.intent, request.signal);
      if (!current()) return;
      const effect = fileLinkFeedback(target, result);
      if (effect.kind === "refusal") { setAction({ ...scope, error: effect.reason }); return; }
      if (effect.download) feedback.port.save(effect.download.file, effect.download.name);
      feedback.publish({ kind: effect.outcome, path: effect.path, reveal: effect.reveal });
    } catch {
      if (current()) setAction({ ...scope, error: "unavailable" });
    } finally {
      if (active.current === request) { active.current = undefined; setBusy(false); }
    }
  }
  return <MessageFileAction path={path} available={!!feedback && !!target} busy={busy} activate={() => { if (target) void activate(target); }}
    noBase={t("fileLink.noBase")} error={error ? t(`fileLink.${error}`) : undefined}>{children}</MessageFileAction>;
}
