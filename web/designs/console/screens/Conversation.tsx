import { givenAnswerFact } from "../../../data/src/typed-answer";
import { displayThreadTitle } from "../../../ui-core/src/threads";
import { QuestionBody, useChoicePictures, useQuestionBody, type SampleHost } from "./question-body";
import { ConversationKeysTrial, ConversationHomeTrial } from "./ConversationHomeTrial";
import type { HomeOffer } from "../../../ui-core/src/home-choice";
import { signal, type ReadonlySignal } from "@preact/signals-core";
import { LoadingRows } from "../system/components/LoadingRows";

import { MIN_COLUMN, MIN_ROW, appDocument, arrangementIds, currentPane, isThreadDocument, project, reduceArrangement, type ArrangementLine, type ProjectedPane } from "../../../ui-core/src/arrangement";
import { AppPane } from "./AppPane";
import type { JSX } from "preact";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { ConversationTabDragPaint, useConversationTabDrag } from "./conversation-tab-drag";
import { focusConversationTab } from "./conversation-arrangement-menu";
import { recoveryMessage, contextFacts } from "../../../ui-core/src/usage";
import { MountedConversation, ConversationComposerFocus } from "./conversation-host";
import { questionActable, type PendingItem } from "../../../data/src/human-inbox";
import { answerErrorPointer } from "../../../data/src/typed-answer";
import { openFailureKey } from "../../../ui-core/src/reply-failure";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { ConversationTabStrip } from "./ConversationTabStrip";
import { SectionLayoutContext } from "../system/components/SectionNav";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import type { EnrolledRoute } from "../../../ui-core/src/route";
import type { OwnerSwitch } from "../../../ui-core/src/owner-switch";
import { followVisibleViewport } from "../system/visible-viewport";
import { Heading } from "../system/heading-level";
import { WorkGroupHeading, type WorkHeadingFact } from "../system/components/WorkGroupHeading";
import { countFact } from "../system/components/StableValue";
import { pageContinuationBlock } from "../../../data/src";
import { defaultConsoleLayout, type InspectorTabPart } from "../layout";
import { createConversationDisplayPlan, type AcceptedWorkGroup } from "../../../ui-core/src/conversation-display-plan";
import { layoutApp } from "../layout/region";
import type { ConsoleLayout } from "../../../ui-core/src/layout";
import type { DesignContext } from "../../../ui-core/src";
import { threadWork } from "../../../ui-core/src/work";
import { countFromCut, readFailed } from "../../../ui-core/src/accepted-page";
import { childPageKey } from "../../../data/src/store";
import { type ArtifactObservation, type AttachmentSection, type ReplyPages, type ThreadContext, type ThreadHandle } from "../../../data/src";
import { humanPendingCut, threadChildren, threadDecisions, type ThreadChildren } from "../../../ui-core/src/panel-decisions";
import { ownedScrollport } from "../system/owned-scrollport";
import { InspectorTab, conversationInspectorLayout, type InspectorPart, type ThreadPart, type InspectorSection } from "./inspector-layout";
import { ConversationFileFeedback, ConversationFileLinks } from "./ConversationFileLink";
import { useThreadSettingsDestination } from "./thread-settings-destination";
import { InstructionOverlay, useThreadInstructions } from "./Instructions";
import { CompactValue } from "../system/components/CompactValue";
import { acceptedHistoryItems, assistantTextMembership } from "./accepted-history-items";
import { SavedMessageView, ConversationHistoryView, ConversationSurfaceView, ConversationInspectorFrame, ConversationShellStop, type ConversationPanel } from "./ConversationSurfaceView";
import type { FeedbackClaim } from "../../../ui-core/src/band-feedback";
import type { PanelPlacement } from "./app-frame-state";
import type { ClaimPanelFailure } from "./ConversationSurfaceView";
import { transitionConversationSurface, type ShellStopTarget } from "./conversation-surface-state";
import type { WidthBounds } from "../system/layout";
import { renderSpeakerFacts } from "../system/section/speaker";
import { panelFocusReturn, SidePanelBack, SidePanelBinding } from "./SidePanelBinding";
import { ImageThumbnail } from "../system/components/Composer";
import { RetainedImage } from "../system/components/RetainedImage";
import { ImageViewerHost, ImageViewerOpener } from "../system/components/ImageViewer";
import { ConversationImageViewer } from "./ConversationImageViewer";
import { ConversationComposer, sendFailureDetails, unconfirmedSendActions } from "./ConversationComposer";
import { HistoryBodies } from "../../../ui-core/src/history-bodies";
import type { OutputState } from "../../../ui-core/src/shell-activity";
import { useClockText } from "./clock-display";
import { Section as TypedSection } from "../system/section/Section";
import type { ContinuationSpec, ListRowSpec, MetricRowSpec, PropertyRowSpec, PropertyValue, SectionState } from "../system/section/spec";
import { panelPageState, panelReadStatus, sectionRetry, subjectState, usageSectionRead } from "./panel-read";
import { DefinitionListOverlay, SchedulePanel, useDefinitionList } from "./SchedulePanel";
import { OwnerDiagnostic, ReadDiagnostic } from "./OwnerDiagnostic";
import { ACTION_PENDING, HELD, READY, blocked, ConnectionStatus, control, LOST_CONNECTION, menuEntryBlock, running } from "../system/connection-status";
import { ReplyAnnouncement } from "./ReplyAnnouncement";
import { External, FIRST_SETUP_GUIDE } from "./SetupParts";
import { ArtifactDetail, artifactListSection, useArtifactListRows, useArtifactReveal } from "./ArtifactPanel";
import { CAPABILITY_ARTIFACTS, CAPABILITY_ATTACHMENT_PAGE } from "../../../data/src";
import {messageRelationship} from "../../../ui-core/src/sender-display";
import { statedRelation } from "../../../data/src/message-provenance";
import { capturedWorkElementDisplay, capturedWorkExecutionDisplay, type WorkElementDisplay } from "../../../ui-core/src/work-element-display";
import { HistoryWork, formatWorkElementDisplay } from "../system/history-work";
import { Disclosure } from "../system/components/Disclosure";
import type { HandoffRecord } from "../../../data/src/handoff";
import { speakerOf, type Speaker } from "../../../ui-core/src/conversation";
import { CANONICAL_CASES, projectHistoryExcerpts, pressWorkGroup, type CanonicalCase, withPresentationContainers, workDisplayMetadata, workGroupChoice } from "../../../ui-core/src/conversation-items";
import type { HistoryItem, AttemptOutputLimit } from "../../../data/src/protocol";
import { Markdown } from "../system/components/Message";
import { ConversationAppLinks } from "./ConversationAppLink";
import type { ConversationBinding } from "../../../ui-core/src/conversation-binding";
import { ownSendKey, type RightPanelTab } from "../../../ui-core/src/model";
import type { RecoveryRunTarget } from "../../../ui-core/src/status";
import type { WindowAcceptedSnapshot } from "../../../ui-core/src/window";
import type { ConversationDisplayPlan } from "../../../ui-core/src/conversation-display-plan";
import { createContext, type ComponentChildren, type Ref } from "preact";
import { Cancel } from "../../../data/src/operations";
import type { SavedItemProjection } from "../../../ui-core/src/conversation-items";
import { ConversationItems, type ConversationItem, type ConversationToolSummary } from "./ConversationItems";
import { ConversationHeldView, ConversationStatusView } from "./ConversationStatusView";
import { computed, effect } from "@preact/signals-core";
import { memo } from "preact/compat";
import { flushSync } from "preact/compat";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { collectExecutionSteps, delegatedToolStep, threadAttention, toolLabel, activityStatusLabel, renderOutput, projectStderrLines, type OutputLine, formatClock, formatDuration, formatRoute, formatNumber, formatTokens, type UsageFacts, parseTime, type AppModel, type ConversationRow, type StepRow as Step } from "../../../ui-core/src";
import { SettingPathPicker, useThreadSettingsPanel, type RoutedThreadSetting, type SettingsDestination } from "./ThreadSettingsPanel";
import { EmptyHistory, HistoryTotal, HistoryViewport, WindowedScroll } from "./WindowedScroll";
import { useThreadRows } from "./thread-rows";
import { rowsOf, type ShownRows } from "../../../ui-core/src/threads";
import { BranchMark } from "../system/components/BranchMark";
import { ActionRow, Button, IconButton } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { ContextRing } from "../system/components/ContextRing";
import { ModelPicker } from "../system/components/ModelPicker";
import { Icon } from "../system/components/Icon";
import { LogBlock } from "../system/components/LogBlock";
import { Message } from "../system/components/Message";
import { Notice, NoticeActions } from "../system/components/Notice";
import { QuestionCard } from "../system/components/QuestionCard";
import { RequestParties, type RequestParty } from "../system/components/RequestParties";
import { StatusMark } from "../system/components/StatusMark";
import { SummaryStrip } from "../system/components/SummaryStrip";
import { Tooltip } from "../system/components/Tooltip";
import type { RowAction, RowActions } from "../system/components/ConversationRow";
import { WorkSheet } from "../system/components/WorkSheet";
import { OutputLimitNotice as OutputLimitNoticeRow } from "../system/components/OutputLimitNotice";
import { ownSendRow } from "../../../ui-core/src/own-send-presentation";
import { peekOwnerInfo, ownerScope, scopeInfo } from "../../../ui-core/src/owner-connection";

type OpenThreadSettings = (field: SettingsDestination["field"]) => void;

/** Internal immutable publication seam; deliberately not a Core transport type. */
export interface ConversationSnapshot {
  readonly projection: SavedItemProjection;
  readonly revision: string;
  readonly readiness: "pending" | "ready";
}
export interface ConversationSnapshotReader<T extends ConversationSnapshot> {
  readonly current: T;
  subscribe(listener: (value: T) => void): () => void;
  isCurrent(value: T): boolean;
}

/** Render only the adapter's accepted reference, never a staged candidate. */
export function SnapshotConversation<T extends ConversationSnapshot>({ reader, renderItem, renderHeading }: {
  reader: ConversationSnapshotReader<T>;
  renderItem: (item: ConversationItem) => ComponentChildren;
  renderHeading?: (summary: ConversationToolSummary) => ComponentChildren;
}) {
  const [view, setView] = useState(() => ({ reader, value: reader.current }));
  useLayoutEffect(() => {
    const accept = (value: T) => { if (reader.isCurrent(value)) setView({ reader, value }); };
    const unsubscribe = reader.subscribe(accept);
    accept(reader.current);
    return unsubscribe;
  }, [reader]);
  const snapshot = view.reader === reader ? view.value : reader.current;
  return <section class="snapshot-conversation" data-accepted-revision={snapshot.revision} data-readiness={snapshot.readiness}>
    <ConversationItems {...snapshot.projection} renderItem={renderItem} renderHeading={renderHeading} />
  </section>;
}

/** The caller supplies an approved/internal normalized producer, never aggregate-text inference here. */
export function AcceptedWindowConversation({ reader, project, renderItem, renderHeading }: {
  reader: { peek(): WindowAcceptedSnapshot; subscribe(listener: (value: WindowAcceptedSnapshot) => void): () => void; isCurrent(value: WindowAcceptedSnapshot): boolean };
  project: (snapshot: WindowAcceptedSnapshot) => SavedItemProjection;
  renderItem: (item: ConversationItem) => ComponentChildren;
  renderHeading?: (summary: ConversationToolSummary) => ComponentChildren;
}) {
  const [view, setView] = useState(() => ({ reader, value: reader.peek() }));
  useLayoutEffect(() => {
    const accept = (value: WindowAcceptedSnapshot) => { if (reader.isCurrent(value)) setView({ reader, value }); };
    const unsubscribe = reader.subscribe(accept);
    accept(reader.peek());
    return unsubscribe;
  }, [reader]);
  const snapshot = view.reader === reader ? view.value : reader.peek();
  return <section class="snapshot-conversation" data-accepted-revision={snapshot.revision}
    data-accepted-generation={snapshot.generation} data-readiness={snapshot.pending ? "pending" : "ready"}>
    <ConversationItems {...project(snapshot)} renderItem={renderItem} renderHeading={renderHeading} />
  </section>;
}

function SavedAttachmentImage({ model, snapshot, attachment, siblings = [attachment] }: { model: AppModel; snapshot?: WindowAcceptedSnapshot; attachment: string; siblings?: readonly string[] }) {
  const owner = ownerScope(model.data);
  const binding = useContext(MountedConversation);
  const handle = binding?.handle;
  const reader = binding?.longReader.value;
  const thread = handle && reader && snapshot && reader.isCurrentThread(handle) && reader.acceptedView.isCurrent(snapshot) ? handle.threadId : undefined;
  const info = scopeInfo(owner);
  const instance = info?.instance_id;
  const epoch = info?.operation_epoch;
  // Whoever attached the image, the bridge reads the file at Core's row for this ID, where a Markdown
  // image may be read (Studio issue 623).
  const preview = (id: string) => model.data.pathBrowse.value === "available" && model.connection.value === "connected" && instance && epoch && thread && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
    ? `/attachment-image/${[instance, epoch, thread, id].map(encodeURIComponent).join("/")}` : undefined;
  const src = preview(attachment);
  const scope = model.data.sidebarOwner.value;
  const generation = model.data.connectionGeneration.value;
  const viewer = useContext(ImageViewerHost);
  const t = model.t.value;
  const name = t("composer.images.saved");
  return <RetainedImage key={JSON.stringify([scope, handle?.threadId, attachment])}
    read={src ? { url: src, generation } : undefined}
    image={props => viewer ? <ImageViewerOpener label={name} onOpen={opener => {
      // Next and previous move through the images saved with this message.
      const images = siblings.flatMap(id => { const url = id === attachment ? props.src : preview(id); return url ? [{ id, src: url, alt: name }] : []; });
      const index = images.findIndex(image => image.id === attachment);
      if (index >= 0) viewer(images.map(({ src, alt }) => ({ src, alt })), index, opener);
    }}><ImageThumbnail {...props} name={name} /></ImageViewerOpener> : <ImageThumbnail {...props} name={name} />}
    unavailable={<span class="caption muted">{t("composer.images.unavailable")}</span>} />;
}

export function SavedConversationItems({ model, displayPlan, trailing, nodes, snapshot, localRegion, openThreadSettings, reserveActionLane }: {
  model: AppModel; nodes: readonly HistoryItem[];
  trailing?: ComponentChildren; localRegion?: Parameters<typeof ConversationItems>[0]["localRegion"];
  openThreadSettings?: OpenThreadSettings;
} & ({ snapshot: WindowAcceptedSnapshot; displayPlan: ConversationDisplayPlan; reserveActionLane?: never } | { snapshot?: never; displayPlan: ConversationDisplayPlan<undefined>; reserveActionLane?: boolean })) {
  // Compare supplies an accepted saved plan, not a live Conversation snapshot.
  const readOnly = snapshot === undefined;
  const mounted = useContext(MountedConversation);
  const binding = readOnly ? undefined : mounted;
  const { entries, workGroups, sequence } = displayPlan;
  const { planByKey, planItems } = useMemo(() => acceptedHistoryItems(entries), [entries]);
  const savedById = useMemo(() => new Map(nodes.flatMap(row => row.node_id ? [[row.node_id, row] as const] : [])), [nodes]);
  const t = model.t.value;
  const shells = binding?.shellActivity.shells.value;
  const savedSteps = useMemo(() => collectExecutionSteps(nodes ?? [], shells), [nodes, shells]);
  const savedExecutionIds = useMemo(() => new Set(savedSteps.map(step => step.executionId)), [savedSteps]);
  const liveRows = readOnly ? undefined : binding?.rows.value;
  const liveSteps = useMemo(() => (liveRows ?? []).flatMap(row => row.type === "steps" ? row.steps : []).filter(step => !savedExecutionIds.has(step.executionId)), [liveRows, savedExecutionIds]);
  const allSteps = useMemo(() => [...savedSteps, ...liveSteps], [savedSteps, liveSteps]);
  // A saved-only view (Compare) has no binding: its choices live with this view.
  const viewChoices = useMemo(() => signal<ReadonlyMap<string, boolean>>(new Map()), []);
  const choices = binding?.workGroupChoices ?? viewChoices;
  const chosen = choices.value;
  const groupProjection = useMemo(() => {
    const groupForItem = new Map<string, (typeof workGroups)[number]>();
    const itemsByGroup = new Map<string, ConversationItem[]>();
    for (const group of workGroups) {
      const key = group.key;
      const members = group.memberKeys.map(memberKey => planByKey.get(memberKey)?.entry.item).filter((item): item is ConversationItem => item !== undefined);
      itemsByGroup.set(key, members);
      for (const item of members) groupForItem.set(item.key, group);
    }
    return { groupForItem, itemsByGroup };
  }, [planByKey, workGroups]);
  const stepsByGroup = useMemo(() => {
    const stepsByExecution = new Map(allSteps.map(step => [step.executionId, step]));
    return new Map(workGroups.map(group => [group.key, group.executionIds.map(id => stepsByExecution.get(id)).filter((step): step is Step => step !== undefined)]));
  }, [workGroups, allSteps]);
  const groupOpen = useMemo(() => new Map(workGroups.map(group => {
    return [group.key, workGroupChoice(chosen, group) ?? (groupProjection.itemsByGroup.get(group.key) ?? []).some(item => item.classification?.openPolicy !== "closed")];
  })), [workGroups, groupProjection, chosen]);
  const hidden = (item: ConversationItem) => {
    const group = groupProjection.groupForItem.get(item.key);
    return group !== undefined && groupOpen.get(group.key) === false;
  };
  const renderWorkGroup = (group: AcceptedWorkGroup, children: ComponentChildren, window?: import("./ConversationItems").WindowedWorkGroup) => {
    const groupKey = group.key;
    const steps = stepsByGroup.get(groupKey) ?? [];
    const active = steps.some(step => step.status === "running");
    const failures = steps.filter(step => step.status === "failed").length;
    const exact = !group.openOlderEdge;
    const count = (n: number) => n ? countFact(n, exact) : undefined;
    const { tools, reasoning, notifications, interrupted, notShown } = group.heading;
    const counts: readonly WorkHeadingFact[] = [
      { fact: count(tools), caption: n => t(exact && tools === 1 ? "tools.countOne" : "tools.count", { n }) },
      { fact: count(reasoning), caption: n => t(exact && reasoning === 1 ? "work.summary.reasoningOne" : "work.summary.reasoning", { n }) },
      { fact: count(notifications), caption: n => t(exact && notifications === 1 ? "work.summary.notificationOne" : "work.summary.notification", { n }) },
      { fact: count(interrupted), caption: n => t("work.summary.interrupted", { n }), exception: true, problem: true },
      { fact: count(notShown), caption: n => t("work.summary.notShown", { n }), exception: true },
    ];
    const stateLabel = active ? t("status.running") : failures ? activityStatusLabel(t, "failed") : undefined;
    const first = planByKey.get(group.firstMemberKey)?.entry.item;
    const open = groupOpen.get(group.key);
    const headingAnchor = window && !open ? first : undefined;
    return <Disclosure class="step step-group" open={open} data-windowed-work={window ? "" : undefined} data-work-group={group.key} data-key={group.key} data-heading-anchor-key={group.firstMemberKey} data-heading-member-keys={JSON.stringify(group.memberKeys)} onToggle={event => {
      const open = event.currentTarget.open;
      if (open === groupOpen.get(group.key)) return;
      choices.value = pressWorkGroup(choices.peek(), group, open);
    }}><WorkGroupHeading headingRef={window?.headingRef} data-viewport-key={window ? `heading:${group.key}` : undefined} data-windowed-heading={window ? "" : undefined} data-item-key={headingAnchor?.key} data-node={headingAnchor?.source.nodeId} counts={counts} t={t} locale={model.lang.value} status={stateLabel ? { running: active, label: stateLabel } : undefined} /><div class="step-group-list" ref={window?.membersRef}>{children}</div></Disclosure>;
  };
  const workRow = (item: ConversationItem) => {
    const bundle=capturedWorkElementDisplay(item, planByKey.get(item.key)?.entry.work);
    if(!bundle)return <div data-work-display-unavailable="">{t("work.textUnavailable")}</div>;
    const title = bundle.replyRecoveryThreadId === undefined ? undefined : model.senderTitles.display(bundle.replyRecoveryThreadId, t)?.title;
    const display = formatWorkElementDisplay(bundle, t, title);
    if(bundle.detailPolicy!=="none"&&bundle.detailPolicy!=="unavailable")return null;
    return <HistoryWork display={display} anchorKey={item.key} detailPolicy={bundle.detailPolicy}/>;
  };
  const markOwner = (item: ConversationItem, node = savedById.get(item.source.nodeId ?? "")) => {
    if (readOnly || !node || item.placedReply?.user || planByKey.get(item.key)?.membership === "content-unavailable"
      || !["text", "user", "summary"].includes(item.source.kind)) return false;
    return !allProseNode(node) || binding?.bodyState(node.node_id!)?.text === undefined
      || item.source.itemIdentity === node.items?.find(part => part.kind === "text")?.item_identity;
  };
  return <ConversationItems items={planItems} savedById={savedById} groupOpen={groupOpen} sequence={sequence} workGroups={workGroups} paintsBranchMark={markOwner}
    isItemAbsent={item => {
      const planned = planByKey.get(item.key);
      return planned?.membership === "empty-saved";
    }} localRegion={localRegion} renderWorkGroup={renderWorkGroup} trailing={trailing}
    renderItem={item => {
      const own = planByKey.get(item.key)?.entry.own;
      if (own && !readOnly) return renderOwnSend(model, own, openThreadSettings);
      if (item.source.kind === "attachment") return !snapshot ? <div class="caption muted">{t("work.textUnavailable")}</div> : <SavedAttachmentImage model={model} snapshot={snapshot} attachment={item.source.attachmentId}
        siblings={savedById.get(item.source.nodeId ?? "")?.items?.flatMap(part => part.kind === "attachment" ? [part.attachment_id] : [])} />;
      const presentation = planByKey.get(item.key);
      const displayEntry = presentation?.entry;
      const displayText = item.source.kind === "text" && "domain" in item.source && item.source.namespace === "handoff" ? item.source.text : displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-canonical" || displayEntry?.body.kind === "typed-partial" ? displayEntry.body.text : undefined;
      if (item.placedReply?.user) return <div class="caption muted">{t("work.textUnavailable")}</div>;
      const sharedNode = savedById.get(item.source.nodeId ?? "");
      if (item.source.kind === "text" || item.source.kind === "user" || item.source.kind === "summary") {
        const node = sharedNode;
        if(presentation?.membership === "content-unavailable" && node)return readOnly ? <DeferredHistoryNode model={model} row={node} /> : <BodyReadMessage model={model} node={node} displayText={displayText} />;
        if (readOnly && !node) return null;
        if (!node && "domain" in item.source) {
          const source = item.source;
          const handle = binding?.handle;
          const record = source.namespace === "handoff" ? handle?.handoff.value.find(record => record.key === source.recordId) : undefined;
          if (item.placedReply) {
            return <div data-reply-id={item.placedReply.nodeId} data-live-overlay={item.placedReply.writing ? "" : undefined}><ConversationFileLinks model={model}><Message bot who={t("convo.shellboy")} at={item.placedReply.writing ? t("convo.live") : undefined} text={displayText || (item.placedReply.writing ? "" : t("work.textUnavailable"))} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} live={item.placedReply.writing} /></ConversationFileLinks></div>;
          }
          // Own-send local rows are not entries in the accepted plan.
          const livePresence = record?.replyId ? !record.adopted : displayEntry?.item.source === item.source ? presentation?.livePresence : assistantTextMembership(item) === "live-presence";
          return <div data-reply-id={record?.replyId} data-live-overlay={livePresence ? "" : undefined}><ConversationFileLinks model={model}><Message bot who={t("convo.shellboy")} at={record?.adopted ? undefined : t("convo.live")} text={displayText ?? ""} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} live={record?.replyId ? livePresence : livePresence || displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-partial"}>
            {record ? <LiveRecordChrome model={model} record={record} /> : null}
          </Message></ConversationFileLinks></div>;
        }
        if (!node) return <ConversationFileLinks model={model}><Markdown text={displayText ?? ""} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} live={!item.source.nodeId && item.source.kind === "text" && item.source.textComplete === false} /></ConversationFileLinks>;
        const nodeAuthoritative = allProseNode(node);
        const firstProseItem = node.items?.find(item => item.kind === "text")?.item_identity;
        const primaryProse = nodeAuthoritative && item.source.itemIdentity === firstProseItem;
        // A canonical item is the whole message only when it is the node's sole part.
        const wholeMessage = primaryProse
          ? node.items?.length === 1 && displayEntry?.body.kind === "typed-canonical" ? "inline" : "read"
          : undefined;
        const body = !readOnly && nodeAuthoritative ? binding?.bodyState(node.node_id!) : undefined;
        if (!readOnly && !markOwner(item, node)) return null;
        const speaker = speakerOf(node);
        const savedLimit = !readOnly && item.source.kind === "text" ? outputLimitNoticeFacts(undefined, workDisplayMetadata(item)?.outputLimit) : undefined;
        return <><ProjectedMessage model={model} readOnly={readOnly} reserveActionLane={reserveActionLane} markRowKey={`item:${item.key}`} node={node} provenance={statedRelation(node)} authorizedText={displayText ?? ""} wholeMessage={wholeMessage} bodyPartial={item.source.kind === "text" && item.source.textComplete === false} bodyUnavailable={!nodeAuthoritative && item.source.kind === "text" && item.source.textComplete === false} nodeAuthoritative={nodeAuthoritative} row={{ type: "message", id: node.node_id!, itemIdentity: nodeAuthoritative ? undefined : item.source.kind === "text" ? item.source.itemIdentity : undefined, speaker, text: displayText ?? "", truncated: false, at: node.provenance?.created_at }} />{savedLimit ? <OutputLimitNotice model={model} fact={savedLimit} openThreadSettings={openThreadSettings} /> : null}{(item.source.kind === "text" || item.source.kind === "user" || item.source.kind === "summary") && (displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-partial") && body?.text === undefined && (!readOnly || node.items !== undefined || node.excerpt_truncated === true) ? <div class="caption muted" data-item-partial="">{t("history.partialMessage")}</div> : null}</>;
      }
      if (item.source.kind === "tool") {
        const ids = item.source.executionIds ?? (item.source.executionId ? [item.source.executionId] : []);
        const steps = allSteps;
        const source = item.source;
        const badge = source.compressed ? <span class="caption muted" data-tool-compressed="">{t("work.compressed")}</span> : null;
        // A delegated agent's tool renders in the same step view as a shell, with its saved result as output (Studio #571).
        const delegated = ids.length ? undefined : delegatedToolStep(item);
        const delegatedDisplay = delegated ? capturedWorkElementDisplay(item, displayEntry?.work) : undefined;
        return <div data-tool-call-id={source.callId} data-tool-detail-unavailable={source.detailUnavailable ? "true" : undefined}>{badge}{!ids.length ? delegated && delegatedDisplay ? (hidden(item) ? null : <StepView model={model} binding={binding} readOnly={readOnly} step={delegated} display={delegatedDisplay} openPolicy={item.classification!.openPolicy} />) : <div class="caption muted" data-execution-unavailable="">{workRow(item)}</div> : ids.map(id => {
          const step = steps.find(step => step.executionId === id);
          const display=capturedWorkExecutionDisplay(item, displayEntry?.work,id);
          return <div key={id} data-execution-id={id}>{hidden(item) ? null : step && display ? <StepView model={model} binding={binding} readOnly={readOnly} step={step} display={display} openPolicy={item.classification!.openPolicy} /> : <div class="caption muted" data-execution-unresolved="">{workRow(item)}</div>}</div>;
        })}</div>;
      }
      if (item.source.kind === "ordinaryEmpty") { const savedLimit = outputLimitNoticeFacts(undefined, workDisplayMetadata(item)?.outputLimit); return savedLimit && !readOnly ? <OutputLimitNotice model={model} fact={savedLimit} openThreadSettings={openThreadSettings} /> : <div class="caption muted" data-empty-ordinary="">{t("work.textUnavailable")}</div>; }
      if (item.source.kind === "reasoning" || item.source.kind === "reasoning_unavailable") return <div data-thinking-marker="">{workRow(item)}</div>;
      if (item.source.kind === "interruption") return workRow(item);
      if (item.source.kind === "record") return <div data-internal-records="">{workRow(item)}</div>;
      if (item.source.kind === "unavailable" && sharedNode && (sharedNode.kind === "assistant_response" || sharedNode.kind === "user")) return <div data-items-unavailable-reason={item.source.reason}>{readOnly ? <DeferredHistoryNode model={model} row={sharedNode} /> : <BodyReadMessage model={model} node={sharedNode} displayText={displayText} />}</div>;
      if (item.source.kind === "unknown" || item.source.kind === "unavailable") {
        const source=item.source,handle=binding?.handle;
        const record="domain" in source&&source.namespace==="handoff"?handle?.handoff.value.find(record=>record.key===source.recordId):undefined;
        return <><div data-item-unavailable="" data-items-unavailable-reason={source.kind==="unavailable"?source.reason:undefined}>{workRow(item)}</div>{record?<LiveRecordChrome model={model} record={record}/>:null}</>;
      }
      return null;
    }} />;
}

/** A typed deferred node is a placeholder, not authority to show its aggregate. */
export function DeferredHistoryNode({ model, row }: { model: AppModel; row: HistoryItem }) {
  return <div class="caption muted" data-node={row.node_id} data-items-unavailable-reason={row.items_unavailable_reason}>
    {model.t.value("work.textUnavailable")}
  </div>;
}

export function LiveRecordChrome({ model, record }: { model: AppModel; record: HandoffRecord }) {
  const t=model.t.value;
  const incomplete = record.incomplete;
  return <div data-live-record-chrome={record.key}>
    {incomplete ? <div class="caption muted" data-live-incomplete="">{t("convo.liveIncomplete")}</div> : null}
  </div>;
}

export function OutputLimitNotice({ model, fact, openThreadSettings }: { model: AppModel; fact: { stop: true; sent_max_tokens?: number | null; source?: string; connection?: string }; openThreadSettings?: OpenThreadSettings }) {
  const t = model.t.value;
  const binding = useContext(MountedConversation);
  const connection = fact.connection;
  const target = fact.source === "thread_override" && model.data.capabilities.value.includes("thread.settings") && openThreadSettings
    ? () => openThreadSettings("max_tokens")
    : fact.source === "connection" && connection && model.data.capabilities.value.includes("config.edit")
      ? () => model.navigateToSettingFocus({ view: "settings", section: "connections" }, `connections.${connection}.max_tokens`)
      : undefined;
  const limit = fact.sent_max_tokens;
  const limitText = (value: string) => t("convo.outputLimitNotice", { limit: value });
  return <OutputLimitNoticeRow actions={<>{target ? <Button variant="ghost" onClick={target}>{t("convo.outputLimitAction")}</Button> : null}<Button variant="ghost" onClick={() => void model.send(binding, t("convo.continue"))}>{t("convo.continue")}</Button></>}>
    <Icon role="conversation.outputLimit" size="small" /><span>{limit == null ? t("convo.outputLimitNoticeUnknown") : <CompactValue exact={limitText(formatNumber(limit, model.lang.value))} compact={limitText(formatTokens(limit))} />}</span>
  </OutputLimitNoticeRow>;
}

function outputLimitNoticeFacts(live: AttemptOutputLimit | null | undefined, saved?: import("../../../data/src").SavedOutputLimit) {
  const fact = live?.stop ? live : saved?.stop ? saved : undefined;
  return fact ? { stop: true as const, ...(fact.sent_max_tokens !== undefined ? { sent_max_tokens: fact.sent_max_tokens } : {}), ...(fact.source ? { source: fact.source } : {}), ...(fact.connection ? { connection: fact.connection } : {}) } : undefined;
}

function renderOwnSend(model: AppModel, message: import("../../../ui-core/src/model").OwnSend | Extract<import("../../../ui-core/src/own-send-presentation").PositionedOwnSendRow, { kind: "live" }>, openThreadSettings?: OpenThreadSettings) {
  if ("item" in message) {
    const fact = outputLimitNoticeFacts(message.outputLimit);
    return fact ? <OutputLimitNotice model={model} fact={fact} openThreadSettings={openThreadSettings} /> : null;
  }
  const t = model.t.value;
  const caption = message.state === "refused" ? "composer.pending.failed" : message.state === "unconfirmed" ? "composer.pending.unconfirmed"
    : message.state === "sending" ? "composer.pending.sending" : "composer.pending.waiting";
  return <aside key={ownSendKey(message)} data-pending-own-message={message.operationId} data-send-state={message.state} data-canonical-queued={message.messageId} tabIndex={-1}>
    <Message bot={false} who={t("convo.you")} text={message.text} at={t(caption)} copyLabel={t("code.copy")} copiedLabel={t("code.copied")}
      notice={message.state === "refused" || message.state === "unconfirmed" ? <OwnSendNotice model={model} record={message} /> : undefined} />
    {message.heldAtAcceptance ? <div class="caption muted"><OwnerDiagnostic t={t} code="held" message={t("diagnostic.heldAtAcceptance")} hint={message.heldAtAcceptance.hint} operationId={message.heldAtAcceptance.operationId} /></div> : null}
    <QueuedCancel model={model} id={message.messageId} />
  </aside>;
}

function OwnSendNotice({ model, record }: { model: AppModel; record: import("../../../ui-core/src/model").OwnSend }) {
  const t = model.t.value;
  const refused = record.state === "refused";
  const detailId = useId();
  const composer = useContext(ConversationComposerFocus);
  const details = refused && record.failure ? sendFailureDetails(t, record.failure, true) : undefined;
  const binding = useContext(MountedConversation);
  const retry = !!binding && model.canResend(record, binding);
  const unavailable = { kind: "unavailable" } as const;
  return <Notice tone={refused ? "bad" : "wait"} actions={<NoticeActions>
    {!refused && <Button variant="warn" onClick={() => void model.checkSendReceipt(record)}>{t("composer.checkReceipt")}</Button>}
    {refused
      ? <Button variant="retry" state={retry ? undefined : unavailable} onClick={() => { if (binding) void model.resend(record, binding); }}>{t("composer.retry")}</Button>
      : retry && <Button variant="warn" onClick={() => { if (binding) void model.resend(record, binding); }}>{t("composer.replayUnconfirmed")}</Button>}
    {refused && record.kind === "plain" && <Button variant="ghost" state={binding && model.canEditSend(record, binding) ? undefined : unavailable} onClick={() => {
      if (binding && model.editSend(record, binding)) composer()?.focus();
    }}>{t("composer.editSend")}</Button>}
    <Button variant="ghost" onClick={() => model.discardSend(record)}>{t("composer.discard")}</Button>
  </NoticeActions>}>
    {details ? <Tooltip label={details} descriptionId={detailId}><span tabIndex={0} aria-describedby={detailId}>{record.failure?.message}</span></Tooltip>
      : refused ? record.failure?.message : t("composer.pending.unconfirmed")}
    {refused && record.failure?.configuration ? <> <ConnectionRecovery model={model} /></> : null}
  </Notice>;
}

export function SavedWindowContent({ binding, model, snapshot, openThreadSettings }: { binding?: ConversationBinding; model: AppModel; snapshot: WindowAcceptedSnapshot; openThreadSettings?: OpenThreadSettings }) {
  const handle = binding?.handle;
  const rows = model.ownSendTail(handle?.threadId);
  const acceptedPlan = snapshot.displayPlan;
  const capability = binding?.longReader.value?.acceptedView.currentCapability;
  if (!acceptedPlan || acceptedPlan.acceptedGeneration !== snapshot.generation || acceptedPlan.revision !== snapshot.revision
    || acceptedPlan.capability !== capability || !(binding?.longReader.value?.acceptedView.isCurrent(snapshot) ?? false))
    return <>{rows.map(row => renderOwnSend(model, row, openThreadSettings))}</>;
  const overflow = handle?.handoffOverflow.value
    ? <div class="caption muted" data-live-overflow="">{model.t.value("convo.handoffLimit")}</div> : null;
  const remaining = new Map(rows.map(row => [row.operationId, row]));
  const tailRows: import("../../../ui-core/src/own-send-presentation").PositionedOwnSendRow[] = [];
  for (const slot of acceptedPlan.localRegion.tailRows) {
    if (slot.kind === "live") tailRows.push(slot);
    else {
      const current = remaining.get(slot.row.operationId);
      if (current) { tailRows.push({ ...slot, row: current }); remaining.delete(current.operationId); }
    }
  }
  for (const entry of acceptedPlan.entries) if (entry.own) remaining.delete(entry.own.operationId);
  for (const row of remaining.values()) tailRows.push({ kind: "own", row, afterSequenceIndex: acceptedPlan.sequence.length - 1 });
  return <MountedConversation.Provider value={binding}><SavedConversationItems model={model} snapshot={snapshot} nodes={snapshot.rows} displayPlan={acceptedPlan}
    localRegion={tailRows.length ? { kind: "unqualified", tailRows, renderRow: row => renderOwnSend(model, row, openThreadSettings) } : undefined}
    openThreadSettings={openThreadSettings} trailing={overflow} /></MountedConversation.Provider>;
}

function useStepDuration(model: AppModel, step: Step | undefined, visible: boolean) {
  const fixed = step?.durationMs;
  const start = fixed === undefined && step?.status === "running" ? parseTime(step.startedAt) : undefined;
  const elapsed = useClockText(visible && start !== undefined ? model.now : undefined,
    now => start === undefined ? undefined : formatDuration(now - start), [visible, start]);
  return fixed === undefined ? elapsed : formatDuration(fixed);
}

const exitText = (s: Step): string | undefined => (typeof s.exitCode === "number" ? `exit ${s.exitCode}` : undefined);

function ConnectionRecovery({ model }: { model: AppModel }) {
  const t = model.t.value;
  return <><a class="nav-link" href={formatRoute({ view: "setup" })}>{t("setup.openConnection")}</a><External href={FIRST_SETUP_GUIDE}>{t("setup.guide")}</External></>;
}

const emptyStatusWork = threadWork({ read: undefined, connected: false, shells: new Map(), shellSummary: "" });

export function ConversationStatus({ model, openWork }: { model: AppModel; openWork?: () => void }) {
  const composer = useContext(ConversationComposerFocus);
  const binding = useContext(MountedConversation);
  const row = binding?.row.value;
  const recovery = binding?.controls.value.recovery;
  const t = model.t.value;
  const stop = recovery?.stop;
  // A confirmation belongs to one recovery Stop: when that Stop leaves or another takes its place, it goes, and a Run
  // that comes back does not bring it back.
  const stopKey = stop ? JSON.stringify([stop.ownerId, stop.runId]) : undefined;
  const [stopTarget, setStopTarget] = useState<RecoveryStopConfirmation>();
  const [stopFor, setStopFor] = useState(stopKey);
  if (stopFor !== stopKey) { setStopFor(stopKey); setStopTarget(undefined); }
  return <>
    <ConversationStatusView t={t} lang={model.lang.value} activity={row?.summary.activity} status={row?.status}
      interruptedByShutdown={row?.summary.latest_run_stop_reason === "app_shutdown"} work={binding?.work.value ?? emptyStatusWork} clock={model.now}
      recovery={recovery && binding ? { reason: recoveryMessage(t, recovery) ?? "",
        actions: recoveryActions(model, binding, recovery, composer, setStopTarget), open: openWork } : undefined} openWork={openWork} />
    {stopTarget && stop && stopFor === stopKey
      ? <RunStopConfirmation model={model} target={stopTarget} close={() => setStopTarget(undefined)} confirm={() => void model.stopRecovery(stopTarget.binding, stopTarget.stop)} /> : null}
  </>;
}

function ConversationHeld({ model, openWork }: { model: AppModel; openWork: () => void }) {
  const composer = useContext(ConversationComposerFocus);
  const binding = useContext(MountedConversation);
  if (!binding) return null;
  const thread = binding.threadId;
  const rows = model.ownSendPendingRows(thread);
  const record = model.attachmentFooterSend(thread);
  const active = [...rows].reverse().find(row => row.state === "sending" || row.state === "accepted");
  return <ConversationHeldView t={model.t.value} lang={model.lang.value} work={binding.work.value} open={openWork}
    retained={rows.flatMap(row => row.state === "refused" || row.state === "unconfirmed" ? [{
      key: ownSendKey(row), record: row, notice: <OwnSendNotice model={model} record={row} />,
    }] : [])}
    send={ownSendRow(record, thread)} active={active}
    ownText={active?.text ?? (record?.state !== "unconfirmed" ? record?.text : undefined)}
    unconfirmedActions={record?.state === "unconfirmed" ? unconfirmedSendActions(model, binding, record, composer) : undefined} />;
}

type RecoveryStopConfirmation = RunStopTarget & { binding: ConversationBinding; stop: RecoveryRunTarget };
type RunStopTarget = { runId: string; opener: HTMLElement | null; report?: FeedbackClaim; binding?: ConversationBinding };

function RunStopConfirmation({ model, target, close, confirm }: { model: AppModel; target: RunStopTarget; close: () => void; confirm: (runId: string) => void }) {
  const t = model.t.value;
  const description = useId();
  // Blocked while the connection is lost, as the schedule removal sheet (#603).
  const block = control(blocked(model.connection.value === "connected" ? undefined : LOST_CONNECTION, t), useContext(ConnectionStatus));
  return <WorkSheet t={t} open role="alertdialog" dismissOnOutside={false}
    footerActions={<Button variant="stop-confirm" reasonSlot {...block} onClick={() => { close(); confirm(target.runId); }}>{t("action.stopEverything")}</Button>}
    title={t("action.stopEverything")} close={{ placement: "footer", focus: "initial", cancel: { label: t("thread.deleteCancel") } }} describedBy={description} onClose={close} getReturnFocusTarget={() => target.opener}>
    <p id={description}>{t("action.stopEverythingDescription")}</p>
  </WorkSheet>;
}

/**
 * The recovery wait's actions in the status row (#631): Retry (a blocked one keeps its reason in the shared Tooltip),
 * Stop, which opens its confirmation from the control the person used, and Change model.
 */
function recoveryActions(model: AppModel, binding: ConversationBinding, recovery: NonNullable<AppModel["recovery"]["value"]>, composer: () => HTMLElement | null, requestStop: (target: RecoveryStopConfirmation) => void): RowActions {
  const t = model.t.value;
  const { retry, stop, changeModel } = recovery;
  const list: RowAction[] = [
    "target" in retry ? { key: "retry", label: t("action.retry"), icon: "action.retry", variant: "retry", run: () => void model.retryRecovery(binding, retry.target) }
      : { key: "retry", label: t("action.retry"), icon: "action.retry", variant: "retry", run: () => {}, state: { kind: "unavailable" }, reason: t(retry.reason) },
    ...(stop ? [{ key: "stop", label: t("action.stop"), icon: "action.stop" as const, variant: "stop" as const, run: (opener: HTMLElement | null) => requestStop({ runId: stop.runId, opener, binding, stop }) }] : []),
    ...(changeModel ? [{ key: "changeModel", label: t("recovery.changeModel"), icon: "panel.threadSettings" as const, variant: "ghost" as const, run: () => model.changeRecoveryModel(binding, changeModel) }] : []),
  ];
  return { list, menuLabel: t("nav.more"), focusAfterMenu: composer };
}

/** A saved `tool_result` node's text as output: the existing on-request body read, no new RPC. */
function useSavedResultOutput(model: AppModel, nodeId: string | undefined): OutputState | undefined {
  const binding = useContext(MountedConversation);
  const bodies = binding?.longReader.value?.bodies;
  useLayoutEffect(() => nodeId ? bodies?.pin(HistoryBodies.key(nodeId)) : undefined, [bodies, nodeId]);
  useEffect(() => { if (nodeId) void binding?.loadBody(nodeId); }, [binding, nodeId]);
  const body = nodeId ? bodies?.get(nodeId) : undefined;
  if (!nodeId) return undefined;
  return { text: body?.text ?? "", loading: !body || body.loading, error: body?.error };
}

/** `savedResult`: the output is that saved `tool_result` node (a delegated agent's tool), not shell output. */
type OutputProps = { model: AppModel; binding?: ConversationBinding; id: string; command: string; complete: boolean; boxed?: boolean; savedResult?: string };

function useOutputBody({ model, binding, id, command, complete, savedResult }: OutputProps, inline = false) {
  const [raw, setRaw] = useState(false);
  const [wrap, setWrap] = useState(() => typeof matchMedia === "function" ? matchMedia("(max-width: 899px)").matches : true);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia("(max-width: 899px)");
    const update = () => setWrap(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const output = useMemo(() => computed(() => binding?.shellActivity.outputs.value.get(id)), [binding, id]);
  const saved = useSavedResultOutput(model, savedResult);
  // The one source branch: a shell's read output, or a delegated tool's saved result.
  const out = savedResult ? saved : output.value;
  const formatted = useMemo(() => !out || out.expired || out.error ? undefined : renderOutput({
    command, text: out.text, complete: complete && !out.loading,
  }), [command, out?.text, complete, out?.loading, out?.error, out?.expired]);
  const stderr = inline && !out?.expired ? out?.stderr : undefined;
  const projection = useMemo(() => out && stderr ? projectStderrLines(out.text, stderr, formatted) : undefined,
    [out?.text, stderr, formatted]);
  const lines = projection?.lines ?? formatted?.lines;
  const loading = !out || (out.loading && out.text === "");
  const available = !!out?.text && !out.expired;
  return { out, available, wrap, setWrap, raw, setRaw, lines, loading, stderrCount: projection?.stderrCount ?? 0 };
}

/** The one pending treatment for a detail slot pulled on open (output, full command), replaced in place by its result. */
function ReadPending({ label }: { label: string }) {
  return <div class="log muted">{label}</div>;
}

function OutputBody({ model, out, wrap, raw, lines, boxed }: Pick<ReturnType<typeof useOutputBody>, "out" | "wrap" | "raw" | "lines"> & { model: AppModel; boxed?: boolean }) {
  const t = model.t.value;
  const loading = !out || (out.loading && out.text === "");
  const available = !!out?.text && !out.expired;
  return loading ? <ReadPending label={t("details.outputLoading")} />
    : out.expired ? <div class="output-reclaimed muted caption" role="note">{t("output.expired")}</div>
    : out.error && !available ? <div class="log muted">{typeof out.error === "string" ? t("refusal.read") : refusalWords(t, "read", out.error)}</div>
    : <>
      <div class={`output-log${wrap ? " output-wrapped" : ""}`}>{lines && !raw ? <OutputLines lines={lines} boxed={boxed ?? false} /> : <LogBlock text={out.text || t("details.outputEmpty")} boxed={boxed ?? false} />}</div>
      {out.error ? <div class="caption muted">{typeof out.error === "string" ? t("refusal.read") : refusalWords(t, "read", out.error)}</div> : null}
    </>;
}

function OutputActions({ model, text, available, wrap, setWrap, raw, setRaw, lines, title, onDetails }: {
  model: AppModel; text: string; available: boolean; wrap: boolean; setWrap: (update: (value: boolean) => boolean) => void;
  raw: boolean; setRaw: (update: (value: boolean) => boolean) => void; lines?: readonly OutputLine[];
  title?: ComponentChildren; onDetails?: (opener: HTMLButtonElement) => void;
}) {
  const t = model.t.value;
  return <div class={`output-actions${title || onDetails ? " output-header" : ""}`}>
    {title ? <span class="output-heading">{title}</span> : null}
    <IconButton glyph="output.wrap" label={t("output.wrapLines")} tooltip={t(wrap ? "output.wrapOn" : "output.wrapOff")} aria-pressed={wrap} reason={!available ? t("output.noActionText") : undefined} onClick={() => setWrap(value => !value)} />
    <CopyButton text={available ? text : ""} label={t("output.copyOutput")} emptyReason={t("output.noActionText")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} />
    {available && lines ? <IconButton glyph="output.format" label={t("output.formatted")} tooltip={t(raw ? "output.formattedOff" : "output.formattedOn")} aria-pressed={!raw} onClick={() => setRaw(value => !value)} /> : null}
    {onDetails ? <IconButton glyph="output.openDetails" label={t("output.openDetails")} onClick={event => onDetails(event.currentTarget)} /> : null}
  </div>;
}

export const Output = memo(function Output(props: OutputProps) {
  const { out, available, wrap, setWrap, raw, setRaw, lines, loading } = useOutputBody(props);
  const body = <OutputBody model={props.model} out={out} wrap={wrap} raw={raw} lines={lines} boxed={props.boxed} />;
  if (!out || loading || out.expired || (out.error && !out.text)) return body;
  return <>
    <OutputActions model={props.model} text={out.text} available={available} wrap={wrap} setWrap={setWrap} raw={raw} setRaw={setRaw} lines={lines} />
    {body}
  </>;
});

const InlineShellOutput = memo(function InlineShellOutput({ onDetails, ...props }: OutputProps & { onDetails?: (opener: HTMLButtonElement) => void }) {
  const { out, available, wrap, setWrap, raw, setRaw, lines, loading, stderrCount } = useOutputBody(props, true);
  const text = available ? out?.text ?? "" : "";
  const count = useMemo(() => text ? (text.match(/\n/g)?.length ?? 0) + (text.endsWith("\n") ? 0 : 1) : 0, [text]);
  if (out && !loading && !available && !out.expired && !out.error) return null;
  const number = new Intl.NumberFormat(props.model.lang.value);
  const title = !available ? props.model.t.value("details.output") : count === 1 ? props.model.t.value("output.line") : props.model.t.value("output.lines", { n: number.format(count) });
  const stderrLabel = stderrCount > 0 ? props.model.t.value("output.stderrLines", { n: number.format(stderrCount) }) : undefined;
  return <div class="shell-step-output">
    <OutputActions model={props.model} text={text} available={available} wrap={wrap} setWrap={setWrap} raw={raw} setRaw={setRaw} lines={lines} title={<>{title}{stderrLabel ? <span> ({stderrLabel})</span> : null}</>} onDetails={onDetails} />
    <OutputBody model={props.model} out={out} wrap={wrap} raw={raw} lines={lines} boxed={props.boxed} />
  </div>;
});

const OUTPUT_OVERSCAN = 24;
const OUTPUT_WINDOW_THRESHOLD = 128;
export function outputLineRange(total: number, start: number, count: number): { first: number; last: number } {
  const first = Math.max(0, Math.min(total, start));
  return { first, last: Math.min(total, first + Math.max(0, count)) };
}

export function OutputLines({ lines, boxed }: { lines: readonly OutputLine[]; boxed: boolean }) {
  const pre = useRef<HTMLPreElement>(null);
  const [range, setRange] = useState({ first: 0, last: OUTPUT_WINDOW_THRESHOLD });
  const windowed = lines.length > OUTPUT_WINDOW_THRESHOLD;
  useLayoutEffect(() => {
    if (!windowed) { setRange({ first: 0, last: lines.length }); return; }
    const element = pre.current;
    if (!element) return;
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight) || element.firstElementChild?.getBoundingClientRect().height || 1;
    const visible = Math.ceil(element.clientHeight / lineHeight);
    const first = Math.max(0, Math.floor(element.scrollTop / lineHeight) - OUTPUT_OVERSCAN);
    setRange(outputLineRange(lines.length, first, visible + OUTPUT_OVERSCAN * 2));
  }, [lines.length, windowed]);
  const first = windowed ? range.first : 0;
  const last = windowed ? Math.min(lines.length, range.last) : lines.length;
  return <pre ref={pre} class={boxed ? "log boxed output-window" : "log output-window"} tabIndex={0} onScroll={event => {
    if (!windowed) return;
    const element = event.currentTarget;
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight) || 1;
    const visible = Math.ceil(element.clientHeight / lineHeight);
    const start = Math.max(0, Math.floor(element.scrollTop / lineHeight) - OUTPUT_OVERSCAN);
    setRange(outputLineRange(lines.length, start, visible + OUTPUT_OVERSCAN * 2));
  }}>{first > 0 ? "\n".repeat(first) : null}{lines.slice(first, last).map((line, index) => <span key={first + index} class={`output-${line.kind}`} data-stream={line.stderr ? "stderr" : undefined}>{line.stderr ? <span class="output-stream-label">stderr</span> : null}{line.text}{first + index < lines.length - 1 ? "\n" : ""}</span>)}{last < lines.length ? "\n".repeat(lines.length - last) : null}</pre>;
}

const OpenPhonePanelIfHidden = createContext<(() => void) | undefined>(undefined);
/** Runs an inspector action of the pane it came from, only once that pane's Thread is the current one. */
const FromPane = createContext<(open: () => void) => void>(open => open());
const RequestShellStop = createContext<(target: ShellStopTarget) => void>(() => {});
const PanelFailure = createContext<ClaimPanelFailure | undefined>(undefined);

export function StepView({ model, binding, step, display, readOnly = false, openPolicy = CANONICAL_CASES.toolCall.openPolicy }: { model: AppModel; binding?: ConversationBinding; step: Step; display: WorkElementDisplay; readOnly?: boolean; openPolicy?: CanonicalCase["openPolicy"] | "open" }) {
  const openPhonePanelIfHidden = useContext(OpenPhonePanelIfHidden);
  const fromPane = useContext(FromPane);
  const t = model.t.value;

  const choice = binding?.toolStepChoices.value.get(step.executionId);
  const open = !readOnly && (choice ?? (openPolicy !== "closed"));
  useEffect(() => {
    // A delegated tool's output is its saved result, read on open by the output view.
    if (!open || step.savedResult || (display.detailPolicy!=="actual-safe-typed"&&display.detailPolicy!=="existing-shell-output")) return;
    return binding?.shellActivity.watchOutput(step.executionId);
  }, [binding, open, step.executionId, step.savedResult, display.detailPolicy]);
  const readable = display.detailPolicy === "actual-safe-typed" || display.detailPolicy === "existing-shell-output";
  const threadContext = binding?.context;
  const epoch = binding?.handle.liveEpochSignal.value;
  // A shell's full command comes from shell.get; a delegated call's from Core's display outline of its saved call.
  const needCommand = step.commandTruncated || !step.command;
  const callNode = step.savedCall?.nodeId, callId = step.savedCall?.callId;
  const owner = useMemo(() => ({ cancel: new Cancel(), read: undefined as Promise<string | undefined> | undefined, command: undefined as string | undefined }),
    [model, binding, threadContext, epoch, step.executionId, callNode, callId]);
  const [commandSettled, setCommandSettled] = useState<typeof owner>();
  useLayoutEffect(() => () => owner.cancel.cancel(), [owner]);
  const fullCommand = owner.command;
  const settled = commandSettled === owner || fullCommand !== undefined;
  const readCommand = () => {
    if (!binding || !threadContext || !readable || owner.cancel.cancelled) return undefined;
    if (owner.command !== undefined) return owner.command;
    if (!owner.read) {
      const current = binding.capture(() => !owner.cancel.cancelled);
      const read = callNode && callId
        ? model.ops.savedCallCommand(threadContext, callNode, callId, { cancel: owner.cancel })
        : model.ops.shellCommand(threadContext, step.executionId, { cancel: owner.cancel });
      owner.read = read.then(out => {
        owner.read = undefined;
        if (!current()) return undefined;
        if (out.ok) owner.command = out.value;
        return owner.command;
      });
    }
    return owner.read;
  };
  useLayoutEffect(() => {
    if (!binding || !open || !needCommand || !readable || !threadContext || owner.command !== undefined) return;
    setCommandSettled(undefined);
    let wanted = true;
    const current = binding.capture(() => wanted && !owner.cancel.cancelled);
    void Promise.resolve(readCommand()).then(() => {
      if (current()) setCommandSettled(owner);
    });
    return () => { wanted = false; };
  }, [owner, open, needCommand, readable]);
  // History links carry no exit code; the shell.list fact merged into the step does.
  const merged:WorkElementDisplay=display.state&&display.state.source==="wire"&&step.exitCode!==undefined&&step.status!==undefined?{...display,state:{...display.state,executionStatus:step.status,exitCode:step.exitCode}}:display;
  const formatted=formatWorkElementDisplay(merged, t);
  const shell = readOnly ? undefined : binding?.shellActivity.shells.value.get(step.executionId);
  const execution = (title: string) => ({ t, clock: open ? model.now : undefined, facts: {
    title, command: open || title === step.command ? undefined : step.command,
    commandExcerptTruncated: !open && title !== step.command && step.commandExcerptTruncated, icon: formatted.iconRole, status: step.status ?? formatted.executionStatus,
    placement: shell?.foreground === undefined ? undefined : shell.foreground ? "foreground" as const : "background" as const,
    time: step.durationMs !== undefined ? { kind: "duration" as const, ms: step.durationMs }
      : step.status === "running" && step.startedAt ? { kind: "elapsed" as const, start: step.startedAt } : undefined,
  } });
  const hasDetail = !readOnly && readable;
  const elapsed = useStepDuration(model, step, open && hasDetail);
  if(!hasDetail)return <HistoryWork execution={execution(formatted.contentLabel)} display={formatted} anchorKey={step.executionId} detailPolicy={readable ? "unavailable" : display.detailPolicy}/>;
  const command = fullCommand ?? step.command;
  // The full command fills its slot in place; the excerpt and its note show only once the read has failed.
  const commandPending = needCommand && readable && !!threadContext && !settled;
  const summary = [step.description, formatted.contentLabel].find(candidate => candidate?.trim() && candidate.trim() !== step.command.trim() && (!open || candidate.trim() !== command.trim()))?.trim() ?? step.toolName ?? t("output.shellSummary");
  const duration = elapsed && step.status === "running" ? t("output.durationSoFar", { duration: elapsed }) : elapsed;
  return <HistoryWork toolBubble={{ commandLifetime: owner, command: visible => needCommand ? readCommand() ?? Promise.resolve(undefined) : visible }} execution={execution(summary)} display={{...formatted, contentLabel: summary, visibleContext: []}} anchorKey={step.executionId} detailPolicy={display.detailPolicy} open={open} onToggle={next => {
    if (binding && next !== open) binding.toolStepChoices.value = new Map(binding.toolStepChoices.peek()).set(step.executionId, next);
  }}>
    {open ? <div class="shell-step-content">
      {commandPending ? <div class="shell-step-command"><ReadPending label={t("details.commandLoading")} /></div>
        : command ? <div class="shell-step-command"><code>{command}</code>{!step.commandTruncated || fullCommand ? <CopyButton text={command} label={t("output.copyCommand")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} /> : null}</div> : null}
      {!commandPending && step.commandTruncated && !fullCommand ? <p class="muted caption">{t("output.commandExcerpt")}</p> : null}
      <div class="shell-step-facts">
        {step.status ? <StatusMark shell status={step.status} label={activityStatusLabel(t, step.status)} /> : null}
        {typeof step.exitCode === "number" ? <span class="mono">{t("details.exit")} {step.exitCode}</span> : null}
        {duration ? <span class="mono" aria-label={`${t("details.duration")}: ${duration}`}>{duration}</span> : null}
        {step.cwd ? <span class="mono" aria-label={`${t("details.directory")}: ${step.cwd}`}>{step.cwd}</span> : null}
      </div>
      <InlineShellOutput model={model} binding={binding} id={step.executionId} savedResult={step.savedResult} command={command} complete={step.status === "completed" || step.status === "failed" || step.state === "exited" || step.savedResult !== undefined} boxed onDetails={step.savedResult ? undefined : opener => {
        fromPane(() => {
          model.openInPanel({ kind: "step", id: step.executionId }, panelFocusReturn(opener), true);
          openPhonePanelIfHidden?.();
        });
      }} />
    </div> : <span hidden />}
  </HistoryWork>;
}

function allProseNode(node: HistoryItem): boolean {
  return node.items !== null && node.items !== undefined && node.items.length > 0 && node.items.every(item => item.kind === "text");
}

function useDisplayedBody(enabled: boolean, nodeId: string, identity?: string) {
  const binding = useContext(MountedConversation);
  const bodies = enabled ? binding?.longReader.value?.bodies : undefined;
  useLayoutEffect(() => bodies?.pin(HistoryBodies.key(nodeId, identity)), [bodies, nodeId, identity]);
  return bodies?.get(nodeId, identity);
}

function completeBody(body: ReturnType<typeof useDisplayedBody>): boolean {
  return body?.text !== undefined && body.continuation === undefined && !body.loading && body.error === undefined;
}

function BodyReadMessage({model,node,displayText}:{model:AppModel;node:HistoryItem;displayText:string|undefined}) {
  const nodeAuthoritative = allProseNode(node);
  const itemIdentity = nodeAuthoritative ? undefined : node.items?.find(item => item.kind === "text")?.item_identity;
  const body = useDisplayedBody(true, node.node_id!, itemIdentity);
  const t = model.t.value;
  const at = useClockText(model.localDate, date => formatClock(node.provenance?.created_at, false, date, model.lang.value), [node.provenance?.created_at, model.lang.value]);
  const speaker = speakerOf(node);
  const sender = speakerDisplay(speaker, model);
  return <ConversationFileLinks model={model} node={node}><Message bot={speaker.kind === "shellboy"} who={sender.header ? { ...sender.header, role: t("convo.modelSender") } : sender.label} at={at} text={body?.text ?? displayText ?? ""} copyMessage={(node.items === null || nodeAuthoritative) && completeBody(body) ? t("convo.copyMessage") : undefined} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")}>
    <MessageRelation model={model} id={node.node_id!} provenance={statedRelation(node)} />
    {sender.claim ? <div class="caption">{sender.claim}</div> : null}
    <BodyReadButton model={model} nodeId={node.node_id!} itemIdentity={itemIdentity} typedNode={nodeAuthoritative} unavailable={!nodeAuthoritative && node.items !== null} />
  </Message></ConversationFileLinks>;
}

function BodyReadButton({model,nodeId,itemIdentity,typedNode,unavailable}:{model:AppModel;nodeId:string;itemIdentity?:string;typedNode?:boolean;unavailable?:boolean}) {
  const binding = useContext(MountedConversation);
  const body=binding?.bodyState(nodeId,itemIdentity);
  if (unavailable) return <span class="muted caption" data-body-unavailable="">{model.t.value("work.textUnavailable")}</span>;
  return <Button variant="ghost" state={body?.loading && body.asked ? running(model.t.value("convo.loadingBody")) : undefined} onClick={() => void binding?.loadBody(nodeId, typedNode ? { kind: "typed", identity: undefined } : itemIdentity === undefined ? undefined : { kind: "typed", identity: itemIdentity })}>{model.t.value("convo.fullMessage")}</Button>;
}

function speakerDisplay(speaker: Speaker, model: AppModel) {
  const t = model.t.value;
  const title = speaker.kind === "model" ? model.senderTitles.display(speaker.threadId, t) : undefined;
  return renderSpeakerFacts(speaker, title, t);
}

type CaptionProvenance = NonNullable<HistoryItem["provenance"]>["message"];

function MessageRelation({ model, id, provenance }: { model: AppModel; id: string; provenance?: CaptionProvenance }) {
  const binding = useContext(MountedConversation);
  const relationship = messageRelationship(binding ? model.receivedAsk(binding, id, provenance) : provenance, id);
  const t = model.t.value;
  if (relationship.kind === "reply") return <div class="caption" data-message-relation="reply">{t("convo.relationReply")} <code>{relationship.requestId}</code></div>;
  if (relationship.kind !== "request") return null;
  return <div class="caption" data-message-relation="request">
    {t("convo.relationRequest")}{relationship.state !== undefined ? <span>: {t(`convo.relation.${relationship.state}`)}</span> : null}
    {relationship.replyId ? <ReplyBody key={relationship.replyId} model={model} id={relationship.replyId} /> : null}
  </div>;
}

function useExactBody(model: AppModel, id: string | undefined) {
  const binding = useContext(MountedConversation);
  const handle = binding?.handle;
  const epoch = handle?.liveEpochSignal.value;
  const reader = binding?.longReader.value;
  const bodies = useMemo(() => new HistoryBodies(model.retainedBodies), [model, id, handle, epoch, reader]);
  useEffect(() => {
    if (!id || !handle) return;
    const unpin = bodies.pin(HistoryBodies.key(id));
    void binding?.loadBody(id, undefined, bodies);
    return () => { bodies.dispose(); unpin(); };
  }, [binding, id, bodies, handle]);
  return id === undefined ? undefined : bodies.get(id);
}

function ReplyBody({ model, id }: { model: AppModel; id: string }) {
  const t = model.t.value;
  const [open, setOpen] = useState(false);
  const body = useExactBody(model, open ? id : undefined);
  return <Disclosure touchTarget onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t("convo.viewReply")}</summary>
    {body?.text !== undefined ? <Markdown text={body.text} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} /> : null}
    {open && (!body || body.loading) ? <span role="status">{t("convo.loadingBody")}</span> : null}
    {body?.error ? <span role="status">{t("convo.replyUnavailable")}</span> : null}
  </Disclosure>;
}

function ProjectedMessage({ model, readOnly = false, reserveActionLane, markRowKey, node, row, authorizedText, wholeMessage, provenance, bodyPartial, bodyUnavailable, nodeAuthoritative }: { readOnly?: boolean; reserveActionLane?: boolean; markRowKey: string; node: HistoryItem; provenance?: CaptionProvenance; model: AppModel; row: Extract<ConversationRow, {type:"message"}>; authorizedText: string; wholeMessage?: "inline" | "read"; bodyPartial?: boolean; bodyUnavailable?: boolean; nodeAuthoritative?: boolean }) {
  const t = model.t.value;
  const at = useClockText(model.localDate, date => formatClock(row.at, false, date, model.lang.value), [row.at, model.lang.value]);
  const mounted = useContext(MountedConversation);
  const binding = readOnly ? undefined : mounted;
  const threadId = binding?.threadId;
  const found = readOnly ? undefined : binding?.rowMarks.value.get(markRowKey);
  const mark = found && threadId !== undefined ? <BranchMark href={formatRoute({ view: "branches", threadId, nodeId: found.nodeId })} label={found.branches === 1 ? t("branches.markOne") : t("branches.mark", { n: found.branches })} /> : null;
  const senderDisplay = readOnly ? renderSpeakerFacts(row.speaker, undefined, t) : speakerDisplay(row.speaker, model);
  const header = senderDisplay.header ? {...senderDisplay.header,role:t("convo.modelSender")} : senderDisplay.label;
  const body = useDisplayedBody(!readOnly, row.id, row.itemIdentity);
  if (readOnly) return <SavedMessageView reserveActionLane={reserveActionLane} t={t} threadId={undefined} nodeId={row.id} bot={row.speaker.kind === "shellboy"} who={header} at={at} text={authorizedText} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} />;
  const renderedText = body?.text ?? authorizedText;
  const answer = node[givenAnswerFact];
  const hasCompleteRead = completeBody(body);
  const canCopy = wholeMessage !== undefined && (hasCompleteRead || body?.text === undefined && wholeMessage === "inline");
  const needsFullRead = wholeMessage === "read" && !hasCompleteRead;
  const canOffer = canCopy && (node.kind === "assistant" || node.kind === "assistant_response");
  const offerAction = binding && (model.homeTrial || model.shortcuts) && canOffer ? (offer: HomeOffer) =>
    (offer.kind === "keys" ? model.shortcuts : model.homeTrial) && <TryHomeOffer model={model} binding={binding} rowKey={markRowKey} offer={offer} /> : undefined;

  return (
    <ConversationFileLinks model={model} node={node}><SavedMessageView answer={answer?.kind === "words" ? answer.words : undefined} t={t} threadId={threadId} nodeId={row.id} mark={mark} offerAction={offerAction} bot={row.speaker.kind === "shellboy"} who={header} at={at} text={renderedText} copyMessage={canCopy ? t("convo.copyMessage") : undefined} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")}>
      <MessageRelation model={model} id={row.id} provenance={provenance} />
      {row.speaker.kind === "model" ? <div class="caption sender-fact">
        {senderDisplay.claim ? <div>{senderDisplay.claim}</div> : null}
      </div> : senderDisplay.claim ? <div class="caption">{senderDisplay.claim}</div> : null}
      {(needsFullRead || !nodeAuthoritative && (row.truncated || bodyPartial) && body?.text === undefined) ? (
        <span class="more">
          {bodyUnavailable ? <span class="muted caption" data-body-unavailable="">{t("work.textUnavailable")}</span> : <Button variant="ghost" state={body?.loading && body.asked ? running(t("convo.loadingBody")) : undefined} onClick={() => void binding?.loadBody(row.id, nodeAuthoritative ? { kind: "typed", identity: undefined } : row.itemIdentity === undefined ? undefined : { kind: "typed", identity: row.itemIdentity })}>
            {t("convo.fullMessage")}
          </Button>}
          {body?.error ? <span class="muted caption">{body.error}</span> : null}
        </span>
      ) : null}
    </SavedMessageView></ConversationFileLinks>
  );
}

function TryHomeOffer({ model, binding, rowKey, offer }: { model: AppModel; binding: ConversationBinding; rowKey: string; offer: HomeOffer }) {
  const trial = model.homeTrial;
  const keys = offer.kind === "keys" ? model.shortcuts : undefined;
  const key = JSON.stringify([rowKey, offer.slug, offer.digest]);
  const feedback = trial?.feedback.value, keysOffer = keys?.offer.value;
  const state = keys ? keysOffer?.key === key ? keysOffer.reading ? "reading" : "unavailable" : undefined
    : feedback?.attempt.binding === binding && feedback.attempt.key === key ? feedback.state : undefined;
  const t = model.t.value;
  const connected = model.connection.value === "connected";
  const label = t(keys ? "shortcuts.try" : "home.try");
  return <ActionRow><Button variant="ghost" aria-label={`${label}: ${offer.label}`} state={!connected ? { kind: "unavailable", by: CONNECTION_STATUS_ID }
    : state === "reading" ? running(t("common.loading")) : undefined} onClick={event => {
    const opener = event.currentTarget;
    const restore = () => model.scheduler.frame(() => {
      if (opener.isConnected && model.binding.peek() === binding) opener.focus({ preventScroll: true });
    });
    if (keys) { if (model.binding.peek() === binding) void keys.try(key, offer, binding.threadId, restore); }
    else void trial?.try(binding, key, offer, restore);
  }}>{label}</Button>{state && state !== "reading" ? <Notice tone="bad">{t(
    keys ? "shortcuts.readFailed" : state === "invalid_digest" ? "home.offerChanged" : state === "missing" ? "home.offerMissing" : "home.offerUnavailable")}</Notice> : null}</ActionRow>;
}

type AttachmentRemoval = { id: string; name: string; image: boolean; managed: boolean; thread: string; instance: string; opener: HTMLElement };

function useAttachmentRemoval(model: AppModel, live: boolean) {
  const attachmentHeading = useRef<HTMLHeadingElement>(null);
  const committedRemoval = useRef<string>();
  const owner = ownerScope(model.data);
  const instance = scopeInfo(owner)?.instance_id;
  const binding = useContext(MountedConversation);
  const thread = binding?.threadId;
  // Removal is placed by its row: over a lost connection it stays, blocked by the status bar's status (#603).
  const managed = live && !!thread && model.data.coreManagement.value;
  const lost = model.connection.value !== "connected" || !instance;
  const allowed = managed && !lost;
  const [selection, select] = useState<AttachmentRemoval>();
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<{ instance: string; thread: string; error: import("../../../data/src").OpError }>();
  const description = useId();
  const { data, ops } = model;
  const target = selection && selection.thread === thread && selection.instance === instance && allowed ? selection : undefined;
  async function remove() {
    if (!target || pending) return;
    const current = binding?.capture(() => peekOwnerInfo(data)?.instance_id === target.instance && binding.threadId === target.thread);
    if (!current?.()) return;
    committedRemoval.current = target.id;
    setPending(true); setRefusal(undefined);
    const out = await ops.attachmentRemove(target.thread, target.id, { selectedInstance: target.instance, canSend: current, onSent() {} });
    if (!out.ok) committedRemoval.current = undefined;
    // The sheet may have closed, or another removal opened, meanwhile: only this removal's own sheet closes (Studio 635).
    setPending(false); select(open => open === target ? undefined : open);
    if (!out.ok && current()) setRefusal({ instance: target.instance, thread: target.thread, error: out.error });
    // The existing Thread watch publishes the updated attachment selection.
  }
  const controls = managed && thread ? { attachmentHeading, instance, thread, pending, lost,
    request: (target: AttachmentRemoval) => { committedRemoval.current = undefined; select(target); },
  } : undefined;
  const overlay = { model, live, refusal, thread, instance, target, pending, description, committedRemoval, attachmentHeading, cancel: () => select(undefined), remove };
  return { controls, attachmentHeading, overlay };
}

/** The removal confirmation and refusal, rendered from useAttachmentRemoval's data. */
function AttachmentRemovalOverlay({ model, live, refusal, thread, instance, target, pending, description, committedRemoval, attachmentHeading, cancel, remove }: ReturnType<typeof useAttachmentRemoval>["overlay"]) {
  const t = model.t.value;
  return <>
      {live && refusal && refusal.thread === thread && refusal.instance === instance && <Notice tone="bad">{refusalWords(t, "attachment.remove", refusal.error)} <ReadDiagnostic t={t} error={refusal.error} /></Notice>}
      {target && <WorkSheet t={t} open committedReturn role="alertdialog" title={t("attachment.removeNamed", { name: target.name })}
        dismissOnOutside={false} describedBy={description}
        close={{ placement: "compact-footer", focus: "initial",
          cancel: { label: t("thread.deleteCancel"), state: pending && committedRemoval.current === target.id ? running(t(ACTION_PENDING)) : undefined } }}
        onClose={cancel} getReturnFocusTarget={() => {
          if (committedRemoval.current !== target.id && target.opener.isConnected) return target.opener;
          return attachmentHeading.current?.closest("section")?.querySelector<HTMLElement>(`[data-panel-row-id="${CSS.escape(target.id)}"] [data-panel-row-trigger]`) ?? attachmentHeading.current;
        }}
        footerActions={<Button variant="stop-confirm" state={pending ? running(t(ACTION_PENDING)) : undefined} onClick={() => void remove()}>{t("attachment.remove")}</Button>}>
        <p id={description}>{t(target.image ? "attachment.removeImage" : "attachment.removeFile")}{!target.managed && <> {t("attachment.pathKept")}</>}</p>
      </WorkSheet>}
  </>;
}

type AttachmentListControls = NonNullable<ReturnType<typeof useAttachmentRemoval>["controls"]>;

function usePossessionSections({ model, platform, attachments, artifacts, live, publication, context, removal, attachmentHeading }: { context: ThreadContext; removal?: AttachmentListControls; attachmentHeading?: Ref<HTMLHeadingElement>; model?: AppModel; attachments?: AttachmentSection; artifacts?: ArtifactObservation; live: boolean; publication?: NonNullable<NonNullable<InspectorRuntimeValue["publication"]>["thread"]["outputs"]>; platform: ReturnType<typeof useArtifactReveal> }) {
  const page = publication?.attachments?.page;
  const state = page && admitsInspectorPage(page, context) ? page : { items: [], loading: true, cursor: undefined };
  const artifactRows = useArtifactListRows(model, platform, publication?.artifacts?.page,
    live && model ? (id, opener) => model.openInPanel({ kind: "artifact", id }, panelFocusReturn(opener), true) : undefined);
  if (!model || !attachments || !artifacts) return null;
  const t = model.t.value;
  const { instance, thread, pending } = removal ?? {};
  const artifactsSection = publication?.artifacts ? artifactListSection({ view: { t, page: publication.artifacts.page,
    disconnected: model.connection.value !== "connected", language: model.lang.value }, rows: artifactRows, onMore: () => void artifacts.list.more(), onRetry: () => void artifacts.list.refresh() }) : undefined;
  const rows = state.items.map((row): ListRowSpec => {
    const name = row.path.split(/[\\/]/).filter(Boolean).at(-1) ?? row.path;
    return { family: "list", id: row.attachment_id, title: name, mark: { kind: "icon", icon: "panel.attachment" }, line2: { left: { kind: "path", path: row.path } },
      selected: model.panelOpener.value.outputs?.id === row.attachment_id,
      control: removal && row.selected && thread && row.thread_id === thread ? { kind: "icon", icon: "action.delete", label: t("attachment.removeNamed", { name }),
        block: removal.lost ? blocked(LOST_CONNECTION, t) : pending ? { kind: "running", words: t(ACTION_PENDING) } : undefined,
        run: opener => { if (!opener || !instance || removal.lost) return; removal.request({ id: row.attachment_id, name, image: row.kind === "image", managed: row.managed, thread, instance, opener }); } } : undefined,
      target: live ? { kind: "open", open: opener => model.openInPanel({ kind: "attachment", id: row.attachment_id }, panelFocusReturn(opener), true) } : { kind: "none" },
    };
  });
  return [artifactsSection, publication?.attachments ? attachmentListSection({ t, state, rows,
    disconnected: model.connection.value !== "connected", headingRef: attachmentHeading, onMore: () => attachments.more(), onRetry: () => attachments.refresh() }) : undefined]
    .filter((section): section is InspectorSection => section !== undefined);
}

export function AttachmentListView(props: Parameters<typeof attachmentListSection>[0]) {
  return <TypedSection {...attachmentListSection(props)} />;
}

function attachmentListSection({ t, state, disconnected, headingRef, rows = [], onMore, onRetry }: {
  t: AppModel["t"]["value"]; state: AppModel["attachmentSection"]["state"]["value"]; disconnected: boolean;
  headingRef?: Ref<HTMLHeadingElement>; rows?: readonly ListRowSpec[]; onMore?(): void; onRetry?(): void;
}): InspectorSection {
  const display = panelPageState(state, disconnected);
  const more: ContinuationSpec | undefined = state.cursor !== undefined && onMore ? { hidden: "unknown", blocked: pageContinuationBlock(state), pending: state.loadingMore, open: onMore } : undefined;
  return { t, subject: "attachments", spec: { title: t("panel.attachments"), count: countFact(countFromCut(state, state.items.length)),
    failureSubject: t("panel.attachments"), state: display, retry: sectionRetry(onRetry, disconnected, state.loading || state.refreshing), rows, headingRef, more } };
}

function panelCancel(model: AppModel, id: string, target: "pending" | "reply" = "pending") {
  const action = { kind: "cancel", target } as const;
  const decision = model.panelAction(id, action);
  const reason = "reason" in decision ? decision.reason : undefined;
  return { key: "cancel", icon: "action.cancel" as const, label: model.t.value("work.cancel"), blockedKey: reason, block: blocked(reason, model.t.value),
    run: () => { void model.runPanelOperation(id, action); },
  };
}

/** A panel action's button; a menu entry takes the same action with its words (#603). */
function PanelActionButton({ action }: { action: ReturnType<typeof panelCancel> }) {
  return <Button variant="ghost" reasonSlot {...control(action.block, useContext(ConnectionStatus))} onClick={action.run}>{action.label}</Button>;
}

type PanelOperation = NonNullable<ReturnType<AppModel["panelOperations"]["value"]["get"]>>;

function operationError(t: AppModel["t"]["value"], state: PanelOperation | undefined) {
  if (!state || state.disposition === "pending") return undefined;
  return state.field ? state.field.message : t(state.error.key);
}

function panelOperationError(model: AppModel, id: string) {
  return operationError(model.t.value, model.panelOperations.value.get(id));
}

function contextCommandsSection({ model, pages = model.contextCommands, live = true, publication, context }: { context?: ThreadContext; model: AppModel; pages?: AppModel["contextCommands"]; live?: boolean; publication?: AppModel["contextCommands"]["state"]["value"] }) {
  const t = model.t.value;
  const page = publication ?? pages.state.value;
  const state = !context || admitsInspectorPage(page, context) ? page : { items: [], loading: true, cursor: undefined };
  const disconnected = model.connection.value !== "connected";
  const rows = state.items.map((row): ListRowSpec => ({ family: "list", id: row.name, title: row.name,
    mark: { kind: "icon", icon: "work.command" },
    target: live ? { kind: "open", open: opener => model.openInPanel({ kind: "context-command", id: row.name }, panelFocusReturn(opener), true) } : { kind: "none" },
  }));
  const more = state.cursor === undefined ? undefined : { hidden: "unknown" as const, blocked: pageContinuationBlock(state), pending: state.loadingMore, open: () => { void pages.more(); } };
  return contextCommandsViewSection({ t, state, disconnected, rows, more, retry: live ? () => void pages.refresh() : undefined });
}

export function ContextCommandsView(props: Parameters<typeof contextCommandsViewSection>[0]) {
  return <TypedSection {...contextCommandsViewSection(props)} />;
}

function contextCommandsViewSection({ t, state, disconnected, rows = [], more, retry }: {
  t: AppModel["t"]["value"]; state: AppModel["contextCommands"]["state"]["value"]; disconnected: boolean;
  rows?: readonly ListRowSpec[]; more?: ContinuationSpec; retry?: () => void;
}): InspectorSection {
  const sectionState = panelPageState(state, disconnected, state.loading || !state.loaded && !state.error);
  return { t, subject: "context-commands", spec: { title: t("contextCommands.heading"), state: sectionState, retry: sectionRetry(retry, disconnected), rows, more,
    count: countFact(countFromCut(state, state.items.length)) } };
}

function QueuedCancel({ model, id }: { model: AppModel; id: string | undefined }) {
  const row = model.work.value.pending.find(item => item.id === id);
  if (!row) return null;
  const action = panelCancel(model, row.id);
  const error = panelOperationError(model, row.id);
  return <>{action ? <PanelActionButton action={action} /> : null}{error ? <Notice tone="bad">{error}</Notice> : null}</>;
}

function replySection({ model, side, decisions, pages, context, live, details, peers }: { model: AppModel; pages: ReplyPages | undefined; context: ThreadContext; live: boolean; details: ThreadHandle["detail"]["value"]["value"]; side: "owed_by" | "asked_by"; decisions: ReturnType<typeof projectInspectorDecisions>; peers: ShownRows }) {
  const t = model.t.value;
  const { page, count, state } = decisions.cards[side];
  const more: ContinuationSpec | undefined = page?.cursor && pages ? { hidden: "unknown", blocked: pageContinuationBlock(page), pending: page.loadingMore, open: () => pages.more(side) } : undefined;
  const askedBack = side === "owed_by" ? details?.pending_replies?.awaiting_own_ask : undefined;
  const rows = decisions.cards[side].rows.map((reply): ListRowSpec => {
    const peer = side === "owed_by" ? reply.sender.thread_id : reply.recipient.kind === "thread" ? reply.recipient.thread_id : undefined;
    const sender = speakerOf({ kind: "message", provenance: { sender: reply.sender } });
    const recipient = peer ? displayThreadTitle(t, peers.get(peer)?.summary) || peer : reply.recipient.kind === "name" ? reply.recipient.name === "human" ? t("convo.you") : reply.recipient.name : undefined;
    const failure = live ? panelOperationError(model, reply.message_id) : undefined;
    const cancel = live && side === "asked_by" ? panelCancel(model, reply.message_id, "reply") : undefined;
    const items: NonNullable<ListRowSpec["menu"]>["items"] = [
      ...(peer && peer !== context.threadId ? [{ id: "open", icon: "nav.conversation" as const, label: t("panel.openThread"), href: formatRoute({ view: "conversation", threadId: peer }) }] : []),
      ...(cancel ? [{ id: cancel.key, icon: cancel.icon, label: cancel.label, ...menuEntryBlock(cancel.blockedKey, t), run: cancel.run }] : []),
    ];
    const waiting = side === "asked_by" && reply.recipient.kind === "name" && reply.recipient.name === "human";
    return { family: "list", id: reply.message_id, title: reply.excerpt || t("work.textUnavailable"), mark: waiting ? { kind: "thread-status", state: "awaiting" } : { kind: "icon", icon: "panel.reply_needed" }, waiting,
      selected: live && model.panelOpener.value.decisions?.id === reply.message_id,
      line2: { left: side === "owed_by" ? { kind: "speaker", speaker: sender, title: sender.kind === "model" ? model.senderTitles.display(sender.threadId, t) : undefined,
          waitingOnOwnAsk: !!askedBack?.some(duty => duty.message_id === reply.message_id) } : recipient ? { kind: "party", name: recipient, relation: "recipient" } : undefined,
        right: reply.created_at ? { kind: "clock-time", iso: reply.created_at } : undefined },
      target: live ? { kind: "open", open: opener => model.openInPanel({ kind: "reply", id: reply.message_id, replySide: side }, panelFocusReturn(opener), true) } : { kind: "none" },
      menu: items.length ? { label: t("panel.rowActions"), items } : undefined, feedback: failure ? { kind: "error", message: failure } : undefined,
    };
  });
  return { state, rows, count, more, retry: sectionRetry(pages ? () => pages.refresh(side) : undefined, model.connection.value !== "connected"), title: t(side === "owed_by" ? "panel.heading.reply_needed" : "panel.heading.awaiting_reply") };
}

function useThreadAnalytics(model: AppModel | undefined, context: ThreadContext, demanded: boolean, handle: InspectorHandle | undefined) {
  const [lease, setLease] = useState<{ context: ThreadContext; observation: ReturnType<AppModel["observeThreadAnalytics"]> }>();
  useEffect(() => {
    if (!model || !demanded) return;
    const next = model.observeThreadAnalytics(context);
    setLease({ context, observation: next });
    return () => next.close();
  }, [model, context, demanded]);
  const observation = lease?.context === context ? lease.observation : undefined;
  if (!model || !demanded) return null;
  const t = model.t.value;
  const usage = observation?.usage.value;
  const summary = usage?.summary;
  const status = observation?.status.value;
  // The model the Thread's newest ended attempt reported, from the accepted Thread detail as the context gauge reads it
  // (Studio issue 637). The section's first load waits for that detail too, so the row comes with the section.
  const detail = handle?.detail.value;
  const details = detail?.value;
  const selection = details?.last_reported_selection;
  const modelRow: MetricRowSpec = { family: "metric", id: "model", label: t("details.model"),
    value: selection?.model ? { kind: "reported-model", model: selection.model, name: selection.model_name } : { kind: "missing" } };
  const rows = usage && details ? [modelRow, ...conversationUsageRows(t, usage), requestMetric(t, summary)] : [];
  const disconnected = model.connection.value !== "connected";
  const read = usageSectionRead(
    { loaded: !!usage, loading: !status || status.loading, error: status?.usageFailed ? "usage-read-failed" : undefined, retry: observation?.retry },
    { loaded: !!details, loading: !details && !readFailed(detail?.error), error: detail?.error, retry: handle && (() => handle.retryRead("thread")) },
    disconnected);
  return { t, subject: "usage", language: model.lang.value, spec: { title: t("panel.usage"), rows, ...read } } as const;
}


function conversationUsageRows(t: AppModel["t"]["value"], usage: UsageFacts | undefined): MetricRowSpec[] {
  return !usage ? [] : [
    ...(["input", "output", "cached"] as const).map((id): MetricRowSpec => {
      const sum = usage.conversation[id];
      return { family: "metric", id, label: t(`usage.${id}`), value: { kind: "tokens", known: sum.known, inconsistent: sum.overflow, lowerBound: usage.scopeIncomplete || sum.unknown > 0 } };
    }),
    { family: "metric", id: "cache", label: t("series.cacheRate"), value: { kind: "ratio", fraction: usage.cachedPercent === undefined ? undefined : usage.cachedPercent / 100, excluded: usage.cacheExcluded } },
    { family: "metric", id: "attempts", label: t("usage.attempts"), value: { kind: "count-fact", fact: countFact(usage.attempts) } },
  ];
}

function requestMetric(t: AppModel["t"]["value"], summary: UsageFacts["summary"]): MetricRowSpec {
  return { family: "metric", id: "requests", label: t("usage.requests"), value: summary?.requests === undefined ? { kind: "missing" } : { kind: summary.incomplete ? "lower-bound" : "exact", n: summary.requests } };
}

export function ConversationUsageSection({ t, usage, language, refreshFailed }: {
  t: AppModel["t"]["value"]; usage: UsageFacts | undefined;
  language: AppModel["lang"]["value"]; usageUnavailable: string; refreshFailed?: boolean;
}) {
  return <TypedSection t={t} language={language} subject="usage" spec={{ title: t("usage.conversation"), rows: conversationUsageRows(t, usage),
    state: usage ? refreshFailed ? "stale" : "ready" : refreshFailed ? "failed" : "unavailable" }} />;
}

export function UsageSummarySection({ t, summary, language, refreshFailed }: {
  t: AppModel["t"]["value"]; summary: UsageFacts["summary"];
  language: AppModel["lang"]["value"]; usageUnavailable: string; refreshFailed?: boolean;
}) {
  const rows: MetricRowSpec[] = summary ? (["input", "cached", "output"] as const).map(id => ({
    family: "metric", id, label: t(`usage.${id}`), value: { kind: "tokens", known: summary.parts[id].known,
      lowerBound: summary.incomplete || summary.parts[id].unknown > 0, inconsistent: summary.parts[id].overflow },
  })) : [];
  if (summary) rows.push(requestMetric(t, summary));
  return <TypedSection t={t} language={language} subject="usage" spec={{ title: t("usage.summary"), rows,
    state: summary ? refreshFailed ? "stale" : "ready" : refreshFailed ? "failed" : "unavailable" }} />;
}

function shellActionEntries(model: AppModel, binding: ConversationBinding, executionId: string, command: string, requestStop: (target: ShellStopTarget) => void, claim?: ClaimPanelFailure) {
  const t=model.t.value;
  // Entries inside an open menu keep their words while blocked (Menu README, #603).
  const block=menuEntryBlock(model.connection.value === "connected" && binding.shellActivity.isRunning(executionId)?undefined:LOST_CONNECTION,t);
  return [
    {key:"background",label:t("action.shellBackground"),icon:"action.shellBackground" as const,...block,run:()=>void model.actOnShell(binding, executionId, "background", claim?.("shell.background", executionId))},
    {key:"stop",label:t("action.shellStop"),icon:"action.stop" as const,destructive:true,...block,run:()=>requestStop({executionId,command,confirm: (() => {
      const current = binding.capture(() => true);
      const report = claim?.("shell.stop", executionId);
      return () => { if (current()) void model.actOnShell(binding, executionId, "stop", report); };
    })()})},
  ];
}
function property(id: string, label: string, value: PropertyValue): PropertyRowSpec {
  return { family: "property", id, label, value };
}

export function PendingDetail({ t, back, row, body, action, operation, heldAtAcceptance }: {
  t: AppModel["t"]["value"]; back?: ComponentChildren; row?: AppModel["work"]["value"]["pending"][number];
  body?: { text?: string; loading?: boolean }; action?: ReturnType<typeof panelCancel>; operation?: PanelOperation;
  /** This client's own send was held when Core accepted it: the owner's hint and operation ID stay with the message. */
  heldAtAcceptance?: { hint?: string; operationId?: string } | undefined;
}) {
  const error = operationError(t, operation);
    return <div class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}{!row && <Heading>{t("work.pending")}</Heading>}</div>
      {row ? <TypedSection t={t} subject="inspector-detail" spec={{ title: t("work.pending"), state: "ready", rows: [
        property("message", t("work.pending"), { kind: "scope", name: body?.text ?? (row.label || t("work.textUnavailable")) }),
        property("status", t("details.status"), { kind: "delivery", state: row.state }),
      ] }} /> : <p class="muted caption">{t("work.textUnavailable")}</p>}
      {heldAtAcceptance ? <p class="caption muted" data-held-at-acceptance=""><OwnerDiagnostic t={t} code="held" message={t("diagnostic.heldAtAcceptance")} hint={heldAtAcceptance.hint} operationId={heldAtAcceptance.operationId} /></p> : null}
      {action ? <PanelActionButton action={action} /> : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
      {body?.loading ? <p role="status">{t("convo.loadingBody")}</p> : null}
    </div>;
}

function PanelDetail({ model, binding, tabLabel, onBack, artifactPlatform, visible, admitsQuestion, layoutContext }: { layoutContext?: DesignContext | undefined; binding: ConversationBinding; visible: boolean; admitsQuestion?: (item: PendingItem) => boolean; model: AppModel; tabLabel: string; onBack: () => void; artifactPlatform: ReturnType<typeof useArtifactReveal> }) {
  const t = model.t.value;
  const detail = model.panelDetail.value;
  const connectionStatus = useContext(ConnectionStatus);
  const requestStop = useContext(RequestShellStop);
  const claim = useContext(PanelFailure);
  const shellHeading = useRef<HTMLHeadingElement>(null);
  const step = model.selectedStep.value;
  const running = detail?.kind === "step" ? model.work.value.running.find(row => row.id === detail.id) : undefined;
  const startedAt = step?.startedAt ?? running?.startedAt;
  const stepId = detail?.kind === "step" ? detail.id : undefined;
  useEffect(() => stepId ? binding.shellActivity.watchOutput(stepId) : undefined, [binding, stepId]);
  const bodyId = detail?.kind === "message" ? detail.id : undefined;
  const detailBody = useExactBody(model, bodyId);
  const shownReply = detail?.kind === "reply" ? model.selectedReply.value : undefined;
  const replySchema = shownReply && detail?.kind === "reply" && model.panelAction(shownReply.message_id, { kind: "answer", side: detail.replySide ?? "asked_by" }).kind !== "absent"
    ? shownReply.answer_schema : undefined;
  const savedReply = useQuestionBody(model, shownReply?.message_id, shownReply?.thread_id ?? binding.threadId, undefined, replySchema);
  const pictures = useChoicePictures(model, savedReply, shownReply?.message_id, shownReply?.thread_id ?? binding.threadId);
  // The reply's Threads are read by ID; `senderTitles` reads the ones no screen holds (Studio issue 612).
  const replyRows = useThreadRows(model.data, shownReply ? [shownReply.sender.thread_id, shownReply.recipient.kind === "thread" ? shownReply.recipient.thread_id : undefined]
    .filter((id): id is string => typeof id === "string") : [], false);
  const back = <SidePanelBack t={t} tabLabel={tabLabel} onBack={onBack} />;
  if (!detail) return null;
  if (detail.kind === "human-question") return <PanelHumanQuestion model={model} binding={detail.binding} question={detail.question} inScope={admitsQuestion?.(detail.question) === true} back={back} sample={layoutContext && { context: layoutContext, chosen: true, narrow: true }} />;
  if (detail.kind === "context-command") {
    const state = model.contextCommands.state.value;
    const disconnected = model.connection.value !== "connected";
    const readStatus = panelReadStatus({ value: state.loaded ? state.items : undefined, loading: state.loading, error: state.error }, disconnected);
    const freshnessStatus = readStatus === "refreshFailed" ? t("activity.refreshFailed")
      : readStatus === "unavailable" ? t(disconnected ? "contextCommands.listUnavailable" : "activity.listReadFailed") : undefined;
    const row = state.items.find(item => item.name === detail.id);
    return <div class="panel-detail" data-panel-detail="">
      <div class="panel-detail-head">{back}{!row && <Heading>{t("contextCommands.heading")}</Heading>}</div>
      {freshnessStatus ? <p class="caption muted" role="status">{freshnessStatus}</p> : null}
      {row ? <TypedSection t={t} subject="inspector-detail" spec={{ title: row.name, state: "ready", rows: [
        property("command", t("schedule.command"), { kind: "command", command: row.command }),
        property("timeout", t("contextCommands.timeout"), { kind: "milliseconds", ms: row.timeout_ms }),
      ] }} /> : <p role="status">{t("contextCommands.unavailable")}</p>}
    </div>;
  }
  if (detail.kind === "schedule" || detail.kind === "service") return <div class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}<Heading>{t(detail.kind === "schedule" ? "schedule.heading" : "service.heading")}</Heading></div><SchedulePanel model={model} kind={detail.kind} detailId={detail.id} /></div>;
  const error = panelOperationError(model, detail.id);
  const operation = model.panelOperations.value.get(detail.id);
  if (detail.kind === "step") {
    const command = step?.command ?? running?.command;
    const description = step?.description?.trim() || running?.description?.trim();
    const shellCommand = command ?? running?.command ?? binding.shellActivity.shells.value.get(detail.id)?.command_excerpt
      ?? toolLabel(running?.label ?? description, command, t("work.textUnavailable"));
    return <div class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}{!step && !running && <Heading>{t("details.title")}</Heading>}</div>
      {step || running ? <TypedSection t={t} language={model.lang.value} clock={visible ? model.now : undefined} subject="inspector-detail" spec={{
        title: t("details.title"), state: "ready", headingRef: shellHeading,
        headingAction: binding.shellActivity.isRunning(detail.id) ? { kind: "menu", label: t("action.shellMenu"),
          items: shellActionEntries(model, binding, detail.id, shellCommand, requestStop, claim).map(({ key, ...entry }) => ({ id: key, ...entry })) } : undefined,
        rows: [
          ...(description ? [property("description", t("details.description"), { kind: "scope", name: description })] : []),
          property("command", t("schedule.command"), { kind: "command", command: command || running?.command || t("work.textUnavailable") }),
          ...(step?.status ? [property("status", t("details.status"), { kind: "execution-result", state: step.status })] : []),
          ...(step?.durationMs !== undefined ? [property("duration", t("details.duration"), { kind: "duration", ms: step.durationMs })]
            : step?.status === "running" && step.startedAt ? [property("duration", t("details.duration"), { kind: "elapsed", startedAt: step.startedAt })] : []),
          ...(typeof step?.exitCode === "number" ? [property("exit", t("details.exit"), { kind: "exact", n: step.exitCode })] : []),
          ...(startedAt ? [property("started", t("details.started"), { kind: "time", iso: startedAt })] : []),
          ...(step?.cwd ? [property("cwd", t("details.directory"), { kind: "path", path: step.cwd })] : []),
        ] }} /> : null}
      <Output model={model} binding={binding} id={detail.id} command={command ?? ""} complete={step?.status === "completed" || step?.status === "failed" || step?.state === "exited"} boxed />
    </div>;
  }
  if (detail.kind === "message") {
    const row = model.work.value.pending.find(item => item.id === detail.id);
    const action = row ? panelCancel(model, row.id) : undefined;
    const heldAtAcceptance = model.acceptedSends.value.find(own => own.messageId === detail.id)?.heldAtAcceptance;
    return <PendingDetail t={t} back={back} row={row} body={detailBody} action={action} operation={operation} heldAtAcceptance={heldAtAcceptance} />;
  }
  if (detail.kind === "artifact") return <div class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}</div><ArtifactDetail model={model} platform={artifactPlatform} /></div>;
  if (detail.kind === "attachment") {
    const attachments = model.attachmentSection.state.value;
    const row = attachments.items.find(item => item.attachment_id === detail.id);
    return <div class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}{!row && <Heading>{t("panel.attachments")}</Heading>}</div>
      {readFailed(attachments.error) ? <Notice tone="bad" actions={<Button variant="retry"
        state={model.connection.value !== "connected" ? { kind: "unavailable", by: LOST_CONNECTION } : attachments.loading || attachments.refreshing ? { kind: "running", words: t("common.loading") } : undefined}
        onClick={() => { void (model.attachmentSection.refresh()); }}>{t("action.retry")}</Button>}>
        {t("panel.attachmentsFailed")}</Notice> : null}
      {row ? <TypedSection t={t} subject="inspector-detail" spec={{ title: t("panel.attachments"), state: "ready", rows: [
        property("path", t("panel.attachmentPath"), { kind: "path", path: row.path }),
        property("kind", t("panel.attachmentKind"), { kind: "attachment-kind", image: row.kind === "image" }),
        property("status", t("details.status"), { kind: "delivery", state: row.delivery_status }),
        property("managed", t("panel.attachmentManaged"), { kind: "boolean", on: row.managed }),
        property("selected", t("panel.attachmentSelected"), { kind: "boolean", on: row.selected }),
        ...(row.unavailable_reason ? [property("unavailable", t("panel.attachmentUnavailable"), { kind: "scope", name: row.unavailable_reason })] : []),
      ] }} /> : <p class="muted caption">{t(countFromCut(attachments, attachments.items.length)?.exact ? "work.textUnavailable" : "panel.attachmentOutsideCoverage")}</p>}
    </div>;
  }
  const side = detail.replySide ?? "asked_by";
  const reply = model.selectedReply.value;
  const senderSpeaker = reply && !reply.sender.thread_id ? speakerDisplay(speakerOf({ kind: "message", provenance: { sender: reply.sender } }), model) : undefined;
  const senderName = senderSpeaker?.header
    ? `${senderSpeaker.header.label}${senderSpeaker.header.fallbackId ? ` ${senderSpeaker.header.fallbackId}` : ""}${senderSpeaker.claim ? ` (${senderSpeaker.claim})` : ""}`
    : [senderSpeaker?.label, senderSpeaker?.claim].filter(Boolean).join(", ");
  const threadTitle = (id: string) => {
    const resolved = model.senderTitles.display(id, t);
    return displayThreadTitle(t, replyRows.get(id)?.summary)
      || (resolved?.state === "ready" ? resolved.title : undefined);
  };
  const threadParty = (id: string): RequestParty | undefined => {
    const title = threadTitle(id);
    return title ? { kind: "thread", id, title } : undefined;
  };
  const senderParty: RequestParty | undefined = reply?.sender.thread_id
    ? threadParty(reply.sender.thread_id)
    : reply ? { kind: "name", name: senderName || reply.sender.label || t("inbox.unknownSender") } : undefined;
  const recipientParty: RequestParty | undefined = reply
    ? reply.recipient.kind === "thread"
      ? threadParty(reply.recipient.thread_id)
      : { kind: "name", name: reply.recipient.name }
    : undefined;
  const parties = reply ? <RequestParties t={t} from={senderParty} to={recipientParty} /> : null;
  const replyCancel = reply && side === "asked_by" ? panelCancel(model, reply.message_id, "reply") : undefined;
  const answer = reply ? model.panelAction(reply.message_id, { kind: "answer", side }) : undefined;
  const answerBlock = answer && "reason" in answer ? answer.reason : undefined;
  const answerControl = control(blocked(answerBlock, t), connectionStatus);
  const body = reply ? <QuestionBody model={model} excerpt={reply.excerpt} id={reply.message_id} threadId={reply.thread_id ?? binding.threadId} read={savedReply} moved={pictures?.moved}
    sample={layoutContext && { context: layoutContext, chosen: true, narrow: true }} /> : null;
  return <div class="panel-detail" data-panel-detail="" role="region" aria-label={t("panel.requestDetail")}><div class="panel-detail-head">{back}</div>
    {reply && answer && answer.kind !== "absent" ? <QuestionCard key={reply.message_id} id={`panel-${reply.message_id}`} typed={reply.answer_schema ? { schema: reply.answer_schema, t, field: operation && operation.disposition !== "pending" ? operation.field?.pointer : undefined, pictures } : undefined} heading={parties} waitingWord={side === "asked_by" ? t("status.awaiting") : undefined} question={body} answerLabel={t("inbox.answer")} submitLabel={t("inbox.answerResume")} error={error} state={answerControl.state} reason={answerControl.reason} emptyReason={t("inbox.answerEmpty")} onAnswer={text => { void model.runPanelOperation(reply.message_id, { kind: "answer", text, side }); }} />
      : reply ? <QuestionCard id={`panel-${reply.message_id}`} heading={parties} readOnly question={body}
        answerLabel={t("inbox.answer")} submitLabel={t("inbox.answerResume")} error={error} onAnswer={() => {}}
        extra={replyCancel ? <PanelActionButton action={replyCancel} /> : undefined} /> : <>{parties}<p>{t("work.textUnavailable")}</p>{error ? <Notice tone="bad">{error}</Notice> : null}</>}
    {side === "asked_by" && reply?.recipient.kind === "name" && reply.recipient.name === "human" ?
      <Button variant="ghost" onClick={() => model.openSentQuestionInInbox(reply.message_id)}>{t("panel.openInbox")}</Button> : null}
    {replyCancel && answer && answer.kind !== "absent" ? <PanelActionButton action={replyCancel} /> : null}
  </div>;
}

function PanelHumanQuestion({ model, binding, question, inScope, back, sample }: { model: AppModel; binding: ConversationBinding; question: PendingItem; inScope: boolean; back: ComponentChildren; sample?: SampleHost | undefined }) {
  const { id, threadId } = question;
  const stillOpen = binding.capture(() => {
    const detail = model.panelDetail.peek();
    return detail?.kind === "human-question" && detail.id === id && detail.binding === binding;
  });
  const pending = model.pending;
  const t = model.t.value;
  const failureId = useId();
  const exact = pending.exact?.value;
  const current = exact?.id === id ? exact : undefined;
  const item = current && "item" in current ? current.item : undefined;
  const asking = useThreadRows(model.data, [threadId], false).get(threadId)?.summary;
  const unavailable = current && "status" in current && current.status === "unavailable" ? current : undefined;
  const closed = !inScope || !!unavailable;
  const closure = unavailable?.disposition === "replied" ? "convo.relation.replied"
    : unavailable?.disposition === "cancelled" ? "convo.relation.cancelled" : unavailable ? "refusal.questionClosed" : "common.notReadable";
  const connected = model.connection.value === "connected";
  const action = pending.actions?.value.get(id);
  const running = !!action?.sending || !!action?.waiting && (!!pending.loading?.value || !!current?.reading);
  const readError = current?.error ?? pending.error?.value;
  const state = running ? { kind: "running" as const, words: t(ACTION_PENDING) }
    : !connected ? { kind: "unavailable" as const, by: CONNECTION_STATUS_ID }
    : readError ? { kind: "unavailable" as const, by: failureId }
    : !item || action?.waiting || !questionActable(pending.canAct.value, exact, id) ? HELD : READY;
  const failed = action?.waiting ? undefined : action?.failure;
  const field = failed && answerErrorPointer(failed.error);
  const error = failed && (field ? refusalWords(t, "message.reply", failed.error) : t(openFailureKey("answer", failed.error)));
  const schema = (item ?? question).answerSchema;
  const saved = useQuestionBody(model, closed ? undefined : id, threadId, undefined, closed ? undefined : schema);
  const pictures = useChoicePictures(model, saved, closed ? undefined : id, threadId);
  return <div class="panel-detail" data-panel-detail="" role="region" aria-label={t("panel.requestDetail")}>
    <div class="panel-detail-head">{back}</div>
    <QuestionCard id={`panel-human-${id}`} question={closed ? (item ?? question).question : <QuestionBody model={model} excerpt={(item ?? question).question} id={id} threadId={threadId} read={saved} moved={pictures?.moved} sample={sample} />}
      heading={<RequestParties t={t} from={question.sender && question.sender.kind !== "model" ? { kind: "name", name: question.sender.label || t("inbox.unknownSender") } : { kind: "thread", id: question.sender?.thread_id ?? threadId, title: displayThreadTitle(t, asking) }} to={{ kind: "name", name: "human" }} />}
      waitingWord={closed ? undefined : t("status.awaiting")} readOnlyNote={closed ? t(closure) : undefined}
      typed={schema ? { schema, t, field, pictures } : undefined} answerLabel={t("inbox.answer")} submitLabel={t("inbox.answerResume")}
      draft={pending.editDraft ? { value: pending.drafts?.value.get(id), edit: next => stillOpen() && pending.editDraft!(id, next), refused: t("inbox.draftCapacity") } : undefined}
      state={state} error={error} emptyReason={t("inbox.answerEmpty")} aria-busy={current?.reading}
      onAnswer={input => { if (!closed && state === READY && stillOpen()) void pending.answer(id, input); }} />
    {!closed && readError ? <Notice tone="bad" actions={<Button variant="retry" state={!connected ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : undefined}
      onClick={() => { if (stillOpen()) { if (current?.error) pending.retryHandoff?.(); else pending.retry?.(); } }}>{t("action.retry")}</Button>}>
      <span id={failureId}>{t("inbox.questionsFailed")}</span>
    </Notice> : null}
  </div>;
}

function inspectorTabs(layout: ConsoleLayout["rightSidebar"], t: AppModel["t"]["value"], publication?: ReturnType<typeof useInspectorPublication>): import("../system/components/PanelTabs").PanelTabItem[] {
  const parts = {
    decisions: { id: "decisions", label: t("panel.tab.decisions"), icon: "panel.reply_needed" as const, count: publication?.decisions.count },
    activity: { id: "work", label: t("panel.tab.work"), icon: "panel.work" as const, count: publication?.activity.work.count },
    outputs: { id: "outputs", label: t("panel.tab.outputs"), icon: "panel.outputs" as const },
    thread: { id: "thread", label: t("panel.tab.thread"), icon: "panel.information" as const },
  };
  return layout.flatMap(node => typeof node === "string" ? [parts[node]] : "container" in node ? inspectorTabs(node.children, t, publication) : []);
}

function RightPanel({ model, binding, opening, exposed, layout, layoutContext, panelCollapsed = false, phone, openImage, destination, clearDestination, onSheetActiveLabel, onChangeOwner, jumpQueued, disclosure }: { binding?: ConversationBinding; opening: boolean; exposed: boolean; openImage?: OpenImageViewer; layout: ConsoleLayout["rightSidebar"]; layoutContext?: DesignContext; jumpQueued(id: string): boolean; disclosure?: { kind: "info" | "settings"; key: number }; model: AppModel; panelCollapsed?: boolean; phone?: boolean; onSheetActiveLabel?: (label: string | undefined) => void; destination?: SettingsDestination | undefined; clearDestination: () => void; onChangeOwner?: (field: RoutedThreadSetting) => void }) {
  const context = binding?.context;
  const t = model.t.value;
  const selected = model.panelTab.value;
  const owner = ownerScope(model.data);
  const panelHandle = useInspectorThread(model, context);
  const publication = useInspectorPublication(model, context, panelHandle);
  const allTabs = (node: ConsoleLayout["rightSidebar"][number]) => typeof node !== "string" && "container" in node
    && node.container === "tabs" && node.children.filter(child => typeof child === "string").length === 4;
  const tabs = inspectorTabs(layout, t, publication);
  const composed = layout.length !== 1 || !allTabs(layout[0]!);
  const containsStandardTabs = (nodes: ConsoleLayout["rightSidebar"]): boolean => nodes.some(node => allTabs(node)
    || typeof node !== "string" && "container" in node && containsStandardTabs(node.children));
  const splitInspector = composed && !containsStandardTabs(layout);
  const select = (tab: RightPanelTab) => { clearDestination(); model.setPanelTab(tab); };
  const root = useRef<HTMLElement>(null);
  const forYouHeading = useRef<HTMLHeadingElement>(null);
  const [panelVisible, setPanelVisible] = useState(false);
  useEffect(() => {
    const panel = root.current;
    if (!panel) return;
    const publish = () => setPanelVisible(getComputedStyle(panel).display !== "none");
    const observer = new ResizeObserver(publish);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
  const panelExposed = exposed && (phone === true || panelVisible);
  const shown = panelExposed && !panelCollapsed;
  useInspectorChildren(model, context, shown && (splitInspector || selected === "decisions" || selected === "work"), publication?.children.demand === true);
  const artifactPlatform = useArtifactReveal(model.data.artifactFiles,
    !!binding && shown && (splitInspector || selected === "outputs") && model.data.capabilities.value.includes(CAPABILITY_ARTIFACTS), owner, model.connection.value === "connected");
  return <SidePanelBinding root={root} t={t} tabs={tabs} selected={selected} tab={model.panelTab} detailInput={model.panelDetail}
    panelCollapsed={panelCollapsed} exposed={exposed} opening={opening} phone={phone} onSheetActiveLabel={onSheetActiveLabel}
    layout={layout} contentKey={binding?.threadId} layoutTab={model.panelLayoutTab.value} onLayoutTab={id => { clearDestination(); model.setPanelLayoutTab(id); }}
    appsAvailable={!!layoutContext} renderApp={spec => layoutContext && layoutApp(layoutContext, spec)}
    onSelect={select} onCloseDetail={() => model.closePanelDetail()} forYouHeading={forYouHeading}
    renderList={(id, visible) => !context ? opening ? <LoadingRows label={t("convo.loading")} rows={5} /> : null : Object.hasOwn(conversationInspectorLayout, id) ?
      <ImageViewerHost.Provider value={openImage}><PublishedInspectorParts context={context} sections={conversationInspectorLayout[id as keyof typeof conversationInspectorLayout]}
        runtime={{ model, shown: panelExposed, visible: shown && visible, disclosure, destination, onChangeOwner, jumpQueued, artifactPlatform, actions: context, publication, panelHandle, forYouHeading }} /></ImageViewerHost.Provider> : null}
    renderDetail={(tab, detail, close) => binding && <ImageViewerHost.Provider value={openImage}><PanelDetail binding={binding} key={JSON.stringify([binding.threadId, detail.kind, detail.id])} visible={shown} model={model} tabLabel={tab.label} onBack={close} artifactPlatform={artifactPlatform} admitsQuestion={publication?.decisions.admitsQuestion} layoutContext={layoutContext} /></ImageViewerHost.Provider>} />;
}

type InspectorRuntimeValue = {
  model: AppModel; shown: boolean; visible: boolean; actions?: ThreadContext;
  panelHandle?: InspectorHandle;
  publication?: ReturnType<typeof useInspectorPublication>;
  disclosure?: { kind: "info" | "settings"; key: number };
  destination?: SettingsDestination; onChangeOwner?: (field: RoutedThreadSetting) => void;
  requestRunStop?(target: RunStopTarget): void;
  definitions?: readonly InspectorSection[];
  settings?: readonly InspectorSection[];
  forYouHeading?: Ref<HTMLHeadingElement>;
  removal?: AttachmentListControls;
  attachmentHeading?: Ref<HTMLHeadingElement>;
  jumpQueued(id: string): boolean; artifactPlatform: ReturnType<typeof useArtifactReveal>;
};
const InspectorRuntime = createContext<InspectorRuntimeValue | undefined>(undefined);

export function ConversationInspectorParts({ context, sections, runtime }: {
  context: ThreadContext; sections: readonly InspectorPart[]; runtime: InspectorRuntimeValue;
}) {
  const panelHandle = useInspectorThread(runtime.model, context);
  const publication = useInspectorPublication(runtime.model, context, panelHandle);
  useInspectorChildren(runtime.model, context, runtime.shown && sections.some(part => part === "for-you" || part === "thread-requests" || part === "direct-children"),
    publication?.children.demand === true);
  return <PublishedInspectorParts context={context} sections={sections} runtime={{ ...runtime, panelHandle, publication }} />;
}

function PublishedInspectorParts({ context, sections, runtime }: {
  context: ThreadContext; sections: readonly InspectorPart[]; runtime: InspectorRuntimeValue;
}) {
  const claim = useContext(PanelFailure);
  const [confirmation, setConfirmation] = useState<{ context: ThreadContext; target: RunStopTarget }>();
  const binding = useContext(MountedConversation);
  const sameOwner = runtime.model.data.ownerContext === context.owner;
  const removal = useAttachmentRemoval(runtime.model, sameOwner && runtime.actions === context && sections.includes("outputs"));
  const showAutomation = sameOwner && sections.includes("automation");
  const automationHandle = runtime.panelHandle;
  const automationReaders = automationHandle?.panelReads;
  const automationDemand = useInspectorDemand(showAutomation ? context : undefined, showAutomation && runtime.shown);
  // The page runs follow the connection themselves and keep their accepted cut over a lost one; releasing them on a
  // disconnect would empty the shown rows (#603).
  const automationReadable = showAutomation && automationDemand;
  useEffect(() => automationReadable ? automationHandle?.observeDefinitions() : undefined, [automationReadable, automationHandle]);
  useEffect(() => automationReadable ? automationReaders?.observeCommands(context) : undefined, [automationReadable, automationReaders, context]);
  const automation = runtime.publication?.thread.automation;
  const model = runtime.model;
  const live = runtime.actions === context;
  const definition = (kind: "service" | "schedule") => ({ model, kind, observation: runtime.panelHandle, publication: automation?.[kind], readOnly: !live,
    open: (id: string, opener: HTMLButtonElement) => { if (live) model.openInPanel({ kind, id }, panelFocusReturn(opener), true); },
  });
  const service = useDefinitionList(definition("service"), showAutomation && !!automation && !!runtime.panelHandle);
  const schedule = useDefinitionList(definition("schedule"), showAutomation && !!automation && !!runtime.panelHandle);
  const definitions = [service.section, schedule.section].filter((section): section is InspectorSection => section !== undefined);
  if (runtime.model.data.ownerContext !== context.owner) return null;
  const confirmationTarget = confirmation?.context === context && runtime.actions === context && sections.includes("work") ? confirmation.target : undefined;
  const bound = { ...runtime, definitions, removal: removal.controls, attachmentHeading: removal.attachmentHeading,
    requestRunStop: (target: RunStopTarget) => setConfirmation({ context, target: { ...target, binding: binding?.context === context ? binding : undefined, report: claim?.("run.stop", target.runId) } }),
  };
  const settings = runtime.publication?.thread.settings;
  const owner = ownerScope(model.data);
  const instance = scopeInfo(owner)?.instance_id ?? undefined;
  return <>
    {/* The Thread tab follows the Core record's directory: a lost connection and a new instance of the same directory keep
       it and what it shows (Studio issue 603); another directory starts it again. */}
    {sections.includes("settings") && settings?.details && settings.saved ? <InspectorSettingsScope key={JSON.stringify([model.data.ownerDataDir.value, context.threadId])}
      context={context} sections={sections} runtime={bound} details={settings.details} saved={settings.saved} action={settings.action} instance={instance} />
    : <InspectorRuntime.Provider value={bound}><InspectorTab context={context} sections={sections} parts={inspectorParts} /></InspectorRuntime.Provider>}
    <AttachmentRemovalOverlay {...removal.overlay} />
    <DefinitionListOverlay notices={service.overlay} /><DefinitionListOverlay notices={schedule.overlay} />
    {confirmationTarget && <RunStopConfirmation model={runtime.model} target={confirmationTarget}
      close={() => setConfirmation(undefined)} confirm={id => void runtime.model.stopRun(confirmationTarget.binding, id, confirmationTarget.report)} />}
  </>;
}

type InspectorObservation = ReturnType<AppModel["data"]["observeThread"]>;
type InspectorHandle = Extract<InspectorObservation, { ok: true }>["value"];

function useInspectorThread(model: AppModel, context: ThreadContext | undefined) {
  const data = model.data;
  const [binding, setBinding] = useState<{ context: ThreadContext; result: InspectorObservation }>();
  useLayoutEffect(() => {
    if (!context || data.ownerContext !== context.owner) return;
    const result = data.observeThread(context);
    setBinding({ context, result });
    return result.ok ? () => result.value.close() : undefined;
  }, [data, context]);
  return binding && binding.context === context && binding.result.ok ? binding.result.value : undefined;
}

function useInspectorPublication(model: AppModel, context: ThreadContext | undefined, handle: InspectorHandle | undefined) {
  const signals = useMemo(() => {
    if (!context || model.data.ownerContext !== context.owner) return;
    // One children projection per Thread: the child read demand, Direct children and Decisions all read it.
    const ownerReady = computed(() => model.connection.value === "connected");
    // The inspector reads its own row and the asking Threads' rows by ID (Studio issue 612); Inbox holds the latter.
    const own = rowsOf(model.data, () => [context.threadId]);
    const asking = rowsOf(model.data, () => model.pending.items.value.map(item => item.threadId));
    const children = computed(() => inspectorChildren(model, context, own.value, ownerReady.value));
    return {
      children,
      decisions: computed(() => projectInspectorDecisions(model, context, ownerReady.value, children.value, asking.value, handle?.panelReads.replies)),
      activity: computed(() => projectInspectorActivity(model, context, ownerReady.value, own.value, handle)),
      thread: computed(() => projectInspectorThread(model, handle)),
    };
  }, [model, context, handle]);
  return signals && { children: signals.children.value, decisions: signals.decisions.value, activity: signals.activity.value, thread: signals.thread.value };
}

/** The Thread's one children projection (Studio 558 #8), from its own row and its accepted child page. */
function inspectorChildren(model: AppModel, context: ThreadContext, own: ShownRows, connected: boolean) {
  const childPage = model.data.childLists.value.get(childPageKey(context.threadId, "exclude"));
  return threadChildren({ threadId: context.threadId, summary: own.get(context.threadId)?.summary,
    page: childPage?.parent.owner === context.owner ? childPage : undefined, connected });
}

function admitsInspectorPage<T extends { context?: ThreadContext }>(page: T, context: ThreadContext) {
  return !page.context || (page.context.threadId === context.threadId && page.context.owner === context.owner);
}

/** Every Decisions subject is published in every read state; rows and counts come only from accepted cuts (#546). */
function projectInspectorDecisions(model: AppModel, context: ThreadContext, connected: boolean, children: ThreadChildren, asking: ShownRows, pages?: ReplyPages) {
  const decisions = threadDecisions({ context, owner: model.data.ownerContext, connected, children,
    // An archived child that asks is not on the child page; its row is the asking Thread's own, which Inbox holds.
    archivedChildren: model.pending.items.value.flatMap(item => asking.get(item.threadId)?.summary ?? [])
      .filter(row => row.archived_at && row.parent_thread_id === context.threadId),
    human: humanPendingCut(model.pending),
    owed: pages && admitsInspectorPage(pages.owed_by.value, context) ? pages.owed_by.value : undefined,
    sent: pages && admitsInspectorPage(pages.asked_by.value, context) ? pages.asked_by.value : undefined });
  const { forYou, owed_by, asked_by } = decisions.cards;
  return { direct: decisions.direct, admitsQuestion: decisions.admitsQuestion, count: countFact(decisions.count), cards: {
    forYou: { rows: forYou.rows, state: forYou.state, count: countFact(forYou.count) },
    owed_by: { page: owed_by.page, rows: owed_by.rows, state: owed_by.state, count: countFact(owed_by.count) },
    asked_by: { page: asked_by.page, rows: asked_by.rows, state: asked_by.state, count: countFact(asked_by.count) },
  } } as const;
}

function projectInspectorActivity(model: AppModel, context: ThreadContext, ownerReady: boolean, own: ShownRows, handle?: InspectorHandle) {
  const selected = context.threadId === model.selectedId.value;
  // Stop everything is the selected Thread's action: it reads the one projection the status row and sidebar menu read.
  const stopRun = selected ? model.controls.value?.stopRun : undefined;
  const runId = stopRun && "runId" in stopRun ? stopRun.runId : undefined;
  const shells = handle?.panelReads.shellRows.value ?? new Map();
  // One Work projection per Thread: the selected Thread's is the one its status and held rows read.
  const detail = handle?.detail.value.value;
  const work = selected ? model.work.value : threadWork({ read: handle?.work.value, shells, shellSummary: model.t.value("output.shellSummary"),
    savedMessageIds: model.acceptedSavedMessageIds(context), messageBodies: handle?.workBodies.value, connected: ownerReady,
    modelStep: own.get(context.threadId)?.summary.activity === "awaiting_model" ? { model: detail?.model ?? undefined } : undefined });
  const modelStep = work.modelStep;
  const count = countFact(work.count);
  const state: SectionState = work.state;
  return { runId, work: { work, shells, modelStep, count, state } } as const;
}

function projectInspectorThread(model: AppModel, handle?: InspectorHandle) {
  const caps = model.data.capabilities.value;
  const readers = handle?.panelReads;
  const readable = model.connection.value === "connected";
  function subject<T extends { loaded?: boolean }>(capability: string, page: T | undefined) {
    const supported = caps.includes(capability);
    return supported || !readable && page?.loaded ? { supported, page } : undefined;
  }
  return { outputs: {
    attachments: subject(CAPABILITY_ATTACHMENT_PAGE, readers?.attachments.state.value),
    artifacts: subject(CAPABILITY_ARTIFACTS, readers?.artifacts.list.state.value),
  },
    settings: { details: handle?.detail.value.value, saved: handle?.savedSettings.value, action: handle?.captureSavedSettings(), error: handle?.detail.value.error },
    automation: { commands: readers?.commands.state.value,
      service: handle?.definitions.service.value, schedule: handle?.definitions.schedule.value },
  } as const;
}

/** The recovery wait's full content, the first card of the Work tab; the status row carries its reason and actions (#539). */
function useInspectorRecovery(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime || runtime.actions !== context) return null;
  const { model } = runtime;
  const recovery = model.recovery.value;
  if (!recovery) return null;
  const t = model.t.value;
  const { retry } = recovery;
  return { t, subject: "recovery", language: model.lang.value, spec: { title: t("status.recovery"), state: "ready",
    headingAction: recovery.configuration ? { kind: "action" as const, label: t("setup.openConnection"), href: formatRoute({ view: "setup" }) } : undefined,
    view: { kind: "diagnostic", code: recovery.code, hint: recovery.hint,
      message: recoveryMessage(t, recovery),
      // Distinct sentences only: a refusal's Retry reason is the continue note itself (#566).
      notes: [...new Set(["reason" in retry ? t(retry.reason) : t("recovery.body"), t("recovery.continue")])] } } } as const;
}

/** The stop-settlement failure's full text, the Work tab's first card; the status row carries its short text (#547). */
function useInspectorStopSettlement(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime || runtime.actions !== context) return null;
  const { model } = runtime;
  const settlement = model.work.value.stopSettlementFailure;
  if (!settlement) return null;
  const t = model.t.value;
  return { t, subject: "stop-settlement", language: model.lang.value, spec: { title: t("run.stopSettlement.title"), state: "ready",
    view: { kind: "diagnostic", notes: [t(`run.stopSettlement.${settlement.failure}`, { run: settlement.runId })] } } } as const;
}

const inspectorParts = {
  "stop-settlement": useInspectorStopSettlement,
  recovery: useInspectorRecovery,
  "for-you": useInspectorForYou,
  "thread-requests": useInspectorThreadRequests,
  work: useInspectorWork,
  "direct-children": useInspectorDirectChildren,
  outputs: useInspectorOutputs,
  usage: useInspectorUsage,
  settings: useInspectorSettings,
  automation: useInspectorAutomation,
} satisfies Record<InspectorPart, ThreadPart>;

/** Visibility admits the first read, but cannot retire an acquired lease. */
function useInspectorDemand(context: ThreadContext | undefined, requested: boolean) {
  const requestedContext = useRef<ThreadContext>();
  if (requested) requestedContext.current = context;
  return context !== undefined && requestedContext.current === context;
}

/** Reads the child page while a shown part needs it and the Thread's children projection demands it. */
function useInspectorChildren(model: AppModel, context: ThreadContext | undefined, requested: boolean, demand: boolean) {
  const demanded = useInspectorDemand(context, requested) && demand && model.data.ownerContext === context?.owner;
  useEffect(() => {
    if (!demanded || !context) return;
    const handle = model.data.trackParentChildren(context, "exclude");
    return () => handle.close();
  }, [model, context, demanded]);
}

function useInspectorForYou(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime || runtime.model.data.ownerContext !== context.owner) return null;
  const { model } = runtime;
  const t = model.t.value;
  const decisions = runtime.publication?.decisions;
  if (!decisions) return null;
  const card = decisions.cards.forYou;
  const binding = useContext(MountedConversation);
  const live = runtime.actions === context && binding?.context === context;
  const rows = card.rows.map((question): ListRowSpec => ({
    family: "list", id: question.id, title: question.question, mark: { kind: "thread-status", state: "awaiting" },
    line2: question.threadId === context.threadId ? undefined : { left: { kind: "party", name: displayThreadTitle(t, decisions.direct.get(question.threadId)) ?? question.threadId, relation: "sender" } },
    target: live ? { kind: "open", open: opener => model.openInPanel({ kind: "human-question", id: question.id, question, binding }, panelFocusReturn(opener), true) } : { kind: "none" },
  }));
  return { t, subject: "for-you",
    spec: { title: t("panel.forYou"), rows, state: card.state, count: card.count, headingRef: runtime.forYouHeading } } as const;
}

function useInspectorThreadRequests(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  const handle = runtime?.panelHandle;
  const pages = handle?.panelReads.replies;
  useEffect(() => pages?.observe(context), [pages, context]);
  const decisions = runtime?.publication?.decisions;
  // Recipients are held, as before; the owed senders are read when another owner holds them (Studio issue 612).
  const recipients = useThreadRows(runtime?.model.data, [...new Set(decisions?.cards.asked_by.rows.flatMap(({ recipient }) => recipient.kind === "thread" ? recipient.thread_id ?? [] : []))]);
  const senders = useThreadRows(runtime?.model.data, [...new Set(decisions?.cards.owed_by.rows.flatMap(({ sender }) => sender.thread_id ?? []))], false);
  if (!runtime || !decisions) return null;
  const { model } = runtime;
  const props = { model, context, live: runtime.actions === context, visible: runtime.visible, pages, details: handle?.detail.value.value, decisions };
  const peers = { owed_by: senders, asked_by: recipients };
  return (["owed_by", "asked_by"] as const).map(side => ({ t: model.t.value, subject: side, language: model.lang.value,
    clock: runtime.visible ? model.now : undefined, spec: replySection({ ...props, side, peers: peers[side] }) }));
}

function useInspectorWork(context: ThreadContext): ReturnType<ThreadPart> {
  const binding = useContext(MountedConversation);
  const runtime = useContext(InspectorRuntime);
  const handle = runtime?.panelHandle;
  useEffect(() => {
    if (!handle) return;
    handle.setWorkActive(true);
    return () => handle.setWorkActive(false);
  }, [handle]);
  const readers = handle?.panelReads;
  useEffect(() => readers?.observeShells(context), [readers, context]);
  const requestStop = useContext(RequestShellStop);
  const claim = useContext(PanelFailure);
  if (!runtime || !handle) return null;
  const { model, jumpQueued } = runtime;
  const t = model.t.value;
  const live = runtime.actions === context;
  const card = runtime.publication?.activity.work;
  const runId = runtime.publication?.activity.runId;
  const open = (id: string, opener: HTMLButtonElement, kind: "step" | "message" = "step") => model.openInPanel({ kind, id }, panelFocusReturn(opener), true);
  const rows: ListRowSpec[] = [];
  const modelStepTitle = t("work.modelResponding");
  const runLabel = card?.modelStep ? card.modelStep.model || modelStepTitle : undefined;
  if (card?.modelStep) {
    rows.push({ family: "list", id: "model-step", title: modelStepTitle, mark: { kind: "thread-status", state: "running" },
      line2: card.modelStep.model ? { left: { kind: "scope", name: card.modelStep.model } } : undefined, target: { kind: "none" } });
  }
  for (const row of card?.work.running ?? []) {
    const foreground = card?.shells.get(row.id)?.foreground;
    // Placed by the running shell, as on its detail page; blocked by the lost connection (#603).
    const menu = live && binding?.context === context && binding.shellActivity.isRunning(row.id) ? { label: t("action.shellMenu"), items: shellActionEntries(model, binding, row.id, row.command ?? row.label, requestStop, claim).map(({ key, ...entry }) => ({ id: key, ...entry })) } : undefined;
    rows.push({ family: "list", id: row.id, title: row.label, menu,
      mark: { kind: "execution", icon: "work.terminal", status: "running", command: row.command?.trim() !== row.label ? row.command : undefined,
        time: row.startedAt ? { kind: "elapsed", start: row.startedAt } : undefined,
        placement: foreground === undefined ? undefined : foreground ? "foreground" : "background" },
      target: live ? { kind: "open", open: opener => open(row.id, opener) } : { kind: "none" } });
  }
  for (const row of card?.work.pending ?? []) {
    const holder = live ? model.panelMessageHolder(context, row.id) : undefined;
    const executionId = holder?.kind === "foreground_shell" ? holder.execution_id : undefined;
    const heldBy = executionId ? { kind: "shell" as const, label: card?.work.running.find(item => item.id === executionId)?.label }
      : holder?.kind === "run_completion" ? { kind: "run" as const, label: runLabel } : undefined;
    rows.push({ family: "list", id: row.id, title: row.label || t("work.pending"), mark: { kind: "thread-status", state: "waiting" },
      pendingInput: { holder: heldBy },
      line2: !heldBy || row.startedAt ? { left: !heldBy ? { kind: "delivery", state: row.state } : undefined,
        right: row.startedAt ? { kind: "clock-time", iso: row.startedAt } : undefined } : undefined,
      control: executionId ? { kind: "icon", icon: "output.openDetails", label: t("panel.openExecution"), run: opener => { if (opener) open(executionId, opener); } } : undefined,
      target: live ? { kind: "open", open: opener => { if (!jumpQueued(row.id)) open(row.id, opener, "message"); } } : { kind: "none" } });
  }
  // "Stop everything" is placed by its Run; the lost connection blocks it, in the menu and at the send (#603).
  const stopBlocked = model.connection.value !== "connected";
  return { t, subject: "work", language: model.lang.value, clock: runtime.visible ? model.now : undefined, spec: {
    title: t("panel.liveWork"), count: card?.count, rows, state: card?.state ?? "loading",
    retry: sectionRetry(live && runtime.panelHandle ? () => runtime.panelHandle?.retryRead("work") : undefined, model.connection.value !== "connected"),
    headingAction: live && runId ? { kind: "menu", label: t("activity.runningActions"), items: [{ id: "stop-run", label: t("action.stopEverythingConfirm"), icon: "action.stop", destructive: true,
      ...menuEntryBlock(stopBlocked ? LOST_CONNECTION : undefined, t),
      run: (opener: HTMLElement | null) => { if (opener && !stopBlocked) runtime.requestRunStop?.({ runId, opener }); } }] } : undefined,
  } } as const;
}

function useInspectorDirectChildren(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime || runtime.model.data.ownerContext !== context.owner) return null;
  const { model } = runtime;
  const t = model.t.value;
  const children = runtime.publication?.children;
  const continuation = children?.continuation;
  // Children is a conditional subject: Core's has_children fact or accepted rows admit it.
  if (!children?.rows.length && children?.known !== true && !continuation) return null;
  const rows = children?.rows.map((row): ListRowSpec => {
    // The child's own summary decides, not the loaded human page (Studio issue 558, fact #3).
    const { category: status, awaiting } = threadAttention(row);
    const mark = status && { kind: "thread-status", state: status.mark, label: t(status.word) } as const;
    const facts = { family: "list" as const, id: row.thread_id, title: displayThreadTitle(t, row) || row.thread_id,
      endCount: awaiting && awaiting.count > 0 ? { count: countFact(awaiting)!, label: t("sidebar.childrenAwaiting", { n: awaiting.count }) } : undefined,
      target: { kind: "link" as const, href: formatRoute({ view: "conversation", threadId: row.thread_id }) } };
    return mark ? { ...facts, mark, value: mark,
      line2: status.mark === "error" && row.excerpt ? { left: { kind: "excerpt", text: row.excerpt } } : undefined } : { ...facts, value: undefined };
  }) ?? [];
  const more = continuation ? { hidden: "unknown" as const, retry: continuation.retry, pending: continuation.pending, ...(continuation.blocked && { blocked: "unavailable" as const }),
    open: () => model.data.loadMoreParentChildren(context, "exclude", continuation.retry ? "retry" : "more") } : undefined;
  const state: SectionState = children?.state ?? "loading";
  const read = children?.readRetry;
  const retry = read && sectionRetry(() => model.data.loadMoreParentChildren(context, "exclude", "retry-read"), read.blocked, read.pending);
  return { t, subject: "direct-children",
    spec: { title: t("panel.directChildren"), state, rows, count: countFact(children?.count), more, retry } } as const;
}

function useInspectorOutputs(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  const model = runtime?.model;
  const live = runtime?.actions === context;
  const readers = runtime?.panelHandle?.panelReads;
  const attachments = readers?.attachments;
  const artifacts = readers?.artifacts;
  const publication = runtime?.publication?.thread.outputs;
  const readAttachments = publication?.attachments !== undefined;
  const readArtifacts = publication?.artifacts !== undefined;
  const detail = model?.panelDetail.value;
  const artifactId = live && detail?.kind === "artifact" ? detail.id : undefined;
  const opened = useInspectorDemand(context, !!runtime?.shown);
  useEffect(() => opened && readAttachments ? attachments?.observe(context) : undefined, [opened, readAttachments, attachments, context]);
  useEffect(() => opened && readArtifacts ? artifacts?.observeList(context) : undefined, [opened, readArtifacts, artifacts, context]);
  const readHistory = opened && publication?.artifacts?.supported && model?.connection.value === "connected";
  useEffect(() => readHistory && artifacts && artifactId ? artifacts.observeHistory(context, artifactId) : undefined, [readHistory, artifacts, context, artifactId]);
  return usePossessionSections({ model, platform: live ? runtime?.artifactPlatform : undefined, attachments, artifacts, live, context, publication, removal: runtime?.removal, attachmentHeading: runtime?.attachmentHeading });
}

function useInspectorUsage(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  const model = runtime?.model.data.ownerContext === context.owner ? runtime.model : undefined;
  const demanded = useInspectorDemand(context, !!runtime?.visible);
  return useThreadAnalytics(model, context, demanded, runtime?.panelHandle);
}

function InspectorSettingsScope({ context, sections, runtime, details, saved, action, instance }: {
  context: ThreadContext; sections: readonly InspectorPart[]; runtime: InspectorRuntimeValue;
  details: NonNullable<NonNullable<InspectorRuntimeValue["publication"]>["thread"]["settings"]["details"]>;
  saved: NonNullable<NonNullable<InspectorRuntimeValue["publication"]>["thread"]["settings"]["saved"]>;
  action?: ReturnType<InspectorHandle["captureSavedSettings"]>; instance?: string;
}) {
  const { model, onChangeOwner } = runtime;
  const live = runtime.actions === context;
  const destination = live ? runtime.destination : undefined;
  const settings = useThreadSettingsPanel({ model, details, saved, action, cwdSupported: model.config.agentCwdSupported(saved.connection ?? ""),
    destination: destination?.field === "instructions" ? undefined : destination, onChangeOwner: live ? onChangeOwner : undefined, readOnly: !live });
  const instructions = useThreadInstructions({ model, thread: details.thread_id, revision: saved.detail_revision, enabled: live, canWrite: () => action?.isCurrent() === true });
  useLayoutEffect(() => {
    if (destination?.field !== "instructions" || destination.thread !== details.thread_id || destination.instance !== instance) return;
    const heading = instructions.heading.current;
    if (!heading) return;
    ownedScrollport("inspector", heading.closest<HTMLElement>("#panel-page-thread"))?.reveal(heading);
    heading.focus({ preventScroll: true });
    destination.consume();
  }, [destination, details.thread_id, instance]);
  return <InspectorRuntime.Provider value={{ ...runtime, settings: live ? [settings.section, instructions.section] : [settings.section] }}>
    <InspectorTab context={context} sections={sections} parts={inspectorParts} />
    <SettingPathPicker picker={settings.picker} />{live && <InstructionOverlay {...instructions.overlay} />}
  </InspectorRuntime.Provider>;
}

function useInspectorSettings(): ReturnType<ThreadPart> {
  const runtime = useContext(InspectorRuntime);
  if (!runtime) return null;
  return runtime.settings ?? { t: runtime.model.t.value, subject: "thread-settings", spec: {
    title: runtime.model.t.value("threadSettings.tab"), rows: [],
    state: subjectState({ loaded: false, firstLoading: true, error: runtime.publication?.thread.settings.error,
      readiness: runtime.model.connection.value === "connected" ? "ready" : "unavailable" }),
  } };
}

function useInspectorAutomation(context: ThreadContext) {
  const runtime = useContext(InspectorRuntime);
  const model = runtime?.model;
  const handle = runtime?.panelHandle;
  const live = runtime?.actions === context;
  const readers = handle?.panelReads;
  const commands = readers?.commands;
  const card = runtime?.publication?.thread.automation;
  if (!model || !commands || !card) return null;
  return [...runtime?.definitions ?? [], contextCommandsSection({ model, pages: commands, live, context, publication: card.commands })];
}

export function OrderedHistory({ model, binding, win, t, openThreadSettings, reveal, covered }: { covered?: boolean; model: AppModel; binding: ConversationBinding; win: ConversationBinding["longReader"]["value"]; t: AppModel["t"]["value"]; openThreadSettings?: OpenThreadSettings; reveal?: { current: ((node: HTMLElement) => void) | undefined } }) {
  return <>{!win && model.ownSendTail(binding.threadId).map(row => renderOwnSend(model, row, openThreadSettings))}<ConversationHistoryView t={t} history={!win ? { kind: model.historySupport === "unsupported" ? "unsupported" : "loading" } : {
    kind: "window", content: <><ReplyAnnouncement win={win} t={t} /><WindowedScroll model={model} win={win} reveal={reveal} hasOwnSend={model.conversationHasOwnSend(binding.threadId)}
      renderAcceptedView={snapshot => <SavedWindowContent binding={binding} model={model} snapshot={snapshot} openThreadSettings={openThreadSettings} />}
      onVisibleNodes={(snapshot, ids) => win.setVisibleRequestNodes(snapshot, covered ? [] : ids)}
      onVisibleHistoryRange={(snapshot, demand) => win.setVisibleBranchRange(snapshot, covered ? undefined : demand)} /></>,
  }} /></>;
}

export function Conversation({ enrolled, owners, ...props }: ConversationProps & { enrolled?: EnrolledRoute; owners?: OwnerSwitch }) {
  if (enrolled) return <EnrolledConversationBinding model={props.model} route={enrolled} owners={owners} />;
  return <ConversationColumns {...props} />;
}

function ConversationColumns(props: ConversationProps) {
  const { model, surface, ownerLabel, inspectorLayout = defaultConsoleLayout.rightSidebar, layoutContext, panelCollapsed = false,
    panelView: suppliedPanel, panelPlacement, rightPanel, onPanelWidth, previewPanelWidth, onRenameThread, onExpandDockedPanel } = props;
  const t = model.t.value;
  const [{ sheetLabel, shellStop, destination: requestedDestination }, dispatch] = useReducer(transitionConversationSurface, {});
  const layout = useContext(SectionLayoutContext);
  const slot = useRef<HTMLDivElement>(null);
  const { paint, draggedTab } = useConversationTabDrag(slot, model, !layout?.narrow);
  const [preview, setPreview] = useState<{ line: ArrangementLine; beforeSize: number }>();
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const directory = model.data.ownerDataDir.value;
  useLayoutEffect(() => {
    const node = slot.current;
    if (!node) return;
    const measure = () => {
      const box = node.getBoundingClientRect();
      const width = box.width - (dock?.getBoundingClientRect().width ?? 0);
      if (layout?.narrow || width > 0) model.setConversationSize({ width: layout?.narrow ? 0 : width, height: layout?.narrow ? 0 : box.height });
    };
    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(node);
    if (dock) observer.observe(dock);
    return () => observer.disconnect();
  }, [model, layout?.narrow, dock]);
  const { projection: projected, threadPane, thread } = model.conversationView(!!layout?.narrow);
  const arrangement = model.arrangement.value;
  const moved = projected && preview && reduceArrangement(arrangement, undefined,
    { kind: "resize", size: projected.size, ...preview });
  const shown = projected && moved && moved !== arrangement ? project(moved, projected.size) : projected;
  const selectedSurface = shown || (surface.kind === "admitted" && surface.binding.threadId !== thread) ? model.conversationSurface(thread) : surface;
  const selectedBinding = selectedSurface.kind === "admitted" ? selectedSurface.binding : undefined;
  const panelView: ConversationPanel = suppliedPanel ?? { kind: selectedBinding ? "docked" : "absent" };
  const phonePanel = panelView.kind === "sheet-open";
  const hasApp = (nodes: ConsoleLayout["rightSidebar"]): boolean => nodes.some(node => typeof node !== "string"
    && ("name" in node || hasApp(node.children)));
  const inspectorPlaced = panelView.kind !== "absent" || !!layoutContext && hasApp(inspectorLayout);
  const paneViewers = useRef(new Map<ConversationBinding, OpenImageViewer>());
  const registerViewer = useCallback((binding: ConversationBinding, open: OpenImageViewer) => {
    paneViewers.current.set(binding, open);
    return () => { if (paneViewers.current.get(binding) === open) paneViewers.current.delete(binding); };
  }, []);
  const openInspectorImage: OpenImageViewer | undefined = selectedBinding ? (images, index, opener) => {
    paneViewers.current.get(selectedBinding)?.(images, index, opener);
  } : undefined;
  const setSheetLabel = useCallback((label: string | undefined) => dispatch({ type: "sheet-label", label }), []);
  const owner = ownerScope(model.data);
  const { destination, clearDestination, disclosure, openThreadPanel, openWorkPanel, openPhonePanelIfHidden } = useThreadSettingsDestination({
    instance: scopeInfo(owner)?.instance_id ?? undefined, thread: selectedBinding?.threadId,
    tab: model.panelTab.value, requestedDestination, dispatch, panel: panelView, panelCollapsed,
    setTab: next => model.setPanelTab(next), onExpandDockedPanel,
  });
  // The inspector can reveal a queued row only in the currently displayed Thread.
  const revealHistory = useMemo((): { current: ((node: HTMLElement) => void) | undefined } => ({ current: undefined }), [thread]);
  const jumpQueued = (id: string) => {
    if (!thread) return false;
    const row = slot.current?.querySelector<HTMLElement>(`[data-conversation-thread="${CSS.escape(thread)}"] .scroll [data-canonical-queued="${CSS.escape(id)}"]`);
    if (!row) return false;
    if (panelView.kind === "sheet-open") flushSync(panelView.close);
    row.focus({ preventScroll: true });
    revealHistory.current?.(row);
    return true;
  };
  const changeSettingOwner = (field: RoutedThreadSetting) => {
    // The composer is outside the modal phone panel. Release the modal before its search takes focus.
    if (panelView.kind === "sheet-open") flushSync(panelView.close);
    if (field === "title") onRenameThread?.();
    else model.openModelPicker();
  };
  const shellStopReturnFocus = useRef<HTMLElement | null>(null);
  const requestShellStop = (target: ShellStopTarget) => {
    shellStopReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dispatch({ type: "shell-stop", target });
  };
  const closeShellStop = () => dispatch({ type: "shell-stop", target: undefined });
  const positioned = !!shown && shown.panes.length > 1;
  const singleHost = useRef<string>();
  if (!arrangement?.split) singleHost.current = model.selectedId.value;
  const position = ({ x, y, width, height }: ProjectedPane | ArrangementLine): JSX.CSSProperties =>
    ({ position: "absolute", left: x, top: y, width, height });
  // Until the phone has its own open documents (#734 cut 5), one tab list of every document stands above it while an App is open.
  const ids = layout?.narrow ? arrangementIds(arrangement) : [];
  const route = model.route.value;
  const shownDoc = route.appName === undefined ? thread : appDocument(route.appName, route.appQuery);
  const narrowGroup: ProjectedPane | undefined = arrangement && shownDoc && ids.includes(shownDoc) && !ids.every(isThreadDocument)
    ? { column: 0, x: 0, y: 0, width: 0, height: 0, panes: [currentPane(arrangement)], tabs: ids, selected: { ...currentPane(arrangement), tabs: ids, selected: shownDoc } } : undefined;
  const host = (group?: ProjectedPane) => {
    const shownThread = group?.selected.selected ?? thread;
    if (group && shownThread && !isThreadDocument(shownThread)) return <AppDocumentPane key={`app-${group.selected.key}`} model={model} group={group} draggedTab={draggedTab}
      geometry={positioned ? position(group) : undefined} />;
    const active = !group || group === narrowGroup || group.selected.key === threadPane?.key;
    const paneSurface = active ? selectedSurface : model.conversationSurface(shownThread);
    const binding = paneSurface.kind === "admitted" ? paneSurface.binding : undefined;
    // A pane's inspector action opens only once this pane's Thread is the current one.
    const fromPane = (open: () => void) => { if (model.currentFromPane(group?.selected.key, shownThread)) open(); };
    // Preserve the legacy host through owner announcements; additional panes follow their Thread.
    return <ConversationHost key={!arrangement?.split || shownThread === singleHost.current ? "single" : JSON.stringify([directory, shownThread])} model={model} binding={binding} registerViewer={registerViewer}><FromPane.Provider value={fromPane}>
      <ConversationContent model={model} ownerLabel={ownerLabel} surface={paneSurface} hostThread={shownThread} group={group}
        geometry={group && positioned ? position(group) : undefined} revealHistory={active ? revealHistory : undefined}
        openThreadPanel={(tab, field) => fromPane(() => openThreadPanel(tab, field, shownThread))} openWorkPanel={() => fromPane(openWorkPanel)} draggedTab={draggedTab} panelView={active ? panelView : { kind: "absent" }} />
    </FromPane.Provider></ConversationHost>;
  };
  const separator = (line: ArrangementLine, displayed: ArrangementLine, group: ProjectedPane) => {
    const side = line.dimension;
    const key = `line-${side}-${line.before[0]}`;
    if (!line.adjustable) return <div key={key} class="conversation-passive-line" style={position(displayed)} aria-hidden="true" />;
    const total = line.beforeSize + line.afterSize;
    const min = side === "row" ? MIN_ROW : MIN_COLUMN;
    const surface = side === "row" && model.conversationSurface(group.selected.selected);
    return <LayoutSeparator key={key} side={side} label={model.t.value(side === "row" ? "convo.resizeRows" : "convo.resizeColumns")}
      controls={`conversation-pane-${group.selected.key}`} width={line.beforeSize} min={min} max={Math.max(min, total - min)}
      style={position(displayed)} composerAbove={!!surface && surface.kind === "admitted" && !surface.error}
      cut={projected} onPreview={beforeSize => setPreview(beforeSize === undefined ? undefined : { line, beforeSize })}
      onWidth={beforeSize => model.conversationTabAct({ kind: "resize", size: projected!.size, line, beforeSize })} />;
  };
  return <RequestShellStop.Provider value={requestShellStop}><OpenPhonePanelIfHidden.Provider value={openPhonePanelIfHidden}><div class="conversation-columns" data-positioned={positioned || undefined} ref={slot}>
    {shown ? shown.panes.flatMap((group, i) => {
      const next = shown.panes[i + 1];
      const side = next?.column === group.column ? "row" : "column";
      const line = next && shown.lines.findIndex(line => line.dimension === side && line.before.includes(group.selected.key));
      return line !== undefined && line >= 0 ? [host(group), separator(projected!.lines[line]!, shown.lines[line]!, group)] : [host(group)];
    }) : [host(narrowGroup)]}
    {inspectorPlaced && <ConversationInspectorFrame t={t} placement={panelPlacement} inspector={panelView.kind === "docked" ? setDock : undefined} panelView={panelView}
      panelCollapsed={panelCollapsed} panelBounds={rightPanel} resizePanel={onPanelWidth} previewPanel={previewPanelWidth} sheetLabel={sheetLabel}
      focusSheetClose={!!(selectedBinding && phonePanel && model.panelDetail.value?.activityRowOnPhone)}
      panel={<MountedConversation.Provider value={selectedBinding}><PanelFailure.Provider value={phonePanel ? panelView.claimFailure : undefined}>
        <RightPanel model={model} binding={panelView.kind === "absent" ? undefined : selectedBinding} opening={selectedSurface.kind === "pending"} exposed={panelView.kind === "docked" || phonePanel}
          layout={inspectorLayout} layoutContext={layoutContext} phone={phonePanel || undefined} panelCollapsed={phonePanel ? false : panelCollapsed}
          jumpQueued={jumpQueued} disclosure={disclosure} onSheetActiveLabel={phonePanel ? setSheetLabel : undefined} openImage={openInspectorImage}
          destination={destination} clearDestination={clearDestination} onChangeOwner={changeSettingOwner} />
      </PanelFailure.Provider></MountedConversation.Provider>} />}
  </div><ConversationTabDragPaint state={paint} />
    <ConversationShellStop t={t} language={model.lang.value} shellStop={shellStop} closeShellStop={closeShellStop}
      returnShellFocus={() => shellStopReturnFocus.current} confirmShellStop={() => { closeShellStop(); shellStop?.confirm?.(); }} />
  </OpenPhonePanelIfHidden.Provider></RequestShellStop.Provider>;
}

function AppDocumentPane({ model, group, geometry, draggedTab }: { model: AppModel; group: ProjectedPane; geometry?: JSX.CSSProperties; draggedTab?: ReadonlySignal<string | undefined> }) {
  const panelId = useId();
  const identify = (id: string) => `${panelId}-${encodeURIComponent(id)}`;
  const several = (model.conversationProjection.value?.panes.length ?? 0) > 1;
  const { key, selected } = group.selected;
  return <AppPane model={model} id={selected} paneId={`conversation-pane-${key}`} geometry={geometry} tabPanel={{ id: panelId, label: identify(selected) }}
    activate={() => model.conversationTabAct({ kind: "focus", pane: key })}
    tabStrip={<ConversationTabStrip model={model} tabs={{ tabs: group.tabs, selected }} draggedTab={draggedTab} panel={panelId} identify={identify} focus={focusConversationTab}
      currentStrip={several ? key === model.arrangement.value?.current : undefined} />} />;
}

type OpenImageViewer = NonNullable<import("preact").ContextType<typeof ImageViewerHost>>;
type RegisterImageViewer = (binding: ConversationBinding, open: OpenImageViewer) => () => void;

function ConversationViewerRegistration({ binding, register }: { binding?: ConversationBinding; register?: RegisterImageViewer }) {
  const open = useContext(ImageViewerHost);
  useLayoutEffect(() => binding && open && register ? register(binding, open) : undefined, [binding, open, register]);
  return null;
}

export function ConversationHost({ model, binding, registerViewer, children }: { model: AppModel; binding?: ConversationBinding; registerViewer?: RegisterImageViewer; children: ComponentChildren }) {
  return <MountedConversation.Provider value={binding}><ConversationAppLinks model={model}><ConversationFileFeedback model={model}><ConversationImageViewer model={model} binding={binding}><ConversationViewerRegistration binding={binding} register={registerViewer} />{children}</ConversationImageViewer></ConversationFileFeedback></ConversationAppLinks></MountedConversation.Provider>;
}

type SliceState = "pending" | "accepted" | "empty" | "unavailable" | "sign_in_needed";
export type HistorySource = { kind: "window"; window: Parameters<typeof OrderedHistory>[0] }
  | { kind: "slice"; model: AppModel; scope: string; nodes: readonly HistoryItem[]; state: SliceState; total?: number; failure?: { message?: string; retry(): void } };

export function ConversationHistory({ source }: { source: HistorySource }) {
  return source.kind === "window" ? <OrderedHistory {...source.window} /> : <AcceptedSliceHistory key={source.scope} {...source} />;
}

function AcceptedSliceHistory({ model, scope, nodes, state, total, failure }: Extract<HistorySource, { kind: "slice" }>) {
  const t = model.t.value;
  const plan = useMemo(() => {
    if (!nodes.length) return undefined;
    const projection = projectHistoryExcerpts(nodes, scope);
    return createConversationDisplayPlan({ rows: nodes, scope, generation: 0, revision: undefined, firstOrdinal: nodes[0]?.selection?.ordinal,
      capability: undefined, coverage: "unavailable", projection, canonicalProjection: projection,
      userDecision: { cohortVersion: [], localRegion: { cohort: [], localRows: [], retire: [], tailRows: [] } } });
  }, [nodes, scope]);
  return <HistoryViewport>
    {failure?.message ? <Notice tone="bad" actions={<Button variant="retry" onClick={failure.retry}>{t("action.retry")}</Button>}>{failure.message}</Notice> : null}
    {plan ? <><HistoryTotal t={t} total={total} /><div class="vspace"><SavedConversationItems model={model} nodes={nodes} displayPlan={plan} reserveActionLane /></div></>
      : state === "empty" ? <EmptyHistory t={t} />
      : state === "unavailable" || state === "sign_in_needed" ? <Notice tone="bad" title={t(state === "sign_in_needed" ? "owners.signIn" : "owners.unavailable")} actions={failure && <Button variant="retry" onClick={failure.retry}>{t("action.retry")}</Button>} />
      : state === "pending" && !failure ? <ConversationHistoryView t={t} history={{ kind: "loading" }} /> : null}
  </HistoryViewport>;
}

const NO_HISTORY_ITEMS: readonly HistoryItem[] = [];
function EnrolledConversationBinding({ model, route, owners }: { model: AppModel; route: EnrolledRoute; owners?: OwnerSwitch }) {
  const session = owners?.session.value;
  const observed = session?.historyView.value;
  const context = observed?.context;
  const publication = context?.owner.endpoint === route.endpoint && context?.threadId === route.threadId ? observed : undefined;
  const nodes = publication?.items ?? NO_HISTORY_ITEMS;
  const unavailable = owners ? owners.conversationState(route) : "unavailable";
  const state = nodes.length ? "accepted" : unavailable ?? (publication?.confirmedEmpty ? "empty" : "pending");
  const scope = JSON.stringify([route.endpoint, route.threadId]);
  const failure = publication?.error && session && unavailable !== "sign_in_needed" ? { message: unavailable ? undefined : refusalWords(model.t.value, "read", publication.error), retry: () => session.history.reread() } : undefined;
  return <ConversationSurfaceView t={model.t.value} admitted panelView={{ kind: "absent" }}
    history={{ kind: "slice", model, scope, nodes, state, total: publication?.total, failure }} />;
}

type ConversationProps = { model: AppModel; surface: AppModel["surface"]["value"]; ownerLabel?: string; inspectorLayout?: ConsoleLayout["rightSidebar"];
  layoutContext?: DesignContext; onExpandDockedPanel?: () => void; panelCollapsed?: boolean; rightPanel?: WidthBounds;
  onPanelWidth?: (width: number) => void; previewPanelWidth?: (width: number | undefined) => void; panelView?: ConversationPanel; panelPlacement: PanelPlacement; onRenameThread?: () => void };

function ConversationContent({ model, surface, ownerLabel, hostThread, group, geometry, draggedTab, panelView, revealHistory, openThreadPanel, openWorkPanel }: {
  model: AppModel; surface: ConversationProps["surface"]; ownerLabel?: string; hostThread?: string; group?: ProjectedPane; geometry?: JSX.CSSProperties;
  draggedTab?: ReadonlySignal<string | undefined>; panelView: ConversationPanel;
  revealHistory?: { current: ((node: HTMLElement) => void) | undefined };
  openThreadPanel: ReturnType<typeof useThreadSettingsDestination>["openThreadPanel"]; openWorkPanel(): void;
}) {
  const fromPane = useContext(FromPane);
  const t = model.t.value;
  const binding = surface.kind === "admitted" ? surface.binding : undefined;
  const handle = binding?.handle;
  const win = binding?.longReader.value;
  const openError = (surface.kind === "refused" || surface.kind === "admitted") && surface.error;

  const details = handle?.detail.value.value;
  const context = contextFacts(details, details && model.config.connectionKind(details.connection));
  const root = useRef<HTMLDivElement>(null);
  const focusComposer = () => root.current?.querySelector<HTMLElement>("[data-conversation-composer]") ?? null;
  const hasComposer = !!handle;
  const focusRequested = hostThread !== undefined && model.conversationComposerFocus.value === hostThread;
  const openingTab = useRef<HTMLElement>();
  useLayoutEffect(() => {
    if (!focusRequested) { openingTab.current = undefined; return; }
    const tab = root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    const field = focusComposer();
    if (field && !field.matches(":disabled")) {
      model.conversationComposerFocus.value = undefined;
      if (!openingTab.current || (openingTab.current === tab && document.activeElement === tab)) {
        field.focus({ preventScroll: true });
      }
    } else if (tab && !openingTab.current) {
      openingTab.current = tab;
      tab.focus({ preventScroll: true });
    }
  }, [hasComposer, focusRequested, hostThread, model]);
  const several = (model.conversationProjection.value?.panes.length ?? 0) > 1;
  const tabs = group && (group.tabs.length > 1 || several)
    ? { tabs: group.tabs, selected: group.selected.selected } : undefined;
  const panelId = useId();
  const identify = (id: string) => `${panelId}-${encodeURIComponent(id)}`;
  useLayoutEffect(() => {
    const frame = root.current?.closest<HTMLElement>(".app");
    return hasComposer && frame ? followVisibleViewport(frame) : undefined;
  }, [hasComposer]);
  const diagnostic = win?.diagnostic.value;
  const trial = model.homeTrial?.shown.value;
  const showTrial = trial?.binding === binding ? trial : undefined;
  const keysTrial = model.shortcuts?.trial.value?.record.thread_id === binding?.threadId && !!binding && model.binding.value === binding;
  const historyFallback = !win ? model.historySupport === "unsupported" ? "unsupported" : "loading" : undefined;

  const openSettings: OpenThreadSettings = field => openThreadPanel("settings", field);
  return <ConversationComposerFocus.Provider value={focusComposer}>
    <ConversationSurfaceView t={t} root={root} thread={hostThread} paneId={group && `conversation-pane-${group.selected.key}`} geometry={geometry}
      activate={group && (() => model.conversationTabAct({ kind: "focus", pane: group.selected.key }))} tabStrip={tabs && <ConversationTabStrip model={model} tabs={tabs} draggedTab={draggedTab} currentStrip={several ? group?.selected.key === model.arrangement.value?.current : undefined} panel={panelId} identify={identify} focus={focusConversationTab} />}
      tabPanel={tabs && { id: panelId, label: identify(tabs.selected) }} admitted={!!handle} openError={openError ? refusalWords(t, "read", openError) : undefined} retryOpen={surface.kind === "refused" ? surface.retry : undefined} deleted={surface.kind === "deleted"} pending={surface.kind === "pending"} diagnostic={diagnostic}
      createThread={() => void model.createThread()}
      history={binding && !historyFallback ? {kind:"window", window:{model, binding, win, t, openThreadSettings:openSettings, reveal:revealHistory, covered: !!showTrial || keysTrial}} : undefined}
      historyFallback={historyFallback} trial={keysTrial ? <ConversationKeysTrial model={model} /> : showTrial && <ConversationHomeTrial model={model} trial={showTrial} fromPane={fromPane} openSheet={() => { if (panelView.kind === "sheet-closed") panelView.open(); }} />}
      status={<ConversationStatus key="permanent-conversation-status" model={model} openWork={openWorkPanel} />}
      held={handle && <ConversationHeld model={model} openWork={openWorkPanel} />}
      composer={handle && <ConversationComposer model={model} binding={binding} composerId={`${panelId}-composer`} allowImages allowStop
        focusHistory={() => {
          const history = root.current?.querySelector<HTMLElement>("[data-conversation-history]");
          history?.focus({ preventScroll: true });
          return !!history && history.ownerDocument.activeElement === history;
        }}
        configurationRecovery={<ConnectionRecovery model={model} />}
        start={handle?.savedSettings.value ? <ModelPicker model={model} details={handle.savedSettings.value} onThreadSettings={() => openThreadPanel("settings")} /> : undefined}
        context={<>{ownerLabel && <span class="caption muted" data-composer-owner="">{ownerLabel}</span>}{context ? <ContextRing facts={context} lang={model.lang.value} label={t("context.title")} stateLabel={context.state === "agent" ? undefined : t(`context.state.${context.state}`)} offLabel={t("context.off")} onOpen={() => openThreadPanel("info")} /> : undefined}</>}
      />}
      panelView={panelView} />
  </ConversationComposerFocus.Provider>;
}
