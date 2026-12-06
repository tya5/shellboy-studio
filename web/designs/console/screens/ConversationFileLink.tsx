import { createContext, type ComponentChildren } from "preact";
import { useCallback, useContext, useLayoutEffect, useRef, useState } from "preact/hooks";
import { openFileLink, saveFileLinkDownload, type FileLinkIntent, type FileLinkReason, type FileLinkResult } from "../../../data/src/file-links";
import type { HistoryItem } from "../../../data/src";
import type { AppModel } from "../../../ui-core/src";
import { MessageFileAction, MessageFileLinks, MessageFileNotice } from "../system/components/Message";
import { fileDestination, resolveFileDestination } from "../system/components/Message/file-destination";

type LinkModel = Pick<AppModel, "t" | "selectedId" | "details"> & { data: Pick<AppModel["data"], "owner"> };
type Success = Exclude<FileLinkResult["kind"], "refused">;
export type FileLinkPort = { perform: typeof openFileLink; save: typeof saveFileLinkDownload };
const browser: FileLinkPort = { perform: openFileLink, save: saveFileLinkDownload };
const FileFeedback = createContext<{ port: FileLinkPort; publish: (kind: Success, path: string) => void } | undefined>(undefined);

export function ConversationFileFeedback({ model, children, port = browser }: {
  model: LinkModel; children: ComponentChildren; port?: FileLinkPort;
}) {
  const owner = model.data.owner.value;
  const thread = model.selectedId.value;
  const [fileNotice, setNotice] = useState<{ owner: typeof owner; thread: typeof thread; kind: Success; path: string }>();
  useLayoutEffect(() => setNotice(undefined), [owner, thread]);
  const publish = useCallback((kind: Success, path: string) => setNotice({ owner, thread, kind, path }), [owner, thread]);
  const current = fileNotice?.owner === owner && fileNotice.thread === thread ? fileNotice : undefined;
  return <FileFeedback.Provider value={{ port, publish }}>
    {children}<MessageFileNotice status={current ? model.t.value(`fileLink.${current.kind}`) : undefined} outcome={current?.kind} path={current?.path} />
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
  const details = model.details.value;
  const destination = fileDestination(href);
  const base = typeof cwd === "string" ? cwd : details?.thread_id === thread ? details?.cwd : undefined;
  const path = destination === undefined ? undefined : resolveFileDestination(destination, base);
  const active = useRef<AbortController>();
  const [action, setAction] = useState<{ owner: typeof owner; thread: typeof thread; path: string; opened?: true; error?: FileLinkReason }>();
  const result = action?.owner === owner && action.thread === thread && action.path === path ? action : undefined;
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    setBusy(false);
    setAction(undefined);
    return () => { active.current?.abort(); active.current = undefined; };
  }, [model, owner, thread, path]);
  async function activate(intent: FileLinkIntent) {
    if (!feedback || !instance || !thread || !path || active.current || model.selectedId.peek() !== thread
      || model.data.owner.peek() !== owner || intent === "reveal" && !result?.opened) return;
    const request = active.current = new AbortController();
    const current = () => active.current === request && !request.signal.aborted && model.selectedId.peek() === thread && model.data.owner.peek() === owner;
    const scope = { owner, thread, path, opened: intent === "reveal" ? result?.opened : undefined };
    setBusy(true);
    setAction(scope);
    try {
      const outcome = await feedback.port.perform(instance, path, intent, request.signal);
      if (!current()) return;
      if (outcome.kind === "refused") { setAction({ ...scope, error: outcome.reason }); return; }
      if ("file" in outcome) feedback.port.save(outcome.file, outcome.name);
      if (intent === "open" && outcome.kind === "opened") setAction({ ...scope, opened: true });
      feedback.publish(outcome.kind, path);
    } catch {
      if (current()) setAction({ ...scope, error: "unavailable" });
    } finally {
      if (active.current === request) { active.current = undefined; setBusy(false); }
    }
  }
  return <MessageFileAction path={path} available={!!feedback && !!instance && !!thread} busy={busy} activate={() => void activate("open")}
    noBase={t("fileLink.noBase")} reveal={result?.opened ? { label: t("fileLink.showInFolder"), activate: () => void activate("reveal") } : undefined}
    error={result?.error ? t(`fileLink.${result.error}`) : undefined}>{children}</MessageFileAction>;
}
