import { InboxView, type InboxViewState } from "../../screens/Inbox";
import type { EnrolledAnswers } from "../../../../data/src/enrolled-answers";
import type { OwnerSwitch } from "../../../../ui-core/src/owner-switch";

export function EnrolledInboxFixture({ answers, owners, t, localQuestion }: { answers: EnrolledAnswers; owners: OwnerSwitch; t: InboxViewState["t"]; localQuestion?: InboxViewState["human"]["items"][number] }) {
  const view: InboxViewState = {
    t, rows: new Map(), directory: { items: [], loading: false, loaded: true, complete: true },
    human: { items: localQuestion ? [localQuestion] : [], loaded: true, loading: false, error: undefined, canAct: true, connected: true,
      hasMore: false, moreBlocked: undefined, loadingMore: false, canRetry: true, count: { count: localQuestion ? 1 : 0, exact: true } },
    groups: [], drafts: new Map(), actions: new Map(), editDraft: undefined, canCancel: false, canRetryHandoff: false, local: { current: localQuestion?.id }, ages: new Map(),
  };
  return <InboxView view={view} onIntent={() => {}} enrolled={{ answers, owners, open: () => {} }} locale="en" />;
}
