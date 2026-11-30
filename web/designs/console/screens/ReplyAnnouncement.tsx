import { effect } from "@preact/signals-core";
import { useEffect, useState } from "preact/hooks";
import type { ThreadHandle } from "../../../data/src/store";
import type { Translate } from "../../../ui-core/src/i18n";
import type { ConversationWindow } from "../../../ui-core/src/window";

type Notice = { key: string; kind: "convo.replyArriving" | "convo.replySaved" };

export function ReplyAnnouncement({ handle, win, t }: { handle: ThreadHandle; win: ConversationWindow; t: Translate }) {
  const [notices, setNotices] = useState<readonly Notice[]>([]);
  useEffect(() => {
    let epoch = handle.liveEpochSignal.peek();
    let newest = -1;
    setNotices([]);
    const sync = () => {
      const records = handle.handoff.value;
      const currentEpoch = handle.liveEpochSignal.value;
      if (epoch !== currentEpoch) {
        epoch = currentEpoch;
        newest = -1;
        setNotices([]);
      }
      const snapshot = win.acceptedView.peek();
      if (!win.acceptedView.isCurrent(snapshot)) return;
      const next: Notice[] = [];
      for (const record of records) {
        if (!record.text || record.clientOrdinal <= newest || record.status === "saved") continue;
        newest = record.clientOrdinal;
        next.push({ key: `arriving:${record.attemptId}`, kind: "convo.replyArriving" });
      }
      if (next.length) setNotices(next);
    };
    const stop = effect(sync);
    const unsubscribe = win.acceptedView.subscribe(sync);
    const stopSaved = handle.subscribeSavedAttempt(id => setNotices([{ key: `saved:${id}`, kind: "convo.replySaved" }]));
    return () => { stop(); unsubscribe(); stopSaved(); };
  }, [handle, win]);
  return <span class="conversation-announcement" data-reply-announcement role="status" aria-live="polite" aria-atomic="true">
    {notices.map(entry => <span key={entry.key}>{t(entry.kind)}{" "}</span>)}
  </span>;
}
