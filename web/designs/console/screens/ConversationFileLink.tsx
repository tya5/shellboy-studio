import type { ComponentChildren } from "preact";
import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import { openFileLink, saveFileLinkDownload, type FileLinkResult } from "../../../data/src/file-links";
import type { AppModel } from "../../../ui-core/src";
import { MessageFileLinks } from "../system/components/Message";
import { fileDestination, resolveFileDestination } from "../system/components/Message/file-destination";

type LinkModel = Pick<AppModel, "t" | "selectedId" | "details"> & { data: Pick<AppModel["data"], "owner"> };
export function ConversationFileLinks({ model, cwd, children }: { model: LinkModel; cwd?: unknown; children: ComponentChildren }) {
  const render = useCallback((href: string, label: ComponentChildren) =>
    <ConversationFileLink model={model} cwd={cwd} href={href}>{label}</ConversationFileLink>, [model, cwd]);
  return <MessageFileLinks.Provider value={render}>{children}</MessageFileLinks.Provider>;
}

function ConversationFileLink({ model, cwd, href, children }: { model: LinkModel; cwd: unknown; href: string; children: ComponentChildren }) {
  const t = model.t.value;
  const owner = model.data.owner.value;
  const thread = model.selectedId.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : null;
  const details = model.details.value;
  const destination = fileDestination(href);
  const base = typeof cwd === "string" ? cwd : details?.thread_id === thread ? details?.cwd : undefined;
  const path = destination === undefined ? undefined : resolveFileDestination(destination, base);
  const active = useRef<AbortController>();
  type Feedback = FileLinkResult["kind"] | Extract<FileLinkResult, { kind: "refused" }>["reason"];
  const [feedback, setFeedback] = useState<{ owner: typeof owner; thread: typeof thread; path: string; kind: Feedback }>();
  const result = feedback?.owner === owner && feedback.thread === thread && feedback.path === path ? feedback.kind : undefined;
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    setBusy(false);
    setFeedback(undefined);
    return () => { active.current?.abort(); active.current = undefined; };
  }, [model, owner, thread, path]);
  async function activate() {
    if (!instance || !thread || !path || active.current || model.selectedId.peek() !== thread || model.data.owner.peek() !== owner) return;
    const request = active.current = new AbortController();
    const current = () => active.current === request && !request.signal.aborted && model.selectedId.peek() === thread && model.data.owner.peek() === owner;
    setBusy(true);
    setFeedback(undefined);
    try {
      const outcome = await openFileLink(instance, path, request.signal);
      if (!current()) return;
      if ("file" in outcome) saveFileLinkDownload(outcome.file, outcome.name);
      setFeedback({ owner, thread, path, kind: outcome.kind === "refused" ? outcome.reason : outcome.kind });
    } catch {
      if (current()) setFeedback({ owner, thread, path, kind: "unavailable" });
    } finally {
      if (active.current === request) { active.current = undefined; setBusy(false); }
    }
  }
  const success = result === "opened" || result === "revealed" || result === "download" || result === "open_failed_download";
  return <>{path && instance && thread ? <button type="button" class="message-file-link" title={path} aria-busy={busy}
    onClick={() => void activate()}>{children}</button> : <span title={path ?? t("fileLink.noBase")}>{children}</span>}
    <span role="status" class={success ? "message-file-toast" : undefined}>{success ? t(`fileLink.${result}`) : null}</span>
    {result && !success ? <span role="alert" class="caption"> {t(result === "refused" ? "fileLink.unavailable" : `fileLink.${result}`)}</span> : null}</>;
}
