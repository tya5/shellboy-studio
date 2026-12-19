import { useEffect, useState } from "preact/hooks";
import type { ReplyAnnouncement as PlanAnnouncement } from "../../../ui-core/src/conversation-display-plan";
import type { Translate } from "../../../ui-core/src/i18n";
import type { ConversationWindow } from "../../../ui-core/src/window";

const words = { arriving: "convo.replyArriving", saved: "convo.replySaved" } as const;

/** The polite live region for replies: it renders the current accepted plan's announcement and decides nothing itself. */
export function ReplyAnnouncement({ win, t }: { win: ConversationWindow; t: Translate }) {
  const [announcement, setAnnouncement] = useState<PlanAnnouncement | undefined>(undefined);
  useEffect(() => {
    const sync = () => {
      const snapshot = win.acceptedView.peek();
      if (win.acceptedView.isCurrent(snapshot)) setAnnouncement(snapshot.displayPlan?.announcement);
    };
    sync();
    return win.acceptedView.subscribe(sync);
  }, [win]);
  return <span class="conversation-announcement" data-reply-announcement role="status" aria-live="polite" aria-atomic="true">
    {announcement ? <span key={`${announcement.kind}:${announcement.replyId}`}>{t(words[announcement.kind])}{" "}</span> : null}
  </span>;
}
