import { InboxView, type InboxEntry, type InboxViewState } from "../../screens/Inbox";
import type { EnrolledAnswers } from "../../../../data/src/enrolled-answers";
import type { OwnerSwitch } from "../../../../ui-core/src/owner-switch";

export function EnrolledInboxFixture({ answers, owners, t, localQuestion, human, entry, sent, onIntent = () => {} }: { entry?: InboxEntry; sent?: (accepted: Promise<boolean>) => void; answers: EnrolledAnswers; owners: OwnerSwitch; t: InboxViewState["t"]; localQuestion?: InboxViewState["human"]["items"][number]; human?: Partial<InboxViewState["human"]>; onIntent?: Parameters<typeof InboxView>[0]["onIntent"] }) {
  const view: InboxViewState = {
    t, rows: new Map(), directory: { items: [], loading: false, loaded: true, complete: true },
    human: { items: localQuestion ? [localQuestion] : [], confirmed: true, loaded: true, loading: false, error: undefined, canAct: true, connected: true,
      hasMore: false, moreBlocked: undefined, loadingMore: false, canRetry: true, count: { count: localQuestion ? 1 : 0, exact: true }, ...human },
    groups: [], drafts: new Map(), actions: new Map(), editDraft: undefined, canCancel: false, canRetryHandoff: false, local: { current: localQuestion?.id }, ages: new Map(),
  };
  return <InboxView view={view} entry={entry} onIntent={onIntent} enrolled={{ answers, owners, open: () => {}, sent }} locale="en" />;
}
