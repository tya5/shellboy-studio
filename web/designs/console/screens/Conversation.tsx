import { defaultConsoleLayout, type InspectorTabPart } from "../layout";
import { Region, layoutApp } from "../layout/region";
import type { ConsoleLayout } from "../../../ui-core/src/layout";
import type { DesignContext } from "../../../ui-core/src";
import { workRegions } from "../../../ui-core/src/work";
import { childPageKey } from "../../../data/src/store";
import { activityStatus, type ArtifactObservation, type AttachmentSection, type ReplyPages, type ThreadContext, type ThreadHandle } from "../../../data/src";
import { panelDecisions } from "../../../ui-core/src/panel-decisions";
import { InspectorTab, conversationInspectorChildren, conversationInspectorLayout, type InspectorPart, type ThreadPart } from "./inspector-layout";
import { InspectorGroup, InspectorRow } from "../system/components";
import { CAPABILITY_HISTORY_WINDOW_PLACEMENT } from "../../../data/src/store";
import { ConversationFileFeedback, ConversationFileLinks } from "./ConversationFileLink";
import { useThreadSettingsDestination } from "./thread-settings-destination";
import { Instructions } from "./Instructions";
import { CompactionInputCell, compactionKindLabel } from "./compaction-cells";
import { CompactValue } from "../system/components/CompactValue";
import { acceptedHistoryItems, assistantTextMembership } from "./accepted-history-items";
import { SavedMessageView, AcceptedHistoryNotes, ConversationHistoryView, ConversationSurfaceView, type ConversationPanel } from "./ConversationSurfaceView";
import { transitionConversationSurface, type ShellStopTarget } from "./conversation-surface-state";
import { renderSpeakerFacts, SidePanelReplyRow, SidePanelReplySection, SidePanelWorkRow, SidePanelWorkSection, workListSections } from "./SidePanelLists";
import { panelFocusReturn, SidePanelBack, SidePanelBinding } from "./SidePanelBinding";
import { ImageThumbnail } from "../system/components/Composer";
import { ConversationComposer, UnconfirmedSendNotice } from "./ConversationComposer";
import { readWorkSummaryEdges, workSummaryCounts, workSummaryEdges, type WorkSummaryCounts } from "../../../ui-core/src/work-summary-counts";
import { HistoryBodies } from "../../../ui-core/src/history-bodies";
import { ClockElapsed, ClockTime, useClockText } from "./clock-display";
import { PanelSection, panelReadStatus, panelContinuation } from "./PanelSection";
import { SchedulePanel } from "./SchedulePanel";
import { OwnerDiagnostic } from "./OwnerDiagnostic";
import { ReplyAnnouncement } from "./ReplyAnnouncement";
import { External, FIRST_SETUP_GUIDE } from "./SetupParts";
import { tokenTotal } from "./usage-label";
import { ArtifactDetail, ArtifactList, useArtifactReveal } from "./ArtifactPanel";
import { CAPABILITY_ARTIFACTS, CAPABILITY_ATTACHMENT_PAGE } from "../../../data/src";
import {messageRelationship} from "../../../ui-core/src/sender-display";
import { capturedWorkElementDisplay, capturedWorkExecutionDisplay, type WorkElementDisplay } from "../../../ui-core/src/work-element-display";
import { WorkElementRow, formatWorkElementDisplay } from "../system/components/WorkElementRow";
import { Disclosure } from "../system/components/Disclosure";
import type { HandoffRecord } from "../../../data/src/handoff";
import { speakerOf, type Speaker } from "../../../ui-core/src/conversation";
import { CANONICAL_CASES, scopeIssuedWorkFacts, type CanonicalCase, projectHistoryWindowItems, projectSavedItems, withPresentationContainers, normalizeLiveWorkFacts, projectOwnedHandoffFacts, workDisplayMetadata, type NormalizedSavedItem } from "../../../ui-core/src/conversation-items";
import type { HistoryItem, AttemptOutputLimit } from "../../../data/src/protocol";
import { Markdown } from "../system/components/Message";
import { ConversationAppLinks } from "./ConversationAppLink";
import type { RecoveryRunTarget } from "../../../ui-core/src/model";
import type { WindowAcceptedSnapshot } from "../../../ui-core/src/window";
import type { ConversationDisplayPlan } from "../../../ui-core/src/conversation-display-plan";
import { createContext, type ComponentChildren, type Ref } from "preact";
import { Cancel } from "../../../data/src/operations";
import { useRowMenu } from "../system/components/useRowMenu";
import type { SavedItemProjection } from "../../../ui-core/src/conversation-items";
import { ConversationItems, type ConversationItem, type ConversationToolSummary, type ConversationWorkGroup } from "./ConversationItems";
import { ConversationStatusView } from "./ConversationStatusView";
export { statusCharacter } from "./ConversationStatusView";
import { computed, effect } from "@preact/signals-core";
import { memo } from "preact/compat";
import { flushSync } from "preact/compat";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { activityLabel, collectExecutionSteps, excludedUsageLabel, toolLabel, activityStatusLabel, renderOutput, projectStderrLines, type OutputLine, formatClock, formatDuration, formatRoute, formatNumber, formatTokens, type UsageFacts, formatCount, errorMessage, parseTime, type AppModel, type ConversationRow, type StepRow as Step } from "../../../ui-core/src";
import { ThreadSettingsPanel, type RoutedThreadSetting, type SettingsDestination } from "./ThreadSettingsPanel";
import { WindowedScroll } from "./WindowedScroll";
import { BranchMark } from "../system/components/BranchMark";
import { Button, IconButton } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { ContextRing } from "../system/components/ContextRing";
import { DataTable } from "../system/components/DataTable";
import { Section, SectionRow } from "../system/components/Section";
import { ModelPicker } from "../system/components/ModelPicker";
import { EmptyState } from "../system/components/EmptyState";
import { Icon } from "../system/components/Icon";
import { KeyValue } from "../system/components/KeyValue";
import { ListRow } from "../system/components/ListRow";
import { LogBlock } from "../system/components/LogBlock";
import { Message } from "../system/components/Message";
import { Notice } from "../system/components/Notice";
import { QuestionCard } from "../system/components/QuestionCard";
import { RequestParties, type RequestParty } from "../system/components/RequestParties";
import { StatusMark } from "../system/components/StatusMark";
import { StepRow } from "../system/components/StepRow";
import { SummaryStrip } from "../system/components/SummaryStrip";
import { WorkSheet } from "../system/components/WorkSheet";
import { OutputLimitNotice as OutputLimitNoticeRow } from "../system/components/OutputLimitNotice";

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

function SavedAttachmentImage({ model, snapshot, attachment }: { model: AppModel; snapshot?: WindowAcceptedSnapshot; attachment: string }) {
  const owner = model.data.owner.value;
  const handle = model.handle.value;
  const reader = model.longReader.value;
  const thread = handle && reader && snapshot && reader.isCurrentThread(handle) && reader.acceptedView.isCurrent(snapshot) ? handle.threadId : undefined;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const src = model.data.desktop.value && model.connection.value === "connected" && instance && thread && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(attachment)
    ? `/composer-image-preview/${encodeURIComponent(instance)}/${encodeURIComponent(thread)}/${encodeURIComponent(attachment)}` : undefined;
  const [failed, setFailed] = useState<string>();
  const t = model.t.value;
  return src && failed !== src
    ? <ImageThumbnail src={src} name={t("composer.images.saved")} onError={() => setFailed(src)} />
    : <span class="caption muted">{t("composer.images.unavailable")}</span>;
}

export function SavedConversationItems({ model, displayPlan, trailing, nodes, snapshot, localRegion, openThreadSettings }: {
  model: AppModel; displayPlan: ConversationDisplayPlan; nodes: readonly HistoryItem[]; snapshot: WindowAcceptedSnapshot;
  trailing?: ComponentChildren; localRegion?: Parameters<typeof ConversationItems>[0]["localRegion"];
  openThreadSettings?: OpenThreadSettings;
}) {
  const { entries, workGroups, sequence } = displayPlan;
  const { planByKey, planItems } = useMemo(() => acceptedHistoryItems(entries), [entries]);
  const ordinalByNode = useMemo(() => new Map(nodes?.flatMap(row => row.node_id && row.selection?.ordinal !== undefined ? [[row.node_id, row.selection.ordinal] as const] : [])), [nodes]);
  const t = model.t.value;
  const shells = model.shells.value;
  const savedSteps = useMemo(() => collectExecutionSteps(nodes ?? [], shells), [nodes, shells]);
  const savedExecutionIds = useMemo(() => new Set(savedSteps.map(step => step.executionId)), [savedSteps]);
  const liveSteps = useMemo(() => model.conversation.value.flatMap(row => row.type === "steps" ? row.steps : []).filter(step => !savedExecutionIds.has(step.executionId)), [model.conversation.value, savedExecutionIds]);
  const allSteps = useMemo(() => [...savedSteps, ...liveSteps], [savedSteps, liveSteps]);
  const [openRecords, setOpenRecords] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [openMemberships, setOpenMemberships] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const memberships = useMemo(() => new Set(workGroups.map(group => group.key)), [workGroups]);
  useLayoutEffect(() => {
    const records = new Set(planItems.filter(item => item.source.kind === "record").map(item => item.key));
    setOpenRecords(previous => {
      const kept = new Map([...previous].filter(([key]) => records.has(key)));
      return kept.size === previous.size ? previous : kept;
    });
    setOpenMemberships(previous => {
      const kept = new Map([...previous].filter(([key]) => memberships.has(key)));
      return kept.size === previous.size ? previous : kept;
    });
  }, [planItems, memberships]);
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
  const groupOpen = useMemo(() => new Map(workGroups.map(group => [group.key,
    openMemberships.get(group.key) ?? (groupProjection.itemsByGroup.get(group.key) ?? []).some(item => item.classification?.openPolicy !== "closed"),
  ])), [workGroups, groupProjection, openMemberships]);
  const hidden = (item: ConversationItem) => {
    const group = groupProjection.groupForItem.get(item.key);
    return group !== undefined && groupOpen.get(group.key) === false;
  };
  const handle = model.handle.value;
  const reader = model.longReader.value;
  const countScope = useMemo(() => ({}), [snapshot, displayPlan, handle, reader]);
  const [edgeResult, setEdgeResult] = useState<{ scope: object; counts: ReadonlyMap<string, WorkSummaryCounts | undefined> }>();
  const edges = snapshot && displayPlan ? workSummaryEdges(snapshot, displayPlan) : undefined;
  useEffect(() => {
    if (!snapshot || !displayPlan || !handle || !reader || !(edges?.older || edges?.newer)) return;
    const cancel = new Cancel();
    const current = () => model.handle.peek() === handle && reader.acceptedView.isCurrent(snapshot);
    void readWorkSummaryEdges(snapshot, displayPlan, handle.readWindow, model.data.retainedBudget, cancel, current, (key, counts) => {
      setEdgeResult(previous => {
        const next = new Map(previous?.scope === countScope ? previous.counts : undefined);
        next.set(key, counts);
        return { scope: countScope, counts: next };
      });
    });
    return () => cancel.cancel();
  }, [snapshot, displayPlan, handle, reader]);
  const renderWorkGroup = (group: ConversationWorkGroup, children: ComponentChildren, window?: import("./ConversationItems").WindowedWorkGroup) => {
    const groupKey = group.key;
    const steps = stepsByGroup.get(groupKey) ?? [];
    const active = steps.some(step => step.status === "running");
    const failures = steps.filter(step => step.status === "failed").length;
    const edge = edges?.older?.key === group.key || edges?.newer?.key === group.key;
    const settled = edgeResult?.scope === countScope && edgeResult.counts.has(group.key);
    const counts = edge ? (settled ? edgeResult?.counts?.get(group.key) : undefined)
      : workSummaryCounts(group, groupProjection.itemsByGroup.get(groupKey) ?? []);
    const pending = counts === undefined ? t(settled ? "work.summary.countUnavailable" : "work.summary.counting") : undefined;
    const { tools = 0, reasoning = 0, notifications = 0, interrupted = 0, notShown = 0 } = counts ?? {};
    const facts = [
      {n:tools,icon:"work.tool",label:t(tools === 1 ? "tools.countOne" : "tools.count",{n:tools})},
      {n:reasoning,icon:"work.reasoning",label:t(reasoning === 1 ? "work.summary.reasoningOne" : "work.summary.reasoning",{n:reasoning})},
      {n:notifications,icon:"work.notification",label:t(notifications === 1 ? "work.summary.notificationOne" : "work.summary.notification",{n:notifications})},
      {n:interrupted,icon:"work.interruption",label:t("work.summary.interrupted",{n:interrupted}),exception:true,problem:true},
      {n:notShown,icon:"work.unsupported",label:t("work.summary.notShown",{n:notShown}),exception:true},
    ] as const;
    const stateLabel = active ? t("status.running") : failures ? activityStatusLabel(t,"failed") : undefined;
    const label = pending ?? (facts.filter(f=>f.n).map(f=>f.label).join(" · ") || t("work.textUnavailable"));
    const first = planByKey.get(group.firstMemberKey)?.entry.item;
    const open = groupOpen.get(group.key);
    const headingAnchor = window && !open ? first : undefined;
    return <Disclosure class="step step-group" open={open} data-windowed-work={window ? "" : undefined} data-work-group={group.key} data-key={group.key} data-heading-anchor-key={group.firstMemberKey} data-heading-member-keys={JSON.stringify(group.memberKeys)} onToggle={event => {
      const open = event.currentTarget.open;
      setOpenMemberships(previous => {
        const next = new Map([...previous].filter(([key]) => memberships.has(key)));
        next.set(group.key, open);
        return next;
      });
    }}><summary ref={window?.headingRef} data-viewport-key={window?.headingRef ? `heading:${group.key}` : undefined} data-windowed-heading={window ? "" : undefined} data-item-key={headingAnchor?.key} data-node={headingAnchor?.source.nodeId} data-work-heading="" aria-label={`${t("work.group")}: ${label}${stateLabel ? ` · ${stateLabel}` : ""}`}><Icon role="work.group" /><span class="tool-group-label b4-facts">{pending ? <span class="muted">{pending}</span> : null}{facts.filter(f=>f.n && !("exception" in f)).map(f=><span key={f.icon}>{f.label}</span>)}</span><span class="b4-facts b4-exceptions">{facts.filter(f=>f.n && "exception" in f).map(f=><span key={f.icon} class={"problem" in f ? "b4-problem" : "muted"}>{f.label}</span>)}</span>{active ? <StatusMark shell status="running" label={t("status.running")} /> : stateLabel ? <span class="b4-problem">{stateLabel}</span> : null}</summary><div class="step-group-list">{children}</div></Disclosure>;
  };
  const workRow = (item: ConversationItem) => {
    const bundle=capturedWorkElementDisplay(item, planByKey.get(item.key)?.entry.work);
    if(!bundle)return <div data-work-display-unavailable="">{t("work.textUnavailable")}</div>;
    const display=formatWorkElementDisplay(bundle);
    if(bundle.detailPolicy!=="none"&&bundle.detailPolicy!=="unavailable")return null;
    return <WorkElementRow display={display} anchorKey={item.key} detailPolicy={bundle.detailPolicy}/>;
  };
  return <ConversationItems items={planItems} ordinalByNode={ordinalByNode} groupOpen={groupOpen} sequence={sequence} workGroups={workGroups}
    isItemAbsent={item => {
      const planned = planByKey.get(item.key);
      return planned?.membership === "empty-saved" || planned?.entry.groupOnly === true;
    }} localRegion={localRegion} renderWorkGroup={renderWorkGroup} trailing={trailing}
    renderItem={item => {
      if (item.source.kind === "attachment") return <SavedAttachmentImage model={model} snapshot={snapshot} attachment={item.source.attachmentId} />;
      const presentation = planByKey.get(item.key);
      const displayEntry = presentation?.entry;
      const displayText = item.source.kind === "text" && "domain" in item.source && item.source.namespace === "handoff" ? item.source.text : displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-canonical" || displayEntry?.body.kind === "typed-partial" ? displayEntry.body.text : undefined;
      if (item.placedReply?.user) return <div class="caption muted">{t("work.textUnavailable")}</div>;
      const sharedNode = item.source.nodeId ? nodes?.find(node => node.node_id === item.source.nodeId) : undefined;
      if (item.source.kind === "text" || item.source.kind === "user" || item.source.kind === "summary") {
        const node = item.source.nodeId ? nodes?.find(node => node.node_id === item.source.nodeId) : undefined;
        if(presentation?.membership === "content-unavailable" && node)return <BodyReadMessage model={model} node={node} displayText={displayText} />;
        if (!node && "domain" in item.source) {
          const source = item.source;
          const handle = model.handle.value;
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
        const body = nodeAuthoritative ? model.bodyState(node.node_id!) : undefined;
        if (nodeAuthoritative && body?.text !== undefined && !primaryProse) return null;
        const speaker = speakerOf(node);
        const savedLimit = item.source.kind === "text" ? outputLimitNoticeFacts(undefined, workDisplayMetadata(item)?.outputLimit) : undefined;
        return <><ProjectedMessage model={model} node={node} provenance={node.provenance?.message} authorizedText={displayText ?? ""} wholeMessage={wholeMessage} bodyPartial={item.source.kind === "text" && item.source.textComplete === false} bodyUnavailable={!nodeAuthoritative && item.source.kind === "text" && item.source.textComplete === false} nodeAuthoritative={nodeAuthoritative} row={{ type: "message", id: node.node_id!, itemIdentity: nodeAuthoritative ? undefined : item.source.kind === "text" ? item.source.itemIdentity : undefined, speaker, text: displayText ?? "", truncated: false, at: node.provenance?.created_at }} />{savedLimit ? <OutputLimitNotice model={model} fact={savedLimit} openThreadSettings={openThreadSettings} /> : null}{(item.source.kind === "text" || item.source.kind === "user" || item.source.kind === "summary") && (displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-partial") && body?.text === undefined ? <div class="caption muted" data-item-partial="">{t("history.partialMessage")}</div> : null}</>;
      }
      if (item.source.kind === "tool") {
        const ids = item.source.executionIds ?? (item.source.executionId ? [item.source.executionId] : []);
        const steps = allSteps;
        const source = item.source;
        const badge = source.compressed ? <span class="caption muted" data-tool-compressed="">{t("work.compressed")}</span> : null;
        return <div data-tool-call-id={source.callId} data-tool-detail-unavailable={source.detailUnavailable ? "true" : undefined}>{badge}{!ids.length ? <div class="caption muted" data-execution-unavailable="">{workRow(item)}</div> : ids.map(id => {
          const step = steps.find(step => step.executionId === id);
          const display=capturedWorkExecutionDisplay(item, displayEntry?.work,id);
          return <div key={id} data-execution-id={id}>{hidden(item) ? null : step && display ? <StepView model={model} step={step} display={display} openPolicy={item.classification!.openPolicy} /> : <div class="caption muted" data-execution-unresolved="">{workRow(item)}</div>}</div>;
        })}</div>;
      }
      if (item.source.kind === "ordinaryEmpty") { const savedLimit = outputLimitNoticeFacts(undefined, workDisplayMetadata(item)?.outputLimit); return savedLimit ? <OutputLimitNotice model={model} fact={savedLimit} openThreadSettings={openThreadSettings} /> : <div class="caption muted" data-empty-ordinary="">{t("work.textUnavailable")}</div>; }
      if (item.source.kind === "reasoning" || item.source.kind === "reasoning_unavailable") return <div data-thinking-marker="">{workRow(item)}</div>;
      if (item.source.kind === "interruption") return workRow(item);
      if (item.source.kind === "record") return <div data-internal-records="">{workRow(item)}</div>;
      if (item.source.kind === "unavailable" && sharedNode && (sharedNode.kind === "assistant_response" || sharedNode.kind === "user")) return <div data-items-unavailable-reason={item.source.reason}><BodyReadMessage model={model} node={sharedNode} displayText={displayText} />{item.source.reason ? <div class="caption muted" data-unavailable-reason="">{item.source.reason}</div> : null}</div>;
      if (item.source.kind === "unknown" || item.source.kind === "unavailable") {
        const source=item.source,handle=model.handle.value;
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
  const connection = fact.connection;
  const target = fact.source === "thread_override" && model.data.capabilities.value.includes("thread.settings") && openThreadSettings
    ? () => openThreadSettings("max_tokens")
    : fact.source === "connection" && connection && model.data.capabilities.value.includes("config.edit")
      ? () => model.navigateToSettingFocus({ view: "settings", section: "connections" }, `connections.${connection}.max_tokens`)
      : undefined;
  const limit = fact.sent_max_tokens;
  const limitText = (value: string) => t("convo.outputLimitNotice", { limit: value });
  return <OutputLimitNoticeRow actions={<>{target ? <Button variant="ghost" onClick={target}>{t("convo.outputLimitAction")}</Button> : null}<Button variant="ghost" onClick={() => void model.send(t("convo.continue"))}>{t("convo.continue")}</Button></>}>
    <Icon role="conversation.outputLimit" size="small" /><span>{limit == null ? t("convo.outputLimitNoticeUnknown") : <CompactValue exact={limitText(formatNumber(limit, model.lang.value))} compact={limitText(formatTokens(limit))} />}</span>
  </OutputLimitNoticeRow>;
}

function outputLimitNoticeFacts(live: AttemptOutputLimit | null | undefined, saved?: import("../../../data/src").SavedOutputLimit) {
  const fact = live?.stop ? live : saved?.stop ? saved : undefined;
  return fact ? { stop: true as const, ...(fact.sent_max_tokens !== undefined ? { sent_max_tokens: fact.sent_max_tokens } : {}), ...(fact.source ? { source: fact.source } : {}), ...(fact.connection ? { connection: fact.connection } : {}) } : undefined;
}

function OwnSendContent({model,snapshot,plan,trailing,openThreadSettings}: {model:AppModel;snapshot:WindowAcceptedSnapshot;plan:ConversationDisplayPlan;trailing?:ComponentChildren;openThreadSettings?:OpenThreadSettings}) {
  const renderLocal=(message:import("../../../ui-core/src/model").PendingOwnMessage | Extract<import("../../../ui-core/src/own-send-presentation").PositionedOwnSendRow,{kind:"live"}>)=> { if ("kind" in message) { const fact = outputLimitNoticeFacts(message.outputLimit); return fact ? <OutputLimitNotice model={model} fact={fact} openThreadSettings={openThreadSettings} /> : null; } return <aside data-pending-own-message={message.operationId} data-pending-phase={message.phase} data-canonical-queued={message.messageId} tabIndex={-1}><Message bot={false} who={model.t.value("convo.you")} text={message.text} at={model.t.value(message.phase === "sending" || message.phase === "accepted" ? "composer.pending.waiting" : `composer.pending.${message.phase}`)} copyLabel={model.t.value("code.copy")} copiedLabel={model.t.value("code.copied")}/>
    {model.ownMessageWaitsForShell(message) ? <div class="caption muted">{model.t.value("composer.pending.shellWait")}</div> : null}
    {message.heldAtAcceptance ? <div class="caption muted"><OwnerDiagnostic t={model.t.value} code="held" message={model.t.value("diagnostic.heldAtAcceptance")} hint={message.heldAtAcceptance.hint} operationId={message.heldAtAcceptance.operationId} /></div> : null}
    <QueuedCancel model={model} id={message.messageId} />
    {message.phase==="failed"?<><Button variant="ghost" disabled={!model.canResend(message)} disabledReason={model.t.value("composer.retryUnavailable")} onClick={()=>void model.resend(message)}>{model.t.value("action.retry")}</Button></>:null}</aside>; };
  return <SavedConversationItems model={model} displayPlan={plan} nodes={snapshot.rows} snapshot={snapshot}
    localRegion={plan.localRegion.tailRows.length?{kind:"unqualified",tailRows:plan.localRegion.tailRows,renderRow:renderLocal}:undefined}
    trailing={trailing} openThreadSettings={openThreadSettings}/>;
}

function ConversationOutbox({ model }: { model: AppModel }) {
  const view = model.longReader.value?.acceptedView;
  const snapshot = view?.current;
  const messages = snapshot?.ownerPlacement && view?.isCurrent(snapshot) ? snapshot.displayPlan?.localRegion.localRows : undefined;
  if (!messages?.length) return null;
  return <div data-conversation-outbox="">{messages.map(message => <aside key={message.operationId} data-pending-own-message={message.operationId} data-pending-phase={message.phase} data-canonical-queued={message.messageId} tabIndex={-1}><Message bot={false} who={model.t.value("convo.you")} text={message.text} at={model.t.value(message.phase === "sending" || message.phase === "accepted" ? "composer.pending.waiting" : `composer.pending.${message.phase}`)} copyLabel={model.t.value("code.copy")} copiedLabel={model.t.value("code.copied")}/>
    {model.ownMessageWaitsForShell(message) ? <div class="caption muted">{model.t.value("composer.pending.shellWait")}</div> : null}
    {message.heldAtAcceptance ? <div class="caption muted"><OwnerDiagnostic t={model.t.value} code="held" message={model.t.value("diagnostic.heldAtAcceptance")} hint={message.heldAtAcceptance.hint} operationId={message.heldAtAcceptance.operationId} /></div> : null}
    <QueuedCancel model={model} id={message.messageId} />
    {message.phase==="failed"?<><Button variant="ghost" disabled={!model.canResend(message)} disabledReason={model.t.value("composer.retryUnavailable")} onClick={()=>void model.resend(message)}>{model.t.value("action.retry")}</Button></>:null}</aside>)}</div>;
}

export function SavedWindowContent({ model, snapshot, openThreadSettings }: { model: AppModel; snapshot: WindowAcceptedSnapshot; openThreadSettings?: OpenThreadSettings }) {
  const handle = model.handle.value;
  const acceptedPlan = snapshot.displayPlan;
  const capability = model.longReader.value?.acceptedView.currentCapability;
  if (!acceptedPlan || acceptedPlan.acceptedGeneration !== snapshot.generation || acceptedPlan.revision !== snapshot.revision
    || acceptedPlan.capability !== capability || !(model.longReader.value?.acceptedView.isCurrent(snapshot) ?? false)) return null;
  const notes = <AcceptedHistoryNotes t={model.t.value} unavailable={acceptedPlan.coverage === "unavailable"} overflow={!!handle?.handoffOverflow.value} />;
  if (!snapshot.ownerPlacement) return <OwnSendContent model={model} snapshot={snapshot} plan={acceptedPlan} openThreadSettings={openThreadSettings} trailing={notes} />;
  return <SavedConversationItems model={model} snapshot={snapshot} nodes={snapshot.rows} displayPlan={acceptedPlan} openThreadSettings={openThreadSettings} trailing={notes} />;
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

export function ConversationStatus({ model }: { model: AppModel }) {
  const row = model.selectedRow.value;
  return <ConversationStatusView t={model.t.value} lang={model.lang.value} activity={row?.summary.activity} status={row?.status}
    interruptedByShutdown={row?.summary.latest_run_stop_reason === "app_shutdown"} work={model.work.value} clock={model.now} />;
}

type RunStopTarget = { runId: string; opener: HTMLElement };

function RunStopConfirmation({ model, target, close, confirm }: { model: AppModel; target: RunStopTarget; close: () => void; confirm: (runId: string) => void }) {
  const t = model.t.value;
  const description = useId();
  return <WorkSheet open role="alertdialog" dismissOnOutside={false}
    footerActions={<Button variant="stop-confirm" onClick={() => { close(); confirm(target.runId); }}>{t("action.stopEverything")}</Button>}
    title={t("action.stopEverything")} close={{ label: t("thread.deleteCancel"), placement: "footer", focus: "initial" }} describedBy={description} onClose={close} getReturnFocusTarget={() => target.opener}>
    <p id={description}>{t("action.stopEverythingDescription")}</p>
  </WorkSheet>;
}

function RecoveryStop({ model, action }: { model: AppModel; action: RecoveryRunTarget }) {
  const [target, setTarget] = useState<RunStopTarget>();
  return <>
    <Button variant="stop" onClick={event => setTarget({ runId: action.runId, opener: event.currentTarget })}>{model.t.value("action.stop")}</Button>
    {target ? <RunStopConfirmation model={model} target={target} close={() => setTarget(undefined)} confirm={() => void model.stopRecovery(action)} /> : null}
  </>;
}

function RecoveryNotice({ model }: { model: AppModel }) {
  const recovery = model.recovery.value;
  const t = model.t.value;
  const note = useId();
  if (!recovery) return null;
  const { retry, stop, changeModel } = recovery;
  return <Notice tone="wait" title={t("status.recovery")} actions={<>
    {"target" in retry ? <Button aria-describedby={note} onClick={() => void model.retryRecovery(retry.target)}>{t("action.retry")}</Button> : null}
    {stop ? <RecoveryStop key={JSON.stringify([stop.ownerId, stop.runId])} model={model} action={stop} /> : null}
    {changeModel ? <Button variant="ghost" onClick={() => model.changeRecoveryModel(changeModel)}>{t("recovery.changeModel")}</Button> : null}
    {recovery.configuration ? <ConnectionRecovery model={model} /> : null}
  </>}>
    <OwnerDiagnostic t={t} {...recovery}
      message={recovery.agentFailureReason ? t(`recovery.agentFailure.${recovery.agentFailureReason}`) : recovery.message} />
    {"reason" in retry ? <div>{t(retry.reason)}</div> : <div id={note} data-retry-note>{t("recovery.body")}</div>}
    <div>{t("recovery.continue")}</div>
  </Notice>;
}

type OutputProps = { model: AppModel; id: string; command: string; complete: boolean; boxed?: boolean };

function useOutputBody({ model, id, command, complete, boxed }: OutputProps, inline = false) {
  const [raw, setRaw] = useState(false);
  const [wrap, setWrap] = useState(() => typeof matchMedia === "function" ? matchMedia("(max-width: 899px)").matches : true);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia("(max-width: 899px)");
    const update = () => setWrap(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const t = model.t.value;
  const output = useMemo(() => computed(() => model.outputs.value.get(id)), [model, id]);
  const out = output.value;
  const formatted = useMemo(() => !out || out.expired || out.error ? undefined : renderOutput({
    command, text: out.text, complete: complete && !out.loading,
  }), [command, out?.text, complete, out?.loading, out?.error, out?.expired]);
  const stderr = inline && !out?.expired ? out?.stderr : undefined;
  const projection = useMemo(() => out && stderr ? projectStderrLines(out.text, stderr, formatted) : undefined,
    [out?.text, stderr, formatted]);
  const lines = projection?.lines ?? formatted?.lines;
  const loading = !out || (out.loading && out.text === "");
  const available = !!out?.text && !out.expired;
  const body = loading ? <div class="log muted">{t("details.outputLoading")}</div>
    : out.expired ? <div class="output-reclaimed muted caption" role="note">{t("output.expired")}</div>
    : out.error && !available ? <div class="log muted">{t("details.outputError", { message: out.error })}</div>
    : <>
      <div class={`output-log${wrap ? " output-wrapped" : ""}`}>{lines && !raw ? <OutputLines lines={lines} boxed={boxed ?? false} /> : <LogBlock text={out.text || t("details.outputEmpty")} boxed={boxed ?? false} />}</div>
      {out.error ? <div class="caption muted">{t("details.outputError", { message: out.error })}</div> : null}
    </>;
  return { out, available, body, wrap, setWrap, raw, setRaw, lines, loading, stderrCount: projection?.stderrCount ?? 0 };
}

function OutputActions({ model, text, available, wrap, setWrap, raw, setRaw, lines, title, onDetails }: {
  model: AppModel; text: string; available: boolean; wrap: boolean; setWrap: (update: (value: boolean) => boolean) => void;
  raw: boolean; setRaw: (update: (value: boolean) => boolean) => void; lines?: readonly OutputLine[];
  title?: ComponentChildren; onDetails?: (opener: HTMLButtonElement) => void;
}) {
  const t = model.t.value;
  return <div class={`output-actions${title || onDetails ? " output-header" : ""}`}>
    {title ? <span class="output-heading">{title}</span> : null}
    <IconButton glyph="output.wrap" label={t("output.wrapLines")} tooltip={t(wrap ? "output.wrapOn" : "output.wrapOff")} aria-pressed={wrap} disabled={!available} disabledReason={t("output.noActionText")} onClick={() => setWrap(value => !value)} />
    <CopyButton text={available ? text : ""} label={t("output.copyOutput")} emptyReason={t("output.noActionText")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} />
    {available && lines ? <IconButton glyph="output.format" label={t("output.formatted")} tooltip={t(raw ? "output.formattedOff" : "output.formattedOn")} aria-pressed={!raw} onClick={() => setRaw(value => !value)} /> : null}
    {onDetails ? <IconButton glyph="output.openDetails" label={t("output.openDetails")} onClick={event => onDetails(event.currentTarget)} /> : null}
  </div>;
}

export const Output = memo(function Output(props: OutputProps) {
  const { out, available, body, wrap, setWrap, raw, setRaw, lines, loading } = useOutputBody(props);
  if (!out || loading || out.expired || (out.error && !out.text)) return body;
  return <>
    <OutputActions model={props.model} text={out.text} available={available} wrap={wrap} setWrap={setWrap} raw={raw} setRaw={setRaw} lines={lines} />
    {body}
  </>;
});

const InlineShellOutput = memo(function InlineShellOutput({ onDetails, ...props }: OutputProps & { onDetails: (opener: HTMLButtonElement) => void }) {
  const { out, available, body, wrap, setWrap, raw, setRaw, lines, loading, stderrCount } = useOutputBody(props, true);
  const text = available ? out?.text ?? "" : "";
  const count = useMemo(() => text ? (text.match(/\n/g)?.length ?? 0) + (text.endsWith("\n") ? 0 : 1) : 0, [text]);
  if (out && !loading && !available && !out.expired && !out.error) return null;
  const number = new Intl.NumberFormat(props.model.lang.value);
  const title = !available ? props.model.t.value("details.output") : count === 1 ? props.model.t.value("output.line") : props.model.t.value("output.lines", { n: number.format(count) });
  const stderrLabel = stderrCount > 0 ? props.model.t.value("output.stderrLines", { n: number.format(stderrCount) }) : undefined;
  return <div class="shell-step-output">
    <OutputActions model={props.model} text={text} available={available} wrap={wrap} setWrap={setWrap} raw={raw} setRaw={setRaw} lines={lines} title={<>{title}{stderrLabel ? ` · ${stderrLabel}` : null}</>} onDetails={onDetails} />
    {body}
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

const PhoneMessageActions = createContext(false);
const OpenPhonePanelIfHidden = createContext<(() => void) | undefined>(undefined);
const RequestShellStop = createContext<(target: { executionId: string; command: string }) => void>(() => {});

export function StepView({ model, step, display, openPolicy = CANONICAL_CASES.toolCall.openPolicy }: { model: AppModel; step: Step; display: WorkElementDisplay; openPolicy?: CanonicalCase["openPolicy"] }) {
  const openPhonePanelIfHidden = useContext(OpenPhonePanelIfHidden);
  const t = model.t.value;
  const [full, setFull] = useState<{ id: string; command: string }>();
  const choice = model.toolStepChoices.value.get(step.executionId);
  const open = choice ?? (openPolicy !== "closed");
  useEffect(() => {
    if (!open || (display.detailPolicy!=="actual-safe-typed"&&display.detailPolicy!=="existing-shell-output")) return;
    return model.watchOutput(step.executionId);
  }, [model, open, step.executionId, display.detailPolicy]);
  const readable = display.detailPolicy === "actual-safe-typed" || display.detailPolicy === "existing-shell-output";
  const threadContext = model.handle.value?.context;
  const needCommand = step.commandTruncated || !step.command;
  const fullCommand = full?.id === step.executionId ? full.command : undefined;
  useEffect(() => {
    if (!open || !readable || !needCommand || fullCommand || !threadContext) return;
    const cancel = new Cancel();
    void model.ops.shellCommand(threadContext, step.executionId, { cancel }).then(out => {
      if (out.ok && !cancel.cancelled) setFull({ id: step.executionId, command: out.value });
    });
    return () => cancel.cancel();
  }, [model, open, readable, needCommand, fullCommand, step.executionId, threadContext]);
  // History links carry no exit code; the shell.list fact merged into the step does.
  const merged:WorkElementDisplay=display.state&&display.state.source==="wire"&&step.exitCode!==undefined&&step.status!==undefined?{...display,state:{...display.state,executionStatus:step.status,exitCode:step.exitCode}}:display;
  const formatted=formatWorkElementDisplay(merged);
  const shellDisplay=model.shells.value.has(step.executionId)?{...formatted,iconRole:"work.terminal" as const}:formatted;
  const hasDetail = display.detailPolicy === "actual-safe-typed" || display.detailPolicy === "existing-shell-output";
  const elapsed = useStepDuration(model, step, open && hasDetail);
  if(!hasDetail)return <WorkElementRow display={shellDisplay} anchorKey={step.executionId} detailPolicy={display.detailPolicy}/>;
  const command = fullCommand ?? step.command;
  const summary = [step.description, formatted.contentLabel].find(candidate => candidate?.trim() && candidate.trim() !== step.command.trim() && candidate.trim() !== command.trim())?.trim() ?? t("output.shellSummary");
  const duration = elapsed && step.status === "running" ? t("output.durationSoFar", { duration: elapsed }) : elapsed;
  return <WorkElementRow display={{...shellDisplay, contentLabel: summary, visibleContext: []}} anchorKey={step.executionId} detailPolicy={display.detailPolicy} open={open} onToggle={next => {
    if(next!==open)model.toolStepChoices.value=new Map(model.toolStepChoices.peek()).set(step.executionId,next);
  }}>
    {open ? <div class="shell-step-content">
      {command ? <div class="shell-step-command"><code>{command}</code>{!step.commandTruncated || fullCommand ? <CopyButton text={command} label={t("output.copyCommand")} copiedLabel={t("code.copied")} failedLabel={t("output.copyFailed")} /> : null}</div> : null}
      {step.commandTruncated && !fullCommand ? <p class="muted caption">{t("output.commandExcerpt")}</p> : null}
      <div class="shell-step-facts">
        {step.status ? <StatusMark shell status={step.status} label={activityStatusLabel(t, step.status)} /> : null}
        {typeof step.exitCode === "number" ? <span class="mono">{t("details.exit")} {step.exitCode}</span> : null}
        {duration ? <span class="mono" aria-label={`${t("details.duration")}: ${duration}`}>{duration}</span> : null}
        {step.cwd ? <span class="mono" aria-label={`${t("details.directory")}: ${step.cwd}`}>{step.cwd}</span> : null}
      </div>
      <InlineShellOutput model={model} id={step.executionId} command={command} complete={step.status === "completed" || step.status === "failed" || step.state === "exited"} boxed onDetails={opener => {
        model.openInPanel({ kind: "step", id: step.executionId }, panelFocusReturn(opener), true);
        openPhonePanelIfHidden?.();
      }} />
    </div> : <span hidden />}
  </WorkElementRow>;
}

function allProseNode(node: HistoryItem): boolean {
  return node.items !== null && node.items !== undefined && node.items.length > 0 && node.items.every(item => item.kind === "text");
}

function useDisplayedBody(model: AppModel, nodeId: string, identity?: string) {
  const bodies = model.longReader.value?.bodies;
  useLayoutEffect(() => bodies?.pin(HistoryBodies.key(nodeId, identity)), [bodies, nodeId, identity]);
  return bodies?.get(nodeId, identity);
}

function completeBody(body: ReturnType<typeof useDisplayedBody>): boolean {
  return body?.text !== undefined && body.continuation === undefined && !body.loading && body.error === undefined;
}

function BodyReadMessage({model,node,displayText}:{model:AppModel;node:HistoryItem;displayText:string|undefined}) {
  const nodeAuthoritative = allProseNode(node);
  const itemIdentity = nodeAuthoritative ? undefined : node.items?.find(item => item.kind === "text")?.item_identity;
  const body = useDisplayedBody(model, node.node_id!, itemIdentity);
  const t = model.t.value;
  const at = useClockText(model.localDate, date => formatClock(node.provenance?.created_at, false, date, model.lang.value), [node.provenance?.created_at, model.lang.value]);
  const speaker = speakerOf(node);
  const sender = speakerDisplay(speaker, model);
  return <ConversationFileLinks model={model} node={node}><Message bot={speaker.kind === "shellboy"} who={sender.header ? { ...sender.header, role: t("convo.modelSender") } : sender.label} at={at} text={body?.text ?? displayText ?? ""} copyMessage={(node.items === null || nodeAuthoritative) && completeBody(body) ? t("convo.copyMessage") : undefined} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")}>
    <MessageRelation model={model} id={node.node_id!} provenance={node.provenance?.message} />
    {sender.claim ? <div class="caption">{sender.claim}</div> : null}
    <BodyReadButton model={model} nodeId={node.node_id!} itemIdentity={itemIdentity} typedNode={nodeAuthoritative} unavailable={!nodeAuthoritative && node.items !== null} />
  </Message></ConversationFileLinks>;
}

function BodyReadButton({model,nodeId,itemIdentity,typedNode,unavailable}:{model:AppModel;nodeId:string;itemIdentity?:string;typedNode?:boolean;unavailable?:boolean}) {
  const body=model.bodyState(nodeId,itemIdentity);
  if (unavailable) return <span class="muted caption" data-body-unavailable="">{model.t.value("work.textUnavailable")}</span>;
  return <Button variant="ghost" onClick={() => void model.loadBody(nodeId, typedNode ? { kind: "typed", identity: undefined } : itemIdentity === undefined ? undefined : { kind: "typed", identity: itemIdentity })}>{body?.loading ? model.t.value("convo.loadingBody") : model.t.value("convo.fullMessage")}</Button>;
}

function speakerDisplay(speaker: Speaker, model: AppModel) {
  const t = model.t.value;
  const title = speaker.kind === "model" ? model.senderTitles.values.value.get(speaker.threadId) : undefined;
  return renderSpeakerFacts(speaker, title, t);
}

type CaptionProvenance = NonNullable<HistoryItem["provenance"]>["message"];

function MessageRelation({ model, id, provenance }: { model: AppModel; id: string; provenance?: CaptionProvenance }) {
  const relationship = messageRelationship(model.receivedAsk(id, provenance), id);
  const t = model.t.value;
  if (relationship.kind === "reply") return <div class="caption" data-message-relation="reply">{t("convo.relationReply")} <code>{relationship.requestId}</code></div>;
  if (relationship.kind !== "request") return null;
  return <div class="caption" data-message-relation="request">
    {t("convo.relationRequest")}{relationship.state !== undefined ? <> · {t(`convo.relation.${relationship.state}`)}</> : null}
    {relationship.replyId ? <ReplyBody key={relationship.replyId} model={model} id={relationship.replyId} /> : null}
  </div>;
}

function useExactBody(model: AppModel, id: string | undefined) {
  const handle = model.handle.value;
  const epoch = handle?.liveEpochSignal.value;
  const reader = model.longReader.value;
  const route = model.route.value;
  const bodies = useMemo(() => new HistoryBodies(model.retainedBodies), [model, id, handle, epoch, reader, route]);
  useEffect(() => {
    if (!id || !handle) return;
    const unpin = bodies.pin(HistoryBodies.key(id));
    void model.loadBody(id, undefined, bodies);
    return () => { bodies.dispose(); unpin(); };
  }, [model, id, bodies, handle]);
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

function ProjectedMessage({ model, node, row, authorizedText, wholeMessage, provenance, bodyPartial, bodyUnavailable, nodeAuthoritative }: { node: HistoryItem; provenance?: CaptionProvenance; model: AppModel; row: Extract<ConversationRow, {type:"message"}>; authorizedText: string; wholeMessage?: "inline" | "read"; bodyPartial?: boolean; bodyUnavailable?: boolean; nodeAuthoritative?: boolean }) {
  const t = model.t.value;
  const at = useClockText(model.localDate, date => formatClock(row.at, false, date, model.lang.value), [row.at, model.lang.value]);
  const threadId = model.handle.value?.threadId;
  const phone = useContext(PhoneMessageActions);
  const found = model.rowMarks.value.get(row.id);
  const mark = found && threadId !== undefined ? <BranchMark href={formatRoute({ view: "branches", threadId, nodeId: found.nodeId })} label={found.branches === 1 ? t("branches.markOne") : t("branches.mark", { n: found.branches })} /> : null;
  const senderDisplay = speakerDisplay(row.speaker, model);
  const header = senderDisplay.header ? {...senderDisplay.header,role:t("convo.modelSender")} : senderDisplay.label;
  const body = useDisplayedBody(model, row.id, row.itemIdentity);
  const renderedText = body?.text ?? authorizedText;
  const hasCompleteRead = completeBody(body);
  const canCopy = wholeMessage !== undefined && (hasCompleteRead || body?.text === undefined && wholeMessage === "inline");
  const needsFullRead = wholeMessage === "read" && !hasCompleteRead;
  return (
    <ConversationFileLinks model={model} node={node}><SavedMessageView t={t} phone={phone} threadId={threadId} nodeId={row.id} mark={mark} bot={row.speaker.kind === "shellboy"} who={header} at={at} text={renderedText} copyMessage={canCopy ? t("convo.copyMessage") : undefined} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")}>
      <MessageRelation model={model} id={row.id} provenance={provenance} />
      {row.speaker.kind === "model" ? <div class="caption sender-fact">
        {senderDisplay.claim ? <div>{senderDisplay.claim}</div> : null}
      </div> : senderDisplay.claim ? <div class="caption">{senderDisplay.claim}</div> : null}
      {(needsFullRead || !nodeAuthoritative && (row.truncated || bodyPartial) && body?.text === undefined) ? (
        <span class="more">
          {bodyUnavailable ? <span class="muted caption" data-body-unavailable="">{t("work.textUnavailable")}</span> : <Button variant="ghost" onClick={() => void model.loadBody(row.id, nodeAuthoritative ? { kind: "typed", identity: undefined } : row.itemIdentity === undefined ? undefined : { kind: "typed", identity: row.itemIdentity })}>
            {body?.loading ? t("convo.loadingBody") : t("convo.fullMessage")}
          </Button>}
          {body?.error ? <span class="muted caption">{body.error}</span> : null}
        </span>
      ) : null}
    </SavedMessageView></ConversationFileLinks>
  );
}

/** The one place that fixes the Activity section order: running, pending, services, schedules. Every section is always shown, with an empty line when it has no rows. Attachments are their own tab after it. */
const activitySections = [
  ...workListSections,
  { key: "service", kind: "service" },
  { key: "schedule", kind: "schedule" },
  { key: "context-command" },
] as const;

function PanelPossessions({ model, platform, attachments, artifacts, live, publication, context }: { context: ThreadContext; model: AppModel; attachments: AttachmentSection; artifacts: ArtifactObservation; live: boolean; publication?: NonNullable<NonNullable<InspectorRuntimeValue["publication"]>["thread"]["outputs"]>; platform: ReturnType<typeof useArtifactReveal> }) {
  const t = model.t.value;
  const page = publication?.attachments;
  const state = page && admitsInspectorPage(page, context) ? page : { items: [], loading: true, cursor: undefined };
  const attachmentHeading = useRef<HTMLHeadingElement>(null);
  const committedRemoval = useRef<string>();
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const thread = model.handle.value?.threadId;
  const allowed = live && !!instance && !!thread && model.data.coreManagement.value && model.connection.value === "connected";
  const [selection, select] = useState<{ id: string; name: string; image: boolean; managed: boolean; thread: string; instance: string; opener: HTMLElement }>();
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<{ instance: string; thread: string; error: import("../../../data/src").OpError }>();
  const description = useId();
  const target = selection && selection.thread === thread && selection.instance === instance && allowed ? selection : undefined;
  async function remove() {
    if (!target || pending) return;
    const current = () => {
      const owner = model.data.owner.peek();
      return owner.state === "connected" && owner.info.instance_id === target.instance && model.handle.peek()?.threadId === target.thread;
    };
    committedRemoval.current = target.id;
    setPending(true); setRefusal(undefined);
    const out = await model.ops.attachmentRemove(target.thread, target.id, { selectedInstance: target.instance, canSend: current, onSent() {} });
    if (!out.ok) committedRemoval.current = undefined;
    setPending(false); select(undefined);
    if (!out.ok && current()) setRefusal({ instance: target.instance, thread: target.thread, error: out.error });
    // The existing Thread watch publishes the updated attachment selection.
  }
  return <div class="panel-list" data-panel-list="possessions">
    {!publication?.attachments && publication?.attachmentContinuation?.error ? <Notice tone="bad">{t("panel.attachmentsFailed")}</Notice> : null}
    {!publication?.artifacts && publication?.artifactContinuation?.error ? <Notice tone="bad">{t("activity.listReadFailed")}</Notice> : null}
    {!publication?.artifacts && publication?.artifactContinuation?.cursor ? <Button variant="list-action" label={`${t("artifact.band")}: ${t("panel.attachmentsMore")}`}
      {...panelContinuation(t, publication.artifactContinuation)} onClick={() => void artifacts.list.more()}>{`${t("artifact.band")}: ${t("panel.attachmentsMore")}`}</Button> : null}
    {!publication?.attachments && publication?.attachmentContinuation?.cursor ? <Button variant="list-action" label={`${t("panel.attachments")}: ${t("panel.attachmentsMore")}`}
      {...panelContinuation(t, publication.attachmentContinuation)} onClick={() => attachments.more()}>{`${t("panel.attachments")}: ${t("panel.attachmentsMore")}`}</Button> : null}
    {publication?.artifacts ? <ArtifactList model={model} page={publication.artifacts} onMore={() => void artifacts.list.more()} platform={platform} onSelect={live ? (id, opener) => model.openInPanel({ kind: "artifact", id }, panelFocusReturn(opener), true) : undefined} /> : null}
    {publication?.attachments ? <AttachmentListView t={t} state={state} disconnected={model.connection.value !== "connected"} headingRef={attachmentHeading}>
      {refusal && refusal.thread === thread && refusal.instance === instance && <Notice tone="bad"><OwnerDiagnostic t={t} message={refusal.error.message}
        code={"code" in refusal.error ? refusal.error.code : undefined} hint={refusal.error.kind === "owner" ? refusal.error.hint : undefined} /></Notice>}
      {state.items.map(row => {
        const name = row.path.split(/[\\/]/).filter(Boolean).at(-1) ?? row.path;
        return <SectionRow key={row.attachment_id}><ListRow card id={row.attachment_id}
        title={name} icon="panel.attachment"
        afterActions={allowed && row.selected && instance && thread && row.thread_id === thread ? <Button variant="ghost" label={t("attachment.removeNamed", { name })}
          disabled={pending} onClick={event => { committedRemoval.current = undefined; select({ id: row.attachment_id, name, image: row.kind === "image", managed: row.managed, thread, instance, opener: event.currentTarget }); }}>{t("attachment.remove")}</Button> : undefined}
        subtitle={t(row.kind === "image" ? "panel.attachmentImage" : "panel.attachmentFile")}
        selected={model.panelOpener.value.thread?.id === row.attachment_id}
        disabled={!live} onSelect={opener => { if (live) model.openInPanel({ kind: "attachment", id: row.attachment_id }, panelFocusReturn(opener), true); }} /></SectionRow>;
      })}
      {target && <WorkSheet open committedReturn role="alertdialog" title={t("attachment.removeNamed", { name: target.name })}
        dismissOnOutside={false} describedBy={description} close={{ label: t("thread.deleteCancel"), placement: "compact-footer", focus: "initial" }}
        onClose={() => { if (!pending) select(undefined); }} getReturnFocusTarget={() => {
          if (committedRemoval.current !== target.id && target.opener.isConnected) return target.opener;
          return attachmentHeading.current?.closest("section")?.querySelector<HTMLElement>(`[data-panel-row-id="${CSS.escape(target.id)}"] [data-panel-row-trigger]`) ?? attachmentHeading.current;
        }}
        footerActions={<Button variant="stop-confirm" disabled={pending} onClick={() => void remove()}>{t("attachment.remove")}</Button>}>
        <p id={description}>{t(target.image ? "attachment.removeImage" : "attachment.removeFile")}{!target.managed && <> {t("attachment.pathKept")}</>}</p>
      </WorkSheet>}
      {state.loadingMore ? <p role="status">{t("panel.attachmentsLoading")}</p> : null}
      {state.cursor !== undefined ? <Button variant="list-action" {...panelContinuation(t, state)} onClick={() => attachments.more()}>{t("panel.attachmentsMore")}</Button> : null}
    </AttachmentListView> : null}
  </div>;
}

export function AttachmentListView({ t, state, disconnected, headingRef, children }: {
  t: AppModel["t"]["value"]; state: AppModel["attachmentSection"]["state"]["value"]; disconnected: boolean;
  headingRef?: Ref<HTMLHeadingElement>; children?: ComponentChildren;
}) {
  return <PanelSection headingRef={headingRef} label={t("panel.attachments")} count={state.loaded ? state.items.length : undefined}
      resource={{ value: state.loaded ? state.items : undefined, loading: state.loading, error: state.error }} disconnected={disconnected}
      emptyAllowed={state.emptyAllowed === true} partial={state.loaded && !state.complete} loadingLabel={t("panel.attachmentsLoading")} unavailableLabel={t("panel.attachmentsFailed")} refreshFailedLabel={t("activity.refreshFailed")}
      empty={{ role: "empty.panelAttachments", title: t("panel.empty.attachments"), body: t("panel.empty.attachmentsBody") }}>{children}</PanelSection>;
}

/** The one reader of the 1 s clock in a panel list: each second re-renders this text, not the list. */
/** `before` and the time since `startedAt`, joined; the clock is read only inside `ClockElapsed`. */
function panelSubtitle(model: AppModel, before: readonly (string | undefined)[], startedAt?: string, after: readonly (string | undefined)[] = []): ComponentChildren {
  const started = parseTime(startedAt);
  const parts: ComponentChildren[] = [...before.filter(Boolean), ...(started === undefined ? [] : [<ClockElapsed key="elapsed" clock={model.now} started={started} />]), ...after.filter(Boolean)];
  return parts.length ? parts.flatMap((part, index) => index ? [" · ", part] : [part]) : undefined;
}

function panelCancel(model: AppModel, id: string, target: "pending" | "reply" = "pending") {
  const action = { kind: "cancel", target } as const;
  const decision = model.panelAction(id, action);
  const reason = "reason" in decision ? decision.reason : undefined;
  return { key: "cancel", icon: "action.cancel" as const, label: model.t.value("work.cancel"),
    disabled: reason !== undefined, disabledReason: reason ? model.t.value(reason) : "",
    run: () => { void model.runPanelOperation(id, action); },
  };
}

type PanelOperation = NonNullable<ReturnType<AppModel["panelOperations"]["value"]["get"]>>;

function operationError(t: AppModel["t"]["value"], state: PanelOperation | undefined) {
  if (!state || state.disposition === "pending") return undefined;
  return typeof state.error === "string" ? t(state.kind === "answer" ? "inbox.answerFailed" : "work.cancelFailed", { message: state.error }) : t(state.error.key);
}

function panelOperationError(model: AppModel, id: string) {
  return operationError(model.t.value, model.panelOperations.value.get(id));
}

function ContextCommands({ model, pages = model.contextCommands, live = true, publication, context }: { context?: ThreadContext; model: AppModel; pages?: AppModel["contextCommands"]; live?: boolean; publication?: AppModel["contextCommands"]["state"]["value"] }) {
  const t = model.t.value;
  const page = publication ?? pages.state.value;
  const state = !context || admitsInspectorPage(page, context) ? page : { items: [], loading: true, cursor: undefined };
  const disconnected = model.connection.value !== "connected";
  return <ContextCommandsView t={t} state={state} disconnected={disconnected}>
    {state.items.map(row => <SectionRow key={row.name}><ListRow card id={row.name} title={row.name}
      disabled={!live} onSelect={opener => { if (live) model.openInPanel({ kind: "context-command", id: row.name }, panelFocusReturn(opener), true); }} /></SectionRow>)}
    {state.loadingMore ? <p role="status">{t("common.loading")}</p> : null}
    {state.cursor !== undefined ? <Button variant="list-action" disabled={state.loadingMore} disabledReason={t("common.loadingRows")} onClick={() => pages.more()}>{t("contextCommands.more")}</Button> : null}
  </ContextCommandsView>;
}

export function ContextCommandsView({ t, state, disconnected, children }: {
  t: AppModel["t"]["value"]; state: AppModel["contextCommands"]["state"]["value"]; disconnected: boolean; children?: ComponentChildren;
}) {
  return <PanelSection label={t("contextCommands.heading")} count={state.loaded ? state.items.length : undefined}
    resource={{ value: state.loaded ? state.items : undefined, loading: state.loading, error: state.error }} disconnected={disconnected}
    emptyAllowed={state.emptyAllowed === true} partial={state.loaded && !state.complete}
    loadingLabel={t("common.loading")} empty={{ role: "empty.panelContextCommands", title: t("contextCommands.empty") }} unavailableLabel={t(disconnected ? "contextCommands.listUnavailable" : "activity.listReadFailed")} refreshFailedLabel={t("activity.refreshFailed")}>{children}</PanelSection>;
}

export function PanelActivity({ model, visible, work, resource, disconnected }: {
  model: AppModel; visible: boolean; work: AppModel["work"]["value"];
  resource: Parameters<typeof SidePanelWorkSection>[0]["resource"]; disconnected: boolean;
}) {
  const t = model.t.value;
  const [runStopConfirm, setRunStopConfirm] = useState<{ runId: string; opener: HTMLButtonElement }>();
  const requestStop = useContext(RequestShellStop);
  const selected = model.panelOpener.value.work;
  const runId = model.details.value?.run_id;
  const runStopMenu = useRowMenu(runId ? { label: t("activity.runningActions"), entries: [{ key: "stop-run", label: t("action.stopEverythingConfirm"), icon: "action.stop", destructive: true, onSelect: (_, opener) => { if (opener instanceof HTMLButtonElement) setRunStopConfirm({ runId, opener }); } }] } : undefined);
  return <div class="panel-list" data-panel-list="work">
    {activitySections.map(section => {
      if (section.key === "context-command") return <ContextCommands key={section.key} model={model} />;
      if (section.key === "service" || section.key === "schedule") {
        const kind = section.kind;
        return <SchedulePanel key={`${model.handle.value?.threadId}:${kind}`} model={model} kind={kind} open={(id, opener) => model.openInPanel({ kind, id }, panelFocusReturn(opener), true)} />;
      }
      const rows = work[section.key];
      const showRunStop = section.key === "running";
      return <SidePanelWorkSection key={section.key} section={section} rows={rows} resource={resource} disconnected={disconnected} partial={work.partial} t={t}
        action={showRunStop ? <>{runStopMenu.trigger}{runStopMenu.menu}</> : undefined}>
        {rows.map(row => {
          const state = row.state === "accepted" ? t("work.accepted") : t("work.held");
          const command = section.kind === "step" ? row.command : undefined;
          const shell = section.kind === "step" ? model.shells.value.get(row.id) : undefined;
          return <SectionRow key={row.id}><SidePanelWorkRow row={row} section={section} t={t} foreground={shell?.foreground}
            subtitle={panelSubtitle(model, section.kind === "step" ? [] : [state], visible ? row.startedAt : undefined)}
            selected={selected?.kind === section.kind && selected.id === row.id}
            onSelect={opener => model.openInPanel({ kind: section.kind, id: row.id }, panelFocusReturn(opener), true)}
            actions={section.kind === "message" ? [panelCancel(model, row.id)] : section.kind === "step" && model.canActOnShell(row.id) ? shellActionEntries(model, row.id, command ?? row.label, requestStop) : undefined} error={panelOperationError(model, row.id)} />
          </SectionRow>;
        })}
      </SidePanelWorkSection>;
    })}
    {runStopConfirm ? <RunStopConfirmation model={model} target={runStopConfirm} close={() => setRunStopConfirm(undefined)} confirm={id => void model.stopRun(id)} /> : null}
  </div>;
}

function QueuedConversationMessages({ model }: { model: AppModel }) {
  const t = model.t.value;
  const own = new Set(model.acceptedOwnMessages.value.map(row => row.messageId));
  return <>{model.work.value.pending.filter(row => !own.has(row.id)).map(row => <aside key={row.id} data-canonical-queued={row.id} tabIndex={-1}>
    <Message bot={false} who={t("work.pending")} text={row.label} at={deliveryStateLabel(t, row.state)} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} />
    <QueuedCancel model={model} id={row.id} />
  </aside>)}</>;
}

function QueuedCancel({ model, id }: { model: AppModel; id: string | undefined }) {
  const row = model.work.value.pending.find(item => item.id === id);
  if (!row) return null;
  const action = panelCancel(model, row.id);
  const error = panelOperationError(model, row.id);
  return <>{action ? <Button variant="ghost" disabled={action.disabled} disabledReason={action.disabledReason} onClick={action.run}>{action.label}</Button> : null}{error ? <p role="alert">{error}</p> : null}</>;
}

function PanelReplies({ model, side, visible, decisions, pages, context, live, details }: { model: AppModel; pages: ReplyPages; context: ThreadContext; live: boolean; details: ThreadHandle["detail"]["value"]["value"]; visible: boolean; side: "owed_by" | "asked_by"; decisions: ReturnType<typeof projectInspectorDecisions> }) {
  const t = model.t.value;
  const tab = "decisions";
  const card = decisions.cards[side];
  const label = t(side === "owed_by" ? "panel.heading.reply_needed" : "panel.heading.awaiting_reply");
  if (!card) {
    const page = decisions.unloaded[side];
    return page?.cursor ? <Button variant="list-action" label={`${label}: ${t("panel.attachmentsMore")}`}
      {...panelContinuation(t, page)} onClick={() => pages.more(side)}>{`${label}: ${t("panel.attachmentsMore")}`}</Button> : null;
  }
  const { page, rows, count, coverage } = card;
  // Core's typed list of owed duties held open by this Thread's own ask; never derived here.
  const askedBack = side === "owed_by" ? details?.pending_replies?.awaiting_own_ask : undefined;
  return <div class="panel-list" data-panel-list={tab}>
    <InspectorGroup headingStatus={coverage ? t(coverage) : undefined} label={label} count={count}>
    {rows.map(reply => {
      const peer = side === "asked_by" && reply.recipient.kind === "thread" ? reply.recipient.thread_id : undefined;
      const sender = speakerOf({ kind: "message", provenance: { sender: reply.sender } });
      const senderTitle = sender.kind === "model" ? model.senderTitles.values.value.get(sender.threadId) : undefined;
      return <SectionRow key={reply.message_id}><SidePanelReplyRow reply={reply} side={side} t={t}
        speaker={sender} senderTitle={senderTitle} peerTitle={peer ? model.rowById.value.get(peer)?.summary.title : undefined} selectedThread={context.threadId}
        subtitle={panelSubtitle(model, [], visible ? reply.created_at : undefined, [askedBack?.some(duty => duty.message_id === reply.message_id) ? t("convo.relation.awaiting_own_ask") : undefined])} selected={live && model.panelOpener.value[tab]?.id === reply.message_id}
        actions={live && side === "asked_by" ? [panelCancel(model, reply.message_id, "reply")] : undefined} error={live ? panelOperationError(model, reply.message_id) : undefined} onSelect={opener => { if (live) model.openInPanel({ kind: "reply", id: reply.message_id, replySide: side }, panelFocusReturn(opener), true); }} /></SectionRow>;
    })}
    {page?.cursor ? <Button variant="list-action" {...panelContinuation(t, page)} onClick={() => pages.more(side)}>{t("panel.attachmentsMore")}</Button> : null}
    </InspectorGroup>
  </div>;
}

function ThreadAnalytics({ model, context }: { model: AppModel; context: ThreadContext }) {
  const [lease, setLease] = useState<{ context: ThreadContext; observation: ReturnType<AppModel["observeThreadAnalytics"]> }>();
  useEffect(() => {
    const next = model.observeThreadAnalytics(context);
    setLease({ context, observation: next });
    return () => next.close();
  }, [model, context]);
  const t = model.t.value;
  const observation = lease?.context === context ? lease.observation : undefined;
  const usage = observation?.usage.value;
  const summary = usage?.summary;
  const status = observation?.status.value;
  const unavailable = (failed: boolean | undefined) => !status || status.loading ? t("common.loading") : t(failed ? "threadSettings.infoReadFailed" : "common.notReadable");
  const usageUnavailable = unavailable(status?.usageFailed && !status.usageLoaded);
  return <div class="stack" data-panel-info="">
    <ConversationUsageSection t={t} usage={usage} language={model.lang.value} usageUnavailable={usageUnavailable}
      refreshFailed={status?.usageFailed && status.usageLoaded} />
    <UsageSummarySection t={t} summary={summary} language={model.lang.value} usageUnavailable={usageUnavailable}
      refreshFailed={status?.usageFailed && status.usageLoaded} />
    <RecentCompactions t={t} read={observation?.compactions.value} loading={!status || status.loading}
      dateKey={model.localDate} language={model.lang.value} />
  </div>;
}

function InspectorUsagePart({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorUsageRuntime);
  const [expanded, setExpanded] = useState(runtime?.open ?? false);
  const demanded = useInspectorDemand(context, expanded && !!runtime?.shown);
  if (!runtime || runtime.model.data.ownerContext !== context.owner) return null;
  const { model } = runtime;
  const label = model.t.value("panel.usage");
  return <InspectorGroup label={label} disclosure={{ open: expanded, onToggle: event => setExpanded(event.currentTarget.open) }}>
    {demanded ? <ThreadAnalytics model={model} context={context} /> : null}
  </InspectorGroup>;
}

const InspectorUsageRuntime = createContext<{ model: AppModel; shown: boolean; open: boolean } | undefined>(undefined);

export function ConversationUsageSection({ t, usage, language, usageUnavailable, refreshFailed }: {
  t: AppModel["t"]["value"]; usage: UsageFacts | undefined;
  language: AppModel["lang"]["value"]; usageUnavailable: string; refreshFailed?: boolean;
}) {
  const rows = usage ? [
    { key: t("usage.input"), value: tokenTotal(t, usage.conversation.input, usage.scopeIncomplete, language), mono: true },
    { key: t("usage.output"), value: tokenTotal(t, usage.conversation.output, usage.scopeIncomplete, language), mono: true },
    { key: t("usage.cached"), value: tokenTotal(t, usage.conversation.cached, usage.scopeIncomplete, language), mono: true },
    { key: t("series.cacheRate"), value: [usage.cachedPercent === undefined ? t("analytics.noValue") : `${usage.cachedPercent}%`, usage.cacheExcluded ? excludedUsageLabel(t, usage.cacheExcluded) : undefined].filter(Boolean).join(" · "), mono: true },
    { key: t("usage.attempts"), value: usage.attempts, mono: true },
  ] : [];
  return <Section inspectorHeading title={t("usage.conversation")} sub={t("usage.retained")} source={<code>usage.get</code>}>
    {rows.length ? <KeyValue rows={rows} /> : <p class="muted caption">{usageUnavailable}</p>}
    {refreshFailed ? <p role="status" class="muted caption">{t("activity.refreshFailed")}</p> : null}
  </Section>;
}

export function UsageSummarySection({ t, summary, language, usageUnavailable, refreshFailed }: {
  t: AppModel["t"]["value"]; summary: UsageFacts["summary"];
  language: AppModel["lang"]["value"]; usageUnavailable: string; refreshFailed?: boolean;
}) {
  return <Section inspectorHeading title={t("usage.summary")} source={<code>usage.get</code>}>
      {summary ? <KeyValue rows={[
        { key: t("usage.input"), value: tokenTotal(t, summary.parts.input, summary.incomplete, language), mono: true },
        { key: t("usage.cached"), value: tokenTotal(t, summary.parts.cached, summary.incomplete, language), mono: true },
        { key: t("usage.output"), value: tokenTotal(t, summary.parts.output, summary.incomplete, language), mono: true },
        { key: t("usage.requests"), value: summary.requests === undefined ? t("analytics.noValue") : summary.incomplete ? t("usage.minimum", { value: summary.requests }) : summary.requests, mono: true },
      ]} /> : <p class="muted caption">{usageUnavailable}</p>}
      {refreshFailed ? <p role="status" class="muted caption">{t("activity.refreshFailed")}</p> : null}
    </Section>;
}

export function RecentCompactions({ t, read, loading, dateKey, language }: {
  t: AppModel["t"]["value"]; read?: import("../../../ui-core/src/thread-compactions").CompactionRead; loading: boolean;
  dateKey: AppModel["localDate"]; language: AppModel["lang"]["value"];
}) {
  const compactionCut = read?.cut;
  const compactions = compactionCut?.rows;
  const unreadable = t("common.notReadable");
  if (compactionCut?.complete && !compactions?.length && !read?.failed) return null;
  return <Section inspectorHeading title={t("usage.recentCompaction")} source={<code>compact.list</code>}>
      {compactions?.length ? <DataTable caption={t("ana.section.compaction")} flat columns={[{ label: t("compact.at") }, { label: t("compact.kind") }, { label: t("threadSettings.inputBeforeAfter") }]}
        rows={compactions.map(event => ({ key: event.id, cells: [event.at ? <ClockTime dateKey={dateKey} at={event.at} language={language} seconds /> : unreadable, compactionKindLabel(t, event.kind) ?? event.kind,
          <CompactionInputCell t={t} event={event} language={language} />] }))} />
        : compactionCut?.complete ? <EmptyState compact role="empty.panelCompactions" title={t("panel.empty.compactions")} body={t("panel.empty.compactionsBody")} /> : <p class="muted caption">{t(loading ? "common.loading" : read?.failed ? "threadSettings.infoReadFailed" : "common.notReadable")}</p>}
      {read?.failed && compactions !== undefined ? <p role="status" class="muted caption">{t("activity.refreshFailed")}</p> : null}
    </Section>;
}

/** Core's message and attachment delivery states, in Shellboy's own words; an unknown value stays as sent. */
function deliveryStateLabel(t: AppModel["t"]["value"], state: string): string {
  return state === "accepted" ? t("work.accepted") : state === "held" ? t("work.held")
    : state === "applied" ? t("work.applied") : state === "cancelled" ? t("work.cancelled") : state;
}

function shellActionEntries(model: AppModel, executionId: string, command: string, requestStop: (target: { executionId: string; command: string }) => void) {
  const t=model.t.value;
  return [
    {key:"background",label:t("action.shellBackground"),icon:"action.shellBackground" as const,run:()=>void model.backgroundShell(executionId)},
    {key:"stop",label:t("action.shellStop"),icon:"action.stop" as const,destructive:true,run:()=>requestStop({executionId,command})},
  ];
}
function ShellActionMenu({ model, executionId, command }: { model: AppModel; executionId: string; command: string }) {
  const requestStop=useContext(RequestShellStop);
  const menu=useRowMenu({label:model.t.value("action.shellMenu"),entries:shellActionEntries(model,executionId,command,requestStop).map(({run,...entry})=>({...entry,onSelect:run}))});
  return <span class="shell-action-menu">{menu.trigger}{menu.menu}</span>;
}

export function PendingDetail({ t, back, row, body, action, operation }: {
  t: AppModel["t"]["value"]; back?: ComponentChildren; row?: AppModel["work"]["value"]["pending"][number];
  body?: { text?: string; loading?: boolean }; action?: ReturnType<typeof panelCancel>; operation?: PanelOperation;
}) {
  const error = operationError(t, operation);
    return <section class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}<h3>{t("work.pending")}</h3></div>
      {row ? <KeyValue rows={[{ key: t("work.pending"), value: body?.text ?? (row.label || t("work.textUnavailable")) }, { key: t("details.status"), value: deliveryStateLabel(t, row.state) }]} /> : <p class="muted caption">{t("work.textUnavailable")}</p>}
      {action ? <Button disabled={action.disabled} disabledReason={action.disabledReason} onClick={action.run}>{action.label}</Button> : null}
      {error ? <p role="alert">{error}</p> : null}
      {body?.loading ? <p role="status">{t("convo.loadingBody")}</p> : null}
    </section>;
}

function PanelDetail({ model, tabLabel, onBack, artifactPlatform, visible }: { visible: boolean; model: AppModel; tabLabel: string; onBack: () => void; artifactPlatform: ReturnType<typeof useArtifactReveal> }) {
  const t = model.t.value;
  const detail = model.panelDetail.value;
  const step = model.selectedStep.value;
  const running = detail?.kind === "step" ? model.work.value.running.find(row => row.id === detail.id) : undefined;
  const startedAt = step?.startedAt ?? running?.startedAt;
  const started = useClockText(model.localDate, date => formatClock(startedAt, true, date, model.lang.value), [startedAt, model.lang.value]);
  const stepId = detail?.kind === "step" ? detail.id : undefined;
  useEffect(() => stepId ? model.watchOutput(stepId) : undefined, [model, stepId]);
  const bodyId = detail?.kind === "message" || detail?.kind === "reply" ? detail.id : undefined;
  const detailBody = useExactBody(model, bodyId);
  const elapsed = useStepDuration(model, step, visible && detail?.kind === "step");
  const back = <SidePanelBack t={t} tabLabel={tabLabel} onBack={onBack} />;
  if (!detail) return null;
  if (detail.kind === "context-command") {
    const state = model.contextCommands.state.value;
    const disconnected = model.connection.value !== "connected";
    const readStatus = panelReadStatus({ value: state.loaded ? state.items : undefined, loading: state.loading, error: state.error }, disconnected);
    const freshnessStatus = readStatus === "refreshFailed" ? t("activity.refreshFailed")
      : readStatus === "unavailable" ? t(disconnected ? "contextCommands.listUnavailable" : "activity.listReadFailed") : undefined;
    const row = state.items.find(item => item.name === detail.id);
    return <section class="panel-detail" data-panel-detail="">
      <div class="panel-detail-head">{back}<h3>{row?.name ?? t("contextCommands.heading")}</h3></div>
      {freshnessStatus ? <p class="caption muted" role="status">{freshnessStatus}</p> : null}
      {row ? <KeyValue rows={[
        { key: t("schedule.command"), value: <code>{row.command}</code> },
        { key: t("contextCommands.timeout"), value: t("contextCommands.timeoutMs", { ms: row.timeout_ms }) },
      ]} /> : <p role="status">{t("contextCommands.unavailable")}</p>}
    </section>;
  }
  if (detail.kind === "schedule" || detail.kind === "service") return <section class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}<h3>{t(detail.kind === "schedule" ? "schedule.heading" : "service.heading")}</h3></div><SchedulePanel model={model} kind={detail.kind} detailId={detail.id} /></section>;
  const error = panelOperationError(model, detail.id);
  const operation = model.panelOperations.value.get(detail.id);
  if (detail.kind === "step") {
    const command = step?.command ?? running?.command;
    const description = step?.description?.trim() || (running?.label !== running?.command?.trim() ? running?.label : undefined);
    const label = toolLabel(description, command, t("work.textUnavailable"));
    const shellCommand = command ?? running?.command ?? model.shells.value.get(detail.id)?.command_excerpt ?? label;
    return <section class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}<h3>{t("details.title")}</h3></div>
      {step || running ? <><div class="cmd"><Icon role="work.command" />{description ? <span class="stack"><span>{label}</span>{command && command.trim() !== label ? <span class="mono muted caption">{command}</span> : null}</span> : <span data-icon-label="">{label}</span>}</div>
        <KeyValue rows={[
          ...(step?.status ? [{ key: t("details.status"), value: <StatusMark shell status={step.status} label={activityStatusLabel(t, step.status)} /> }] : []),
          ...(elapsed ? [{ key: t("details.duration"), value: elapsed, mono: true }] : []),
          ...(typeof step?.exitCode === "number" ? [{ key: t("details.exit"), value: step.exitCode, mono: true }] : []),
          ...(started ? [{ key: t("details.started"), value: started, mono: true }] : []),
          ...(step?.cwd ? [{ key: t("details.directory"), value: step.cwd, mono: true }] : []),
        ]} />
        {model.canActOnShell(detail.id) ? <ShellActionMenu model={model} executionId={detail.id} command={shellCommand} /> : null}
      </> : null}
      <Output model={model} id={detail.id} command={command ?? ""} complete={step?.status === "completed" || step?.status === "failed" || step?.state === "exited"} boxed />
    </section>;
  }
  if (detail.kind === "message") {
    const row = model.work.value.pending.find(item => item.id === detail.id);
    const action = row ? panelCancel(model, row.id) : undefined;
    return <PendingDetail t={t} back={back} row={row} body={detailBody} action={action} operation={operation} />;
  }
  if (detail.kind === "artifact") return <section class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}</div><ArtifactDetail model={model} platform={artifactPlatform} /></section>;
  if (detail.kind === "attachment") {
    const attachments = model.attachmentSection.state.value;
    const row = attachments.items.find(item => item.attachment_id === detail.id);
    return <section class="panel-detail" data-panel-detail=""><div class="panel-detail-head">{back}<h3>{t("panel.attachments")}</h3></div>
      {attachments.error ? <p role="alert">{t("panel.attachmentsFailed")}</p> : null}
      {row ? <KeyValue rows={[
        { key: t("panel.attachmentPath"), value: <bdi>{row.path}</bdi> },
        { key: t("panel.attachmentKind"), value: t(row.kind === "image" ? "panel.attachmentImage" : "panel.attachmentFile") },
        { key: t("details.status"), value: deliveryStateLabel(t, row.delivery_status) },
        { key: t("panel.attachmentManaged"), value: t(row.managed ? "panel.attachmentYes" : "panel.attachmentNo") },
        { key: t("panel.attachmentSelected"), value: t(row.selected ? "panel.attachmentYes" : "panel.attachmentNo") },
        ...(row.unavailable_reason ? [{ key: t("panel.attachmentUnavailable"), value: row.unavailable_reason }] : []),
      ]} /> : <p class="muted caption">{t(attachments.complete ? "work.textUnavailable" : "panel.attachmentOutsideCoverage")}</p>}
    </section>;
  }
  const side = detail.replySide ?? "asked_by";
  const reply = model.selectedReply.value;
  const body = detailBody;
  const senderSpeaker = reply && !reply.sender.thread_id ? speakerDisplay(speakerOf({ kind: "message", provenance: { sender: reply.sender } }), model) : undefined;
  const senderName = senderSpeaker?.header
    ? `${senderSpeaker.header.label}${senderSpeaker.header.fallbackId ? ` ${senderSpeaker.header.fallbackId}` : ""}${senderSpeaker.claim ? ` · ${senderSpeaker.claim}` : ""}`
    : [senderSpeaker?.label, senderSpeaker?.claim].filter(Boolean).join(" · ");
  const threadTitle = (id: string) => {
    const resolved = model.senderTitles.values.value.get(id);
    return model.rowById.value.get(id)?.summary.title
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
  return <section class="panel-detail" data-panel-detail="" aria-label={t("panel.requestDetail")}><div class="panel-detail-head">{back}</div>
    {reply && answer && answer.kind !== "absent" ? <QuestionCard key={reply.message_id} id={`panel-${reply.message_id}`} typed={reply.answer_schema ? { schema: reply.answer_schema, t, field: operation && operation.disposition !== "pending" ? operation.field : undefined } : undefined} heading={parties} waitingWord={side === "asked_by" ? t("status.awaiting") : undefined} question={body?.text ?? reply.excerpt} answerLabel={t("inbox.answer")} submitLabel={t("inbox.answerResume")} error={error} busy={!!answerBlock} disabledReason={answerBlock ? t(answerBlock) : undefined} emptyReason={t("inbox.answerEmpty")} onAnswer={text => { void model.runPanelOperation(reply.message_id, { kind: "answer", text, side }); }} />
      : <>{parties}<p>{body?.text ?? reply?.excerpt ?? t("work.textUnavailable")}</p></>}
    {side === "asked_by" && reply?.recipient.kind === "name" && reply.recipient.name === "human" ?
      <Button variant="ghost" onClick={() => model.openSentQuestionInInbox(reply.message_id)}>{t("panel.openInbox")}</Button> : null}
    {replyCancel ? <Button disabled={replyCancel.disabled} disabledReason={replyCancel.disabledReason} onClick={replyCancel.run}>{replyCancel.label}</Button> : null}
  </section>;
}

export function activityTab(t: AppModel["t"]["value"], { running, pending, partial }: AppModel["work"]["value"]) {
  const count = running.length + pending.length;
  return { id: "work", label: t("panel.tab.work"), icon: "panel.work" as const, count: count ? partial ? `${count}+` as const : count : undefined };
}

function RightPanel({ model, context, layout, layoutContext, panelCollapsed = false, phone, destination, clearDestination, onSheetActiveLabel, onChangeOwner, jumpQueued, disclosure }: { context: ThreadContext; layout: ConsoleLayout["rightSidebar"]; layoutContext?: DesignContext; jumpQueued(id: string): void; disclosure?: { kind: "info" | "settings"; key: number }; model: AppModel; panelCollapsed?: boolean; phone?: boolean; onSheetActiveLabel?: (label: string | undefined) => void; destination?: SettingsDestination | undefined; clearDestination: () => void; onChangeOwner?: (field: RoutedThreadSetting) => void }) {
  const t = model.t.value;
  const selected = model.panelTab.value;
  const owner = model.data.owner.value;
  const panelHandle = useInspectorThread(model, context);
  const publication = useInspectorPublication(model, context, panelHandle);
  const tabParts = {
    decisions: { id: "decisions", label: t("panel.tab.decisions"), icon: "panel.reply_needed" as const, count: publication?.decisions.count },
    activity: { id: "work", label: t("panel.tab.work"), icon: "panel.work" as const, count: publication?.activity.count },
    thread: { id: "thread", label: t("panel.tab.thread"), icon: "panel.information" as const },
  } as const;
  const ordered = (nodes: ConsoleLayout["rightSidebar"]): InspectorTabPart[] => nodes.flatMap(node =>
    typeof node === "string" ? [node] : "container" in node ? ordered(node.children) : []);
  const allTabs = (node: ConsoleLayout["rightSidebar"][number]) => typeof node !== "string" && "container" in node
    && node.container === "tabs" && node.children.length === 3 && node.children.every(child => typeof child === "string");
  const tabs = ordered(layout).map(part => tabParts[part]);
  const composed = layout.length !== 1 || !allTabs(layout[0]!);
  const activePart = ordered(layout).find(part => tabParts[part].id === selected);
  const containsStandardTabs = (nodes: ConsoleLayout["rightSidebar"]): boolean => nodes.some(node => allTabs(node)
    || typeof node !== "string" && "container" in node && containsStandardTabs(node.children));
  const splitInspector = composed && !containsStandardTabs(layout);
  const select = (tab: "decisions" | "work" | "thread") => { clearDestination(); model.setPanelTab(tab); };
  const root = useRef<HTMLElement>(null);
  const [panelVisible, setPanelVisible] = useState(false);
  useEffect(() => {
    const panel = root.current;
    if (!panel) return;
    const publish = () => setPanelVisible(getComputedStyle(panel).display !== "none");
    const observer = new ResizeObserver(publish);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
  const panelExposed = phone === true || panelVisible;
  const shown = panelExposed && !panelCollapsed;
  useInspectorChildren(model, context, shown && (splitInspector || selected === "decisions" || selected === "work"));
  const artifactPlatform = useArtifactReveal(model.data.artifactFiles,
    shown && (splitInspector || selected === "thread") && model.data.capabilities.value.includes(CAPABILITY_ARTIFACTS), owner);
  return <SidePanelBinding root={root} t={t} tabs={tabs} selected={selected} tab={model.panelTab} detailInput={model.panelDetail}
    panelCollapsed={panelCollapsed} phone={phone} onSheetActiveLabel={onSheetActiveLabel}
    compose={composed ? (standardTabs, leaf) => <Region nodes={layout} t={t} label={part => tabParts[part].label}
      activePart={activePart} onActivate={part => select(tabParts[part].id)}
      render={(part, visible) => leaf(tabParts[part].id, visible)} tabs={node => allTabs(node) ? standardTabs : undefined}
      app={spec => layoutContext ? layoutApp(layoutContext, spec) : null} /> : undefined}
    onSelect={select} onCloseDetail={() => model.closePanelDetail()}
    onToggle={() => model.togglePanel()}
    renderList={(id, visible) => Object.hasOwn(conversationInspectorLayout, id) ?
      <PublishedInspectorParts context={context} sections={conversationInspectorLayout[id as keyof typeof conversationInspectorLayout]}
        runtime={{ model, shown: panelExposed, visible: shown && visible, disclosure, destination, onChangeOwner, jumpQueued, artifactPlatform, actions: context, publication, panelHandle }} /> : null}
    renderDetail={(tab, detail, close) => <PanelDetail key={`${detail.kind}:${detail.id}`} visible={shown} model={model} tabLabel={tab.label} onBack={close} artifactPlatform={artifactPlatform} />} />;
}

type InspectorRuntimeValue = {
  model: AppModel; shown: boolean; visible: boolean; actions?: ThreadContext;
  panelHandle?: InspectorHandle;
  publication?: ReturnType<typeof useInspectorPublication>;
  disclosure?: { kind: "info" | "settings"; key: number };
  destination?: SettingsDestination; onChangeOwner?: (field: RoutedThreadSetting) => void;
  jumpQueued(id: string): void; artifactPlatform: ReturnType<typeof useArtifactReveal>;
};
const InspectorRuntime = createContext<InspectorRuntimeValue | undefined>(undefined);

export function ConversationInspectorParts({ context, sections, runtime }: {
  context: ThreadContext; sections: readonly InspectorPart[]; runtime: InspectorRuntimeValue;
}) {
  useInspectorChildren(runtime.model, context, runtime.shown && sections.some(part => part === "for-you" || part === "thread-requests" || part === "direct-children"));
  const panelHandle = useInspectorThread(runtime.model, context);
  const publication = useInspectorPublication(runtime.model, context, panelHandle);
  return <PublishedInspectorParts context={context} sections={sections} runtime={{ ...runtime, panelHandle, publication }} />;
}

function PublishedInspectorParts({ context, sections, runtime }: {
  context: ThreadContext; sections: readonly InspectorPart[]; runtime: InspectorRuntimeValue;
}) {
  if (runtime.model.data.ownerContext !== context.owner) return null;
  return <InspectorRuntime.Provider value={runtime}>
    <InspectorTab context={context} sections={sections} parts={inspectorParts} />
  </InspectorRuntime.Provider>;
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

/** Partial cuts can prove presence, but only a complete cut can prove absence. */
function acceptedCardMembership() {
  const admitted = new Set<string>();
  return (id: string, hasFacts: boolean, complete: boolean) => {
    if (hasFacts) admitted.add(id);
    else if (complete) admitted.delete(id);
    return admitted.has(id);
  };
}
type CardMembership = ReturnType<typeof acceptedCardMembership>;

function useInspectorPublication(model: AppModel, context: ThreadContext | undefined, handle: InspectorHandle | undefined) {
  const signals = useMemo(() => {
    if (!context || model.data.ownerContext !== context.owner) return;
    const decisions = acceptedCardMembership(), activity = acceptedCardMembership(), thread = acceptedCardMembership();
    return {
      decisions: computed(() => projectInspectorDecisions(model, context, decisions, handle?.panelReads.replies)),
      activity: computed(() => projectInspectorActivity(model, context, activity, handle)),
      thread: computed(() => projectInspectorThread(model, thread, handle)),
    };
  }, [model, context, handle]);
  return signals && { decisions: signals.decisions.value, activity: signals.activity.value, thread: signals.thread.value };
}

function inspectorChildren(model: AppModel, context: ThreadContext) {
  const childPage = model.data.childLists.value.get(childPageKey(context.threadId, "exclude"));
  const accepted = childPage?.parent.owner === context.owner ? childPage : undefined;
  const children = [...(accepted?.rows ?? []), ...[...model.rowById.value.values()].map(row => row.summary)
    .filter(row => row.archived_at && row.parent_thread_id === context.threadId)];
  const hasChildren = model.rowById.value.get(context.threadId)?.summary.has_children;
  const childPartial = hasChildren !== false && (!accepted || accepted.partial || !!accepted.error);
  return { childPage: accepted, children, childPartial };
}

function admitsInspectorPage<T extends { context?: ThreadContext }>(page: T, context: ThreadContext) {
  return !page.context || (page.context.threadId === context.threadId && page.context.owner === context.owner);
}

function projectInspectorDecisions(model: AppModel, context: ThreadContext, membership: CardMembership, pages?: ReplyPages) {
  const { children, childPartial } = inspectorChildren(model, context);
  const facts = panelDecisions(context, model.data.ownerContext, children, model.pending.items.value);
  const owed = pages && admitsInspectorPage(pages.owed_by.value, context) ? pages.owed_by.value : undefined;
  const sent = pages && admitsInspectorPage(pages.asked_by.value, context) ? pages.asked_by.value : undefined;
  const connected = model.data.owner.value.state === "connected" && model.data.connection.value === "open";
  const humanPartial = !connected || !model.pending.complete?.value || childPartial;
  const humanCoverage: Parameters<AppModel["t"]["value"]>[0] | undefined = !connected ? "common.notReadable" : !humanPartial ? undefined : model.pending.error?.value ? "activity.listReadFailed" : model.pending.loading?.value ? "common.loading" : "panel.partial";
  const owedRows = owed?.items.filter(row => !facts.represented.has(row.message_id)) ?? [];
  const sentRows = sent?.items.filter(row => !facts.represented.has(row.message_id)) ?? [];
  const directionalCard = (side: string, page: typeof owed, rows: typeof owedRows) => {
    if (!page?.loaded || !membership(side, !!rows.length, connected && !!page.complete && !page.loading && !page.error)) return undefined;
    const coverage: Parameters<AppModel["t"]["value"]>[0] | undefined = !connected ? "common.notReadable" : page?.error ? "activity.listReadFailed" : page?.loadingMore ? "common.loading" : !page?.complete ? "panel.partial" : undefined;
    return { page, rows, coverage, count: rows.length ? page?.complete ? rows.length : `${rows.length}+` : undefined } as const;
  };
  const cards = {
    forYou: membership("for-you", !!facts.questions.length, !humanPartial && !model.pending.loading?.value && !model.pending.error?.value)
      ? { rows: facts.questions, coverage: humanCoverage, count: facts.questions.length ? humanPartial ? `${facts.questions.length}+` : facts.questions.length : undefined } : undefined,
    owed_by: directionalCard("owed_by", owed, owedRows),
    asked_by: directionalCard("asked_by", sent, sentRows),
  } as const;
  const count = new Set([...facts.represented, ...owedRows.map(row => row.message_id), ...sentRows.map(row => row.message_id)]).size;
  return { direct: facts.direct, cards, unloaded: { owed_by: owed, asked_by: sent },
    count: count ? (!humanPartial && owed?.complete && sent?.complete ? count : `${count}+` as const) : undefined } as const;
}

function projectInspectorActivity(model: AppModel, context: ThreadContext, membership: CardMembership, handle?: InspectorHandle) {
  const { childPage, children, childPartial } = inspectorChildren(model, context);
  const { direct, questions } = panelDecisions(context, model.data.ownerContext, children, model.pending.items.value);
  const ownerReady = model.data.owner.value.state === "connected";
  const ownerStatus = activityStatus(model.rowById.value.get(context.threadId)?.summary.activity);
  const runId = handle?.detail.value.value?.run_id;
  const shellPage = handle?.panelReads.shells.state.value;
  const shells = handle?.panelReads.shellRows.value ?? new Map();
  const workRead = handle?.work.value;
  const work = workRegions(workRead?.value, runId, shells, model.acceptedSavedMessageIds(context), handle?.workBodies.value);
  const rowCount = work.running.length + work.pending.length;
  const coverage: Parameters<AppModel["t"]["value"]>[0] | undefined = !ownerReady ? "common.notReadable" : workRead?.error || shellPage?.error ? "activity.listReadFailed"
    : work.partial || shellPage?.cursor ? "panel.partial" : workRead?.loading || shellPage?.loading ? "common.loading" : undefined;
  const count = rowCount ? work.partial ? `${rowCount}+` as const : rowCount : undefined;
  const childRows = [...direct.values()];
  const childCoverage = childPartial ? childPage?.error ? "sidebar.childReadFailed" as const : childPage?.loading ? "common.loading" as const : "panel.partial" as const : undefined;
  const showWork = membership("work", !!(runId || rowCount || ownerStatus && ownerStatus !== "idle"),
    ownerReady && !!workRead?.value && !workRead.loading && !workRead.stale && !work.partial && !workRead.error);
  return { runId, count, childAction: childPage?.action, cards: {
    work: showWork ? { work, shells, ownerReady, ownerStatus, count, coverage, shellPage } : undefined,
    children: membership("children", !!childRows.length, ownerReady && !childPartial && !childPage?.loading) ? {
      rows: childRows, questions, action: childPage?.action,
      count: childRows.length ? childPartial ? `${childRows.length}+` as const : childRows.length : undefined,
      coverage: !ownerReady ? "common.notReadable" as const : childCoverage,
    } : undefined,
  } } as const;
}

function projectInspectorThread(model: AppModel, membership: CardMembership, handle?: InspectorHandle) {
  const caps = model.data.capabilities.value;
  const readers = handle?.panelReads;
  const readable = model.data.owner.value.state === "connected" && model.data.connection.value === "open";
  const attachmentPage = readers?.attachments.state.value;
  const artifactPage = readers?.artifacts.list.state.value;
  const attachments = caps.includes(CAPABILITY_ATTACHMENT_PAGE) || !readable && attachmentPage?.loaded ? attachmentPage : undefined;
  const artifacts = caps.includes(CAPABILITY_ARTIFACTS) || !readable && artifactPage?.loaded ? artifactPage : undefined;
  const admitted = <T extends { items: readonly unknown[]; loaded?: boolean; complete?: boolean; loading: boolean; error?: unknown }>(id: string, page: T | undefined) =>
    membership(id, !!page?.items.length, readable && !!page?.loaded && !!page.complete && !page.loading && !page.error) ? page : undefined;
  const commands = readers?.commands.state.value;
  const definition = (kind: "service" | "schedule") => {
    const resource = handle?.definitions[kind].value;
    return { resource, card: membership(kind, !!resource?.value?.size,
      readable && !!resource?.value && !resource.loading && !resource.stale && !resource.error) ? resource : undefined };
  };
  return { outputs: attachments || artifacts ? { attachments: attachments?.loaded ? admitted("attachments", attachments) : undefined, artifacts: artifacts?.loaded ? admitted("artifacts", artifacts) : undefined,
    attachmentContinuation: attachments, artifactContinuation: artifacts } : undefined,
    settings: { details: handle?.detail.value.value },
    automation: { commands: admitted("commands", commands), commandContinuation: commands,
      service: definition("service"), schedule: definition("schedule") },
  } as const;
}

const inspectorParts = {
  "for-you": InspectorForYou,
  "thread-requests": InspectorThreadRequests,
  work: InspectorWork,
  "direct-children": InspectorDirectChildren,
  outputs: InspectorOutputs,
  usage: InspectorUsage,
  settings: InspectorSettings,
  automation: InspectorAutomation,
} satisfies Record<InspectorPart, ThreadPart>;

/** Visibility admits the first read, but cannot retire an acquired lease. */
function useInspectorDemand(context: ThreadContext | undefined, requested: boolean) {
  const requestedContext = useRef<ThreadContext>();
  if (requested) requestedContext.current = context;
  return context !== undefined && requestedContext.current === context;
}

function useInspectorChildren(model: AppModel, context: ThreadContext | undefined, requested: boolean) {
  const hasChildren = context && model.rowById.value.get(context.threadId)?.summary.has_children === true;
  const demanded = useInspectorDemand(context, requested) && hasChildren && model.data.ownerContext === context?.owner;
  useEffect(() => {
    if (!demanded || !context) return;
    const handle = model.data.trackParentChildren(context, "exclude");
    return () => handle.close();
  }, [model, context, demanded]);
}

function InspectorForYou({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime || runtime.model.data.ownerContext !== context.owner) return null;
  const { model } = runtime;
  const { threadId } = context;
  const t = model.t.value;
  const decisions = runtime.publication?.decisions;
  const card = decisions?.cards.forYou;
  if (!card) return null;
  return <InspectorGroup label={t("panel.forYou")} count={card.count} headingStatus={card.coverage ? t(card.coverage) : undefined}>
        {card.rows.map(question => <InspectorRow key={question.id} id={question.id} title={question.question}
          href={formatRoute({ view: "inbox", messageId: question.id })} onNavigate={() => model.openInboxQuestion(question.id)} leading={<StatusMark status="awaiting" label={t("status.awaiting")} word={false} />}
          meta={question.threadId === threadId ? undefined : `${t("panel.childSource")} / ${decisions.direct.get(question.threadId)?.title ?? question.threadId}`} />)}
      </InspectorGroup>;
}

function InspectorThreadRequests({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  const handle = runtime?.panelHandle;
  const model = runtime?.model;
  const live = runtime?.actions === context;
  const pages = handle?.panelReads.replies;
  useEffect(() => pages?.observe(context), [pages, context]);
  if (!runtime || !model || !pages) return null;
  const decisions = runtime.publication?.decisions;
  if (!decisions) return null;
  const props = { model, context, live, pages, details: handle?.detail.value.value, visible: runtime.visible, decisions };
  return <><PanelReplies {...props} side="owed_by" /><PanelReplies {...props} side="asked_by" /></>;
}

function InspectorWork({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  const modelForMenu = runtime?.model;
  const handle = runtime?.panelHandle;
  useEffect(() => {
    if (!handle) return;
    handle.setWorkActive(true);
    return () => handle.setWorkActive(false);
  }, [handle]);
  const readers = handle?.panelReads;
  useEffect(() => readers?.observeShells(context), [readers, context]);
  const runId = runtime?.publication?.activity.runId;
  const [runStopConfirm, setRunStopConfirm] = useState<RunStopTarget>();
  const runStopMenu = useRowMenu(runId && modelForMenu && runtime?.actions === context ? { label: modelForMenu.t.value("activity.runningActions"), entries: [{ key: "stop-run", label: modelForMenu.t.value("action.stopEverythingConfirm"), icon: "action.stop", destructive: true, onSelect: (_, opener) => { if (opener instanceof HTMLButtonElement) setRunStopConfirm({ runId, opener }); } }] } : undefined);
  if (!runtime || !handle) return null;
  const { model, jumpQueued, visible } = runtime;
  const t = model.t.value;
  const live = runtime.actions === context;
  const card = runtime.publication?.activity.cards.work;
  if (!card) return null;
  const { work, shells, ownerReady, ownerStatus, count, coverage, shellPage } = card;
  const runningLabel = (state: string) => activityLabel(model.lang.value, state);
  const open = (kind: "step", id: string, opener: HTMLButtonElement) => model.openInPanel({ kind, id }, panelFocusReturn(opener), true);
  return <InspectorGroup label={t("panel.liveWork")} actions={<>{runStopMenu.trigger}{runStopMenu.menu}</>} count={count ?? (ownerReady && !coverage ? 0 : undefined)} headingStatus={coverage ? t(coverage) : undefined}>
        {!ownerReady || ownerStatus && ownerStatus !== "idle" ? <InspectorRow id="owner-activity" title={t(!ownerReady ? "common.notReadable" : ownerStatus === "error" ? "status.error" : ownerStatus === "waiting" ? "status.waiting" : "status.running")} leading={<StatusMark status={ownerStatus === "idle" || !ownerStatus ? "idle" : ownerStatus} label="" word={false} />} meta={ownerStatus === "waiting" ? t("panel.reasonUnreported") : undefined} /> : null}
        {work.running.map(row => {
          const foreground = shells.get(row.id)?.foreground;
          const placement = typeof foreground === "boolean" ? t(foreground ? "work.foreground" : "work.background") : undefined;
          return <InspectorRow key={row.id} id={row.id} title={row.label} meta={panelSubtitle(model, [runningLabel(row.state), placement, row.command !== row.label ? row.command : undefined], visible ? row.startedAt : undefined)} leading={<StatusMark shell status="running" label={runningLabel(row.state)} word={false} />} onSelect={live ? opener => open("step", row.id, opener) : undefined} secondary={live && model.canActOnShell(row.id) ? <ShellActionMenu model={model} executionId={row.id} command={row.command ?? row.label} /> : undefined} />;
        })}
        {work.pending.map(row => {
          const holder = live && model.panelMessageHolder(context, row.id);
          const name = holder && (work.running.find(item => item.id === holder)?.label ?? holder);
          return <InspectorRow key={row.id} id={row.id} title={row.label || t("work.pending")} meta={name ? `${t("panel.heldBy")}: ${name}` : deliveryStateLabel(t, row.state)}
            leading={<StatusMark status="waiting" label={t("work.held")} word={false} />}
            onSelect={live ? () => jumpQueued(row.id) : undefined} secondary={holder ? <IconButton glyph="output.openDetails" label={t("panel.openExecution")} onClick={event => open("step", holder, event.currentTarget)} /> : undefined} />;
        })}
        {shellPage?.cursor ? <Button variant="list-action" onClick={() => void readers?.shells.more()} disabled={shellPage.loadingMore}>{t("panel.attachmentsMore")}</Button> : null}
        {runStopConfirm ? <RunStopConfirmation model={model} target={runStopConfirm} close={() => setRunStopConfirm(undefined)} confirm={id => void model.stopRun(id)} /> : null}
      </InspectorGroup>;
}

function InspectorDirectChildren({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime || runtime.model.data.ownerContext !== context.owner) return null;
  const { model } = runtime;
  const t = model.t.value;
  const card = runtime.publication?.activity.cards.children;
  const action = runtime.publication?.activity.childAction;
  const continueChildren = action === "more" || action === "retry" ? <Button variant={action === "more" ? "list-action" : "ghost"}
    label={!card ? `${t("panel.directChildren")}: ${t(action === "retry" ? "action.retry" : "threads.more")}` : undefined}
    onClick={() => void model.data.loadMoreParentChildren(context, "exclude", action)}>{!card ? `${t("panel.directChildren")}: ${t(action === "retry" ? "action.retry" : "threads.more")}` : t(action === "retry" ? "action.retry" : "threads.more")}</Button> : null;
  if (!card) return continueChildren;
  const { rows: childRows, questions, count, coverage } = card;
  return <InspectorGroup label={t("panel.directChildren")} count={count} headingStatus={coverage ? t(coverage) : undefined}>
        {childRows.map(row => {
          const question = questions.find(item => item.threadId === row.thread_id);
          const status = question ? "awaiting" : activityStatus(row.activity) ?? "idle";
          const word = t(status === "idle" ? "status.quiet" : status === "error" && row.activity === "failed" ? "status.failed" : `status.${status}`);
          return <InspectorRow key={row.thread_id} id={row.thread_id} title={row.title || row.thread_id} meta={status === "error" && row.excerpt ? `${word} · ${row.excerpt}` : word}
            href={formatRoute({ view: "conversation", threadId: row.thread_id })} leading={<StatusMark status={status} label={word} word={false} />}
            secondary={question ? <IconButton glyph="panel.reply_needed" label={t("panel.tab.decisions")} onClick={() => model.setPanelTab("decisions")} /> : undefined} />;
        })}
        {continueChildren}
      </InspectorGroup>;
}

function InspectorOutputs({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  const model = runtime?.model;
  const live = runtime?.actions === context;
  const readers = runtime?.panelHandle?.panelReads;
  const attachments = readers?.attachments;
  const artifacts = readers?.artifacts;
  const owner = model?.data.owner.value;
  const caps = model?.data.capabilities.value;
  const supportsAttachments = caps?.includes(CAPABILITY_ATTACHMENT_PAGE);
  const supportsArtifacts = caps?.includes(CAPABILITY_ARTIFACTS);
  const detail = model?.panelDetail.value;
  const artifactId = live && detail?.kind === "artifact" ? detail.id : undefined;
  const opened = useInspectorDemand(context, !!runtime?.shown);
  const attachmentDemand = useInspectorDemand(context, opened && !!supportsAttachments);
  const artifactDemand = useInspectorDemand(context, opened && !!supportsArtifacts);
  const reads = opened && owner?.state === "connected";
  useEffect(() => attachmentDemand ? attachments?.observe(context) : undefined, [attachmentDemand, attachments, context]);
  useEffect(() => artifactDemand ? artifacts?.observeList(context) : undefined, [artifactDemand, artifacts, context]);
  useEffect(() => reads && supportsArtifacts && artifacts && artifactId ? artifacts.observeHistory(context, artifactId) : undefined, [reads, supportsArtifacts, artifacts, context, artifactId]);
  if (!runtime || !model || !attachments || !artifacts) return null;
  return <PanelPossessions model={model} platform={live ? runtime.artifactPlatform : undefined} attachments={attachments} artifacts={artifacts} live={live} context={context} publication={runtime.publication?.thread.outputs} />;
}

function InspectorUsage({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime) return null;
  const { model, shown, disclosure } = runtime;
  return <InspectorUsageRuntime.Provider key={disclosure?.kind === "info" ? disclosure.key : "usage"}
    value={{ model, shown, open: disclosure?.kind === "info" }}><InspectorUsagePart context={context} /></InspectorUsageRuntime.Provider>;
}

function InspectorSettings({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  if (!runtime) return null;
  const details = runtime.publication?.thread.settings.details;
  const { model, disclosure, destination, onChangeOwner } = runtime;
  const owner = model.data.owner.value;
  const ownerReady = owner.state === "connected";
  const t = model.t.value;
  return <InspectorGroup label={t("threadSettings.tab")} key={disclosure?.kind === "settings" ? disclosure.key : "settings"}
    disclosure={{ open: !!destination || disclosure?.kind === "settings" }}>
          {details ? <ThreadSettingsPanel key={ownerReady ? owner.info.instance_id ?? "connected" : owner.state} model={model} details={details} cwdSupported={model.config.agentCwdSupported(details.connection ?? "")} destination={runtime.actions === context ? destination : undefined} onChangeOwner={runtime.actions === context ? onChangeOwner : undefined} readOnly={runtime.actions !== context} instructions={runtime.actions === context ? <Instructions model={model} thread={details.thread_id} turn={details.turn_id} /> : undefined} /> : null}
    <InspectorTab context={context} sections={conversationInspectorChildren.settings} parts={inspectorParts} />
  </InspectorGroup>;
}

function InspectorAutomation({ context }: { context: ThreadContext }) {
  const runtime = useContext(InspectorRuntime);
  const model = runtime?.model;
  const handle = runtime?.panelHandle;
  const live = runtime?.actions === context;
  const readers = handle?.panelReads;
  const commands = readers?.commands;
  const opened = useInspectorDemand(context, !!runtime?.shown);
  const readable = opened && model?.data.owner.value.state === "connected";
  useEffect(() => readable ? handle?.observeDefinitions() : undefined, [readable, handle]);
  useEffect(() => readable ? readers?.observeCommands(context) : undefined, [readable, readers, context]);
  const card = runtime?.publication?.thread.automation;
  if (!model || !commands || !card) return null;
  const t = model.t.value;
  return <InspectorGroup label={t("panel.automation")} disclosure={{}}>
    {handle && (["service", "schedule"] as const).map(kind => {
      const { card: page, resource } = card[kind];
      return page ? <SchedulePanel key={kind} model={model} kind={kind} observation={handle} publication={page} readOnly={!live}
        open={(id, opener) => { if (live) model.openInPanel({ kind, id }, panelFocusReturn(opener), true); }} />
        : resource?.loading || resource?.error ? <p key={kind} role="status" class="caption muted">{t(kind === "service" ? "service.heading" : "schedule.heading")}: {t(resource.loading ? "common.loading" : "activity.listReadFailed")}</p> : null;
    })}
    {card.commands ? <ContextCommands model={model} pages={commands} live={live} context={context} publication={card.commands} /> : <>
      {card.commandContinuation?.error || card.commandContinuation?.loading ? <p role="status" class="caption muted">{t("contextCommands.heading")}: {t(card.commandContinuation.loading ? "common.loading" : card.commandContinuation.loaded ? "activity.refreshFailed" : "activity.listReadFailed")}</p> : null}
      {card.commandContinuation?.cursor !== undefined ? <Button variant="list-action" disabled={card.commandContinuation.loadingMore}
        disabledReason={t("common.loadingRows")} onClick={() => commands.more()}>{t("contextCommands.more")}</Button> : null}
    </>}

  </InspectorGroup>;
}

export function OrderedHistory({ model, handle, win, t, openThreadSettings }: { model: AppModel; handle: NonNullable<AppModel["handle"]["value"]>; win: AppModel["longReader"]["value"]; t: AppModel["t"]["value"]; openThreadSettings?: OpenThreadSettings }) {
  const placed = model.data.capabilities.value.includes(CAPABILITY_HISTORY_WINDOW_PLACEMENT);
  const [boundary, setBoundary] = useState<{ attempt: string; ordinal: number } | undefined>();
  useEffect(() => {
    if (placed) return;
    let attempt: string | undefined;
    return effect(() => {
      const next = handle.handoff.value[0]?.attemptId;
      if (next === attempt) return;
      attempt = next;
      setBoundary(next === undefined ? undefined : { attempt: next, ordinal: win?.total ?? 0 });
    });
  }, [handle, win, placed]);
  return <ConversationHistoryView t={t} history={!model.historySupported ? { kind: "unsupported" } : !win ? { kind: "loading" } : {
    kind: "window", content: <><ReplyAnnouncement handle={handle} win={win} t={t} /><WindowedScroll model={model} win={win} live={null} renderRow={() => <></>}
      renderAcceptedView={snapshot => <SavedWindowContent model={model} snapshot={snapshot} openThreadSettings={openThreadSettings} />}
      onVisibleNodes={(snapshot, ids) => win.setVisibleRequestNodes(snapshot, ids)} liveBoundary={placed ? undefined : boundary?.ordinal} /></>,
  }} />;
}

export function Conversation(props: Parameters<typeof ConversationContent>[0]) {
  return <ConversationAppLinks model={props.model}><ConversationFileFeedback model={props.model}><ConversationContent {...props} /></ConversationFileFeedback></ConversationAppLinks>;
}

function ConversationContent({ model, ownerLabel, inspectorLayout = defaultConsoleLayout.rightSidebar, layoutContext, phoneLayout = false, panelCollapsed = false, rightPanelWidth, onPanelWidth, panelView: suppliedPanel, onRenameThread, onExpandDockedPanel }: { ownerLabel?: string; inspectorLayout?: ConsoleLayout["rightSidebar"]; layoutContext?: DesignContext; onExpandDockedPanel?: () => void; model: AppModel; phoneLayout?: boolean; panelCollapsed?: boolean; rightPanelWidth?: number; onPanelWidth?: (width: number) => void; panelView?: ConversationPanel; onRenameThread?: () => void }) {
  const [{ sheetLabel, shellStop, destination: requestedDestination }, dispatch] = useReducer(transitionConversationSurface, {});
  const t = model.t.value;
  const handle = model.handle.value;
  const win = model.longReader.value;
  const panelView: ConversationPanel = suppliedPanel ?? { kind: handle ? "docked" : "absent" };
  const phonePanel = panelView.kind === "sheet-open";

  const details = model.details.value;
  const context = model.context.value;
  const root = useRef<HTMLDivElement>(null);
  const hasComposer = !!handle;
  const shellStopReturnFocus = useRef<HTMLElement | null>(null);
  const requestShellStop = (target: ShellStopTarget) => {
    shellStopReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dispatch({ type: "shell-stop", target });
  };
  useLayoutEffect(() => {
    const frame = root.current?.closest<HTMLElement>(".app");
    const viewport = window.visualViewport;
    if (!hasComposer || !frame || !viewport) return;
    const height = "--conversation-viewport-height";
    const update = () => {
      // Ignore pinch zoom: it should magnify the page without reflowing it.
      if (frame.clientWidth > 0 && frame.clientWidth <= 899 && viewport.scale === 1 && viewport.height > 0) {
        const bottom = viewport.offsetTop + viewport.height;
        frame.style.setProperty(height, `${Math.max(0, bottom - frame.getBoundingClientRect().top)}px`);
      } else frame.style.removeProperty(height);
    };
    update();
    window.addEventListener("resize", update);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      frame.style.removeProperty(height);
    };
  }, [hasComposer]);
  const setSheetLabel = useCallback((label: string | undefined) => dispatch({ type: "sheet-label", label }), []);
  const owner = model.data.owner.value;
  const { destination, clearDestination, disclosure, openThreadPanel, openPhonePanelIfHidden } = useThreadSettingsDestination({
    instance: owner.state === "connected" ? owner.info.instance_id ?? undefined : undefined, thread: handle?.threadId,
    tab: model.panelTab.value, requestedDestination, dispatch, panel: panelView, panelCollapsed,
    setTab: next => model.setPanelTab(next), onExpandDockedPanel,
  });
  const changeSettingOwner = (field: RoutedThreadSetting) => {
    // The composer is outside the modal phone panel. Release the modal before its search takes focus.
    if (panelView.kind === "sheet-open") flushSync(panelView.close);
    if (field === "title") onRenameThread?.();
    else model.openModelPicker();
  };
  const diagnostic = win?.diagnostic.value;
  const historyFallback = !model.historySupported ? "unsupported" : !win ? "loading" : undefined;

  const openSettings: OpenThreadSettings = field => openThreadPanel("settings", field);
  const jumpQueued = (id: string) => {
    if (panelView.kind === "sheet-open") flushSync(panelView.close);
    const row = root.current?.querySelector<HTMLElement>(`[data-canonical-queued="${CSS.escape(id)}"]`);
    row?.focus();
    row?.scrollIntoView?.({ block: "nearest" });
  };
  const closeShellStop = () => dispatch({ type: "shell-stop", target: undefined });
  return <RequestShellStop.Provider value={requestShellStop}>
    <ConversationSurfaceView t={t} root={root} admitted={!!handle} diagnostic={diagnostic}
      createThread={() => void model.createThread()}
      history={handle && !historyFallback ? <OpenPhonePanelIfHidden.Provider value={openPhonePanelIfHidden}>
        <PhoneMessageActions.Provider value={phoneLayout}><OrderedHistory model={model} handle={handle} win={win} t={t} openThreadSettings={openSettings} /></PhoneMessageActions.Provider>
      </OpenPhonePanelIfHidden.Provider> : undefined}
      historyFallback={historyFallback && <ConversationHistoryView t={t} history={{kind: historyFallback}} />}
      status={<ConversationStatus key="permanent-conversation-status" model={model} />}
      unconfirmed={handle && <UnconfirmedSendNotice model={model} />}
      composer={handle && <><ConversationOutbox model={model} /><QueuedConversationMessages model={model} /><ConversationComposer model={model} allowImages allowStop
        configurationRecovery={<ConnectionRecovery model={model} />}
        recovery={<RecoveryNotice key={handle.threadId} model={model} />}
        start={details ? <ModelPicker model={model} details={details} onThreadSettings={() => openThreadPanel("settings")} /> : undefined}
        context={<>{ownerLabel && <span class="caption muted" data-composer-owner="">{ownerLabel}</span>}{context ? <ContextRing facts={context} lang={model.lang.value} label={t("context.title")} stateLabel={t(`context.state.${context.state}`)} offLabel={t("context.off")} onOpen={() => openThreadPanel("info")} /> : undefined}</>}
      /></>}
      panel={handle && <RightPanel key={handle.threadId} model={model} context={handle.context} layout={inspectorLayout} layoutContext={layoutContext} phone={phonePanel || undefined} panelCollapsed={phonePanel ? false : panelCollapsed}
        jumpQueued={jumpQueued} disclosure={disclosure} onSheetActiveLabel={phonePanel ? setSheetLabel : undefined} destination={destination} clearDestination={clearDestination} onChangeOwner={changeSettingOwner} />}
      panelCollapsed={panelCollapsed} panelWidth={rightPanelWidth} resizePanel={onPanelWidth}
      panelView={panelView} sheetLabel={sheetLabel} focusSheetClose={!!(handle && phonePanel && model.panelDetail.value?.activityRowOnPhone)}
      shellStop={shellStop} closeShellStop={closeShellStop} returnShellFocus={() => shellStopReturnFocus.current}
      confirmShellStop={executionId => { closeShellStop(); void model.stopShell(executionId); }} />
  </RequestShellStop.Provider>;
}
