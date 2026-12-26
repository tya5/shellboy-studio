import { InboxView, type InboxViewState } from "../../screens/Inbox";
import type { EnrolledAnswers } from "../../../../data/src/enrolled-answers";
import type { OwnerSwitch } from "../../../../ui-core/src/owner-switch";

export function EnrolledInboxFixture({ answers, owners, t }: { answers: EnrolledAnswers; owners: OwnerSwitch; t: InboxViewState["t"] }) {
  const view: InboxViewState = {
    t, rows: new Map(), directory: { items: [], loading: false, loaded: true, complete: true },
    human: { items: [], loaded: true, loading: false, error: undefined, canAct: true, connected: true,
      hasMore: false, moreBlocked: undefined, loadingMore: false, canRetry: true, count: { count: 0, exact: true } },
    groups: [], drafts: new Map(), actions: new Map(), editDraft: undefined, canCancel: false, canRetryHandoff: false, local: {}, ages: new Map(),
  };
  return <InboxView view={view} onIntent={() => {}} enrolled={{ answers, owners, open: () => {} }} locale="en" />;
}
