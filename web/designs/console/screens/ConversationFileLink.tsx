import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { openFileLink, saveFileLinkDownload, type FileLinkIntent, type FileLinkReason, type FileLinkResult } from "../../../data/src/file-links";
import type { HistoryItem } from "../../../data/src";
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
type FileNotice = { kind: Success; path: string; reveal?: Target; refuse?: (reason: FileLinkReason) => void };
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
  async function reveal(receipt: FileNotice) {
    const target = receipt.reveal;
    if (!target || latest.current !== receipt || revealing.current || model.selectedId.peek() !== thread || model.data.owner.peek() !== owner) return;
    const request = revealing.current = new AbortController();
    const accepted = () => !request.signal.aborted && latest.current === receipt && model.selectedId.peek() === thread && model.data.owner.peek() === owner;
    try {
      const result = await port.perform(target.instance, target.path, target.intent, request.signal);
      if (!accepted()) return;
      const effect = fileLinkFeedback(target, result);
      if (effect.kind === "refusal") receipt.refuse?.(effect.reason);
      else if (effect.outcome === "revealed") publish({ kind: effect.outcome, path: effect.path });
      else receipt.refuse?.("unavailable");
    } catch {
      if (accepted()) receipt.refuse?.("unavailable");
    } finally {
      if (revealing.current === request) revealing.current = undefined;
    }
  }
  const t = model.t.value;
  return <FileFeedback.Provider value={{ port, publish }}>
    {children}<MessageFileNotice status={current ? t(`fileLink.${current.kind}`) : undefined} path={current?.path}
      reveal={current?.reveal ? { label: t("fileLink.showInFolder"), activate: () => void reveal(current) } : undefined} />
  </FileFeedback.Provider>;
}

export function ConversationFileLinks({ model, node, children }: {
  model: LinkModel; node: Pick<HistoryItem, "cwd">; children: ComponentChildren;
}) {
  const cwd = node.cwd;
  const render = useCallback((href: string, label: ComponentChildren) =>
    <ConversationFileLink model={model} cwd={cwd} href={href}>{label}</ConversationFileLink>, [model, cwd]);
  return <MessageFileLinks.Provider value={render}>{children}</MessageFileLinks.Provider>;
}

function ConversationFileLink({ model, cwd, href, children }: {
  model: LinkModel; cwd: string | undefined; href: string; children: ComponentChildren;
}) {
  const feedback = useContext(FileFeedback);
  const t = model.t.value;
  const owner = model.data.owner.value;
  const thread = model.selectedId.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : null;
  const { path, target } = bindFileLink(href, { cwd }, thread, model.details.value, instance);
  const active = useRef<AbortController>();
  const origin = useRef<object>();
  const [action, setAction] = useState<{ owner: typeof owner; thread: typeof thread; path: string; error: FileLinkReason }>();
  const error = action?.owner === owner && action.thread === thread && action.path === path ? action.error : undefined;
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    origin.current = {};
    setBusy(false);
    setAction(undefined);
    return () => { origin.current = undefined; active.current?.abort(); active.current = undefined; };
  }, [model, owner, thread, path]);
  async function activate(target: Target) {
    const admittedOrigin = origin.current;
    if (!feedback || !admittedOrigin || active.current || model.selectedId.peek() !== thread || model.data.owner.peek() !== owner) return;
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
      feedback.publish({ kind: effect.outcome, path: effect.path, reveal: effect.reveal,
        refuse: effect.reveal ? reason => { if (origin.current === admittedOrigin) setAction({ ...scope, error: reason }); } : undefined });
    } catch {
      if (current()) setAction({ ...scope, error: "unavailable" });
    } finally {
      if (active.current === request) { active.current = undefined; setBusy(false); }
    }
  }
  return <MessageFileAction path={path} available={!!feedback && !!target} busy={busy} activate={() => { if (target) void activate(target); }}
    noBase={t("fileLink.noBase")} error={error ? t(`fileLink.${error}`) : undefined}>{children}</MessageFileAction>;
}
