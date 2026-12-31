import { useContext, useLayoutEffect, useMemo, useState } from "preact/hooks";
import type { AppModel } from "../../../ui-core/src";
import { HistoryBodies, readHistoryBody } from "../../../ui-core/src/history-bodies";
import { ownerScope, peekOwnerScope } from "../../../ui-core/src/owner-connection";
import { Button } from "../system/components/Button";
import { Markdown } from "../system/components/Message";
import { HELD, running } from "../system/connection-status";
import { Notice } from "../system/components/Notice";
import { ConversationFileFeedback, ConversationFileLinks } from "./ConversationFileLink";
import { MountedConversation } from "./conversation-host";

export function useQuestionBody(model: AppModel | undefined, id?: string, threadId?: string | null, held?: string) {
  const data = model?.data;
  const owner = data && ownerScope(data);
  const bodies = useMemo(() => model && new HistoryBodies(model.retainedBodies), [model, id, threadId, owner]);
  const [settled, setSettled] = useState<HistoryBodies>();
  useLayoutEffect(() => bodies && id ? bodies.pin(HistoryBodies.key(id)) : undefined, [bodies, id]);
  useLayoutEffect(() => model && held ? model.retainedBodies.pin(HistoryBodies.key(held)) : undefined, [model, held]);
  const canRead = !!data && !!id && !!threadId;
  const read = (manual: boolean) => {
    if (!model || !data || !bodies || !id || !threadId || !owner) return;
    const current = () => bodies.active && peekOwnerScope(data) === owner;
    void readHistoryBody(data.operations, data.threadContext(threadId), bodies, { nodeId: id, ordinal: undefined },
      () => model.t.peek(), { current, manual, onePage: true }).then(() => { if (current()) setSettled(bodies); });
  };
  useLayoutEffect(() => {
    if (id && !bodies?.get(id)?.text) read(false);
    return () => bodies?.dispose();
  }, [bodies]);
  const body = id ? bodies?.get(id) : undefined;
  return { bodies, canRead, ready: !canRead || settled === bodies || !!body && !body.loading, read };
}

type Read = ReturnType<typeof useQuestionBody>;

export function QuestionBody({ model, excerpt, id, threadId, read, active = true }: {
  model: AppModel; excerpt: string; id: string; threadId?: string | null; read: Read; active?: boolean;
}) {
  const t = model.t.value;
  const owner = ownerScope(model.data);
  const mounted = useContext(MountedConversation);
  const handle = mounted?.threadId === threadId ? mounted?.handle : undefined;
  const scope = useMemo(() => {
    let live = true;
    return { threadId: threadId ?? undefined, handle, retire: () => { live = false; }, capture: (check: () => boolean) => () => live && check() };
  }, [model, owner, id, threadId, handle]);
  useLayoutEffect(() => scope.retire, [scope]);
  const body = read.bodies?.get(id);
  const failed = body?.error || active && read.ready && !body?.text;
  const state = !active ? HELD : body?.loading ? running(t("convo.loadingBody")) : undefined;
  return <>
    {body?.text ? <ConversationFileFeedback model={model} scope={scope}><ConversationFileLinks model={model} scope={scope} node={body}>
      <Markdown text={body.text} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />
    </ConversationFileLinks></ConversationFileFeedback> : excerpt}
    {failed ? <Notice tone="bad" actions={read.canRead && !body?.bounded && <Button variant="retry" state={state} onClick={() => read.read(false)}>{t("action.retry")}</Button>}>{t("work.textUnavailable")}</Notice>
      : body?.continuation !== undefined ? <Button variant="ghost" state={state} onClick={() => read.read(true)}>{t("convo.fullMessage")}</Button> : null}
  </>;
}
