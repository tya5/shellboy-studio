import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Cancel } from "../../../data/src";
import type { ScreenData } from "../../../ui-core/src/owner-connection";
import { ownerScope } from "../../../ui-core/src/owner-connection";
import type { Translate } from "../../../ui-core/src/i18n";
import { Button } from "../system/components/Button";
import { Markdown } from "../system/components/Message";
import { HELD, running } from "../system/connection-status";
import { Notice } from "../system/components/Notice";

type Body = { text?: string; cursor?: string; failed?: true };

const unreadable: Body = { failed: true };

export function useQuestionBody(data: ScreenData | undefined, id?: string, threadId?: string | null) {
  const owner = data && ownerScope(data);
  const identity = useMemo(() => ({ data, id, threadId }), [data, id, threadId, owner]);
  const [read, setRead] = useState<{ identity: typeof identity; body: Body; demand?: object }>();
  const [request, setRequest] = useState<{ identity: typeof identity; from?: Body }>();
  const demand = request?.identity === identity ? request : undefined;
  const canRead = !!data && !!id && !!threadId;
  useLayoutEffect(() => {
    if (!data || !id || !threadId) return;
    const cancel = new Cancel();
    const context = data.threadContext(threadId);
    void (async () => {
      let text = demand?.from?.text;
      let cursor = demand?.from?.cursor;
      const pages = new Set<string>();
      if (cursor !== undefined) pages.add(cursor);
      for (;;) {
        const out = await data.operations.historyGet(context, { node_id: id, ...(cursor !== undefined && { cursor }) }, { cancel });
        if (cancel.cancelled) return;
        const value = out.ok && out.value;
        if (!value || value.node_id !== id || (!value.text && text === undefined) || value.next_cursor !== undefined && pages.has(value.next_cursor)) {
          setRead({ identity, demand, body: { text, cursor, failed: true } });
          return;
        }
        text = (text ?? "") + value.text;
        cursor = value.next_cursor;
        // The automatic read is one bounded page. The existing full-message action follows the continuation.
        if (!demand?.from?.cursor || cursor === undefined) {
          setRead({ identity, demand, body: { text, cursor } });
          return;
        }
        pages.add(cursor);
      }
    })();
    return () => cancel.cancel();
  }, [identity, demand]);
  const current = read?.identity === identity ? read : undefined;
  const body = id && !canRead ? unreadable : current?.body;
  return { body, canRead, busy: canRead && (!current || current.demand !== demand), readMore: (from?: Body) => setRequest({ identity, from }) };
}

export function questionBody(excerpt: string, body: Body | undefined, read: ReturnType<typeof useQuestionBody>, t: Translate, active = true) {
  const state = !active ? HELD : read.busy ? running(t("convo.loadingBody")) : undefined;
  return <>
    {body?.text === undefined ? excerpt : <Markdown text={body.text} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />}
    {body?.failed ? <Notice tone="bad" actions={read.canRead && <Button variant="retry" state={state} onClick={() => read.readMore(body.cursor === undefined ? undefined : body)}>{t("action.retry")}</Button>}>{t("work.textUnavailable")}</Notice>
      : body?.cursor !== undefined ? <Button variant="ghost" state={state} onClick={() => read.readMore(body)}>{t("convo.fullMessage")}</Button> : null}
  </>;
}
