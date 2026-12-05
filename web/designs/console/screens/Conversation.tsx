import { canRestorePanelFocus, panelPage, transitionSidePanel, type PanelFocusTarget, type SidePanelIntent } from "./side-panel-state";
import { ImageThumbnail } from "../system/components/Composer";
import { ConversationComposer, UnconfirmedSendNotice } from "./ConversationComposer";
import { readWorkSummaryEdges, workSummaryCounts, workSummaryEdges, type WorkSummaryCounts } from "../../../ui-core/src/work-summary-counts";
import { HistoryBodies } from "../../../ui-core/src/history-bodies";
import { ClockElapsed, ClockTime, useClockText } from "./clock-display";
import { PanelSection, panelReadStatus } from "./PanelSection";
import { SchedulePanel } from "./SchedulePanel";
import { OwnerDiagnostic } from "./OwnerDiagnostic";
import { ReplyAnnouncement } from "./ReplyAnnouncement";
import { PanelPage } from "../system/components/PanelTabs/PanelPage";
import { External, FIRST_SETUP_GUIDE } from "./SetupParts";
import { excludedUsageLabel, tokenTotal } from "./usage-label";
import { ArtifactDetail, ArtifactList, useArtifactReveal } from "./ArtifactPanel";
import { CAPABILITY_ARTIFACTS, CAPABILITY_ATTACHMENT_PAGE } from "../../../data/src";
import {messageRelationship} from "../../../ui-core/src/sender-display";
import { capturedWorkElementDisplay, capturedWorkExecutionDisplay, type WorkElementDisplay } from "../../../ui-core/src/work-element-display";
import { WorkElementRow, formatWorkElementDisplay } from "../system/components/WorkElementRow";
import { Disclosure } from "../system/components/Disclosure";
import type { HandoffRecord } from "../../../data/src/handoff";
import { speakerOf, speakerDisplay as projectSpeakerDisplay, type Speaker } from "../../../ui-core/src/conversation";
import { CANONICAL_CASES, scopeIssuedWorkFacts, type CanonicalCase, projectHistoryWindowItems, projectSavedItems, withPresentationContainers, normalizeLiveWorkFacts, projectOwnedHandoffFacts, workDisplayMetadata, type NormalizedSavedItem } from "../../../ui-core/src/conversation-items";
import type { HistoryItem, AttemptOutputLimit } from "../../../data/src/protocol";
import { Markdown } from "../system/components/Message";
import type { RecoveryRunTarget } from "../../../ui-core/src/model";
import type { WindowAcceptedSnapshot } from "../../../ui-core/src/window";
import { projectionFromDisplayPlan, type ConversationDisplayPlan } from "../../../ui-core/src/conversation-display-plan";
import { createContext, type ComponentChildren } from "preact";
import { Cancel } from "../../../data/src/operations";
import { useRowMenu } from "../system/components/useRowMenu";
import type { SavedItemProjection } from "../../../ui-core/src/conversation-items";
import { ConversationItems, type ConversationItem, type ConversationToolSummary, type ConversationWorkGroup } from "./ConversationItems";
import { ConversationCharacter } from "../system/components/ConversationCharacter";
import { computed, effect } from "@preact/signals-core";
import { memo } from "preact/compat";
import { flushSync } from "preact/compat";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { readRightPanelWidth, RIGHT_PANEL_WIDTH_MAX, RIGHT_PANEL_WIDTH_MIN, collectExecutionSteps, toolLabel, activityLabel, activityStatus, activityStatusLabel, statusLabel, renderOutput, projectStderrLines, type OutputLine, formatClock, formatDuration, formatRoute, formatTokens, formatCount, errorMessage, parseTime, type AppModel, type ConversationRow, type StepRow as Step } from "../../../ui-core/src";
import { ThreadSettingsPanel, type RoutedThreadSetting, type SettingsDestination } from "./ThreadSettingsPanel";
import { WindowedScroll } from "./WindowedScroll";
import { BranchMark } from "../system/components/BranchMark";
import { Button, IconButton } from "../system/components/Button";
import { CopyButton } from "../system/components/CopyButton";
import { ContextRing } from "../system/components/ContextRing";
import { DataTable } from "../system/components/DataTable";
import { Section, SectionRow } from "../system/components/Section";
import { ModelPicker } from "../system/components/ModelPicker";
import { LoadingRows } from "../system/components/LoadingRows";
import { EmptyState } from "../system/components/EmptyState";
import { Icon } from "../system/components/Icon";
import { KeyValue } from "../system/components/KeyValue";
import { LayoutSeparator } from "../system/components/LayoutSeparator";
import { ListRow } from "../system/components/ListRow";
import { LogBlock } from "../system/components/LogBlock";
import { Message } from "../system/components/Message";
import { Notice } from "../system/components/Notice";
import { PanelTabs } from "../system/components/PanelTabs";
import { ShellFooter, ShellToggle } from "../system/components/ShellToggle";
import { QuestionCard } from "../system/components/QuestionCard";
import { RequestParties, type RequestParty } from "../system/components/RequestParties";
import { StatusMark } from "../system/components/StatusMark";
import { StepRow } from "../system/components/StepRow";
import { SummaryStrip } from "../system/components/SummaryStrip";
import { WorkSheet } from "../system/components/WorkSheet";
import { Tooltip } from "../system/components/Tooltip";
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

/** Console presentation for an already authorized projection, independent of wire decoding. */
type AssistantTextMembership = "message" | "live-presence" | "empty-saved" | "content-unavailable";
function assistantTextMembership(item: ConversationItem): AssistantTextMembership {
  const source=item.source;
  if(source.kind!=="text"||typeof source.text!=="string")return "message";
  if(source.text.length > 0 && "domain" in source)return "live-presence";
  if(source.text.length === 0)return source.textComplete===true?"empty-saved":"content-unavailable";
  return "message";
}

function toolGroupStatus(steps: readonly Step[], completeCoverage: boolean) {
  if (steps.some(step => step.status === "running")) return "running";
  if (steps.some(step => step.status === "failed")) return "failed";
  if (steps.some(step => step.status === "stopped")) return "stopped";
  return completeCoverage && steps.length > 0 && steps.every(step => step.status === "completed") ? "completed" : undefined;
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

export function SavedConversationItems({ model, projection: suppliedProjection, displayPlan, renderBefore, trailing, nodes, snapshot,localRegion, openThreadSettings }: { model: AppModel; projection: SavedItemProjection & { sequence?: readonly ({kind: "conversation"; itemKey: string} | {kind: "work"; groupKey: string})[]; workGroups?: readonly ConversationWorkGroup[] }; displayPlan?: ConversationDisplayPlan; nodes?: readonly HistoryItem[]; snapshot?: WindowAcceptedSnapshot; renderBefore?: (item: ConversationItem) => ComponentChildren; trailing?: ComponentChildren;localRegion?: { readonly kind: "unqualified"; readonly tailRows: readonly import("../../../ui-core/src/own-send-presentation").PositionedOwnSendRow[]; readonly renderRow: (row: import("../../../ui-core/src/model").PendingOwnMessage | Extract<import("../../../ui-core/src/own-send-presentation").PositionedOwnSendRow, { kind: "live" }>) => ComponentChildren }; openThreadSettings?: OpenThreadSettings }) {
  const projection = useMemo(() => displayPlan ? projectionFromDisplayPlan(displayPlan) : suppliedProjection, [displayPlan?.entries, displayPlan?.sequence, displayPlan?.workGroups, suppliedProjection]);
  const planEntries = displayPlan?.entries ?? [];
  const planByKey = useMemo(() => new Map(planEntries.map(entry => [entry.item.key, entry])), [displayPlan?.entries]);
  // Coverage describes the whole assistant/work cut, not authority for each independently
  // typed human item. Require an exact entry for every projected item, then gate bodies per entry.
  const planCurrent = !!displayPlan;
  const planItems = useMemo(() => planEntries.map(({ item, presentationContainer }) => ({ ...item, presentationContainer })), [displayPlan?.entries]);
  const ordinalByNode = useMemo(() => new Map(nodes?.flatMap(row => row.node_id && row.selection?.ordinal !== undefined ? [[row.node_id, row.selection.ordinal] as const] : [])), [nodes]);
  const membership = useMemo(() => new Map(projection.items.map(item => { const body = planByKey.get(item.key)?.body; return [item.key, !planCurrent || body?.kind === "unavailable" ? "content-unavailable" : assistantTextMembership(item)] as const; })), [projection.items, planByKey, planCurrent]);
  const t = model.t.value;
  const shells = model.shells.value;
  const savedSteps = useMemo(() => collectExecutionSteps(nodes ?? [], shells), [nodes, shells]);
  const savedExecutionIds = useMemo(() => new Set(savedSteps.map(step => step.executionId)), [savedSteps]);
  const liveSteps = useMemo(() => model.conversation.value.flatMap(row => row.type === "steps" ? row.steps : []).filter(step => !savedExecutionIds.has(step.executionId)), [model.conversation.value, savedExecutionIds]);
  const allSteps = useMemo(() => [...savedSteps, ...liveSteps], [savedSteps, liveSteps]);
  const [openRecords, setOpenRecords] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [openMemberships, setOpenMemberships] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const membershipKey = (summary: { key?: string; memberKeys: readonly string[] }) => summary.key ?? JSON.stringify(summary.memberKeys);
  const memberships = useMemo(() => new Set((projection.workGroups ?? projection.toolSummaries).map(membershipKey)), [projection]);
  useLayoutEffect(() => {
    const records = new Set(projection.items.filter(item => item.source.kind === "record").map(item => item.key));
    setOpenRecords(previous => {
      const kept = new Map([...previous].filter(([key]) => records.has(key)));
      return kept.size === previous.size ? previous : kept;
    });
    setOpenMemberships(previous => {
      const kept = new Map([...previous].filter(([key]) => memberships.has(key)));
      return kept.size === previous.size ? previous : kept;
    });
  }, [projection]);
  const groupProjection = useMemo(() => {
    const groups = projection.workGroups ?? projection.toolSummaries;
    const groupForItem = new Map<string, (typeof groups)[number]>();
    const itemsByKey = new Map(projection.items.map(item => [item.key, item]));
    const itemsByGroup = new Map<string, ConversationItem[]>();
    for (const group of groups) {
      const key = membershipKey(group);
      const members = group.memberKeys.map(memberKey => itemsByKey.get(memberKey)).filter((item): item is ConversationItem => item !== undefined);
      itemsByGroup.set(key, members);
      for (const item of members) groupForItem.set(item.key, group);
    }
    const defaults = new Map(groups.map(group => [membershipKey(group), (itemsByGroup.get(membershipKey(group)) ?? []).some(item => item.classification?.openPolicy !== "closed")]));
    return { groupForItem, itemsByGroup, defaults };
  }, [projection]);
  const stepsByGroup = useMemo(() => {
    const groups = projection.workGroups ?? projection.toolSummaries;
    const stepsByExecution = new Map(allSteps.map(step => [step.executionId, step]));
    return new Map(groups.map(group => [membershipKey(group), group.executionIds.map(id => stepsByExecution.get(id)).filter((step): step is Step => step !== undefined)]));
  }, [projection, allSteps]);
  const opened = (summary: { memberKeys: readonly string[] }) => openMemberships.get(membershipKey(summary)) ?? groupProjection.defaults.get(membershipKey(summary)) ?? false;
  const hidden = (item: ConversationItem) => {
    const summary = groupProjection.groupForItem.get(item.key);
    return summary !== undefined && !opened(summary);
  };
  const groupOpen = useMemo(() => {
    const byKey = new Map(projection.items.map(item => [item.key, item]));
    return new Map(projection.workGroups?.map(group => [group.key, openMemberships.get(group.key) ?? group.memberKeys.some(key => byKey.get(key)?.classification?.openPolicy !== "closed")]));
  }, [projection, openMemberships]);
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
    const groupKey = membershipKey(group);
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
    const first = planByKey.get(group.firstMemberKey)?.item;
    const headingAnchor = window && !groupOpen.get(group.key) ? first : undefined;
    return <Disclosure class="step step-group" open={groupOpen.get(group.key) ?? opened(group)} data-windowed-work={window ? "" : undefined} data-work-group={group.key} data-key={group.key} data-heading-anchor-key={group.firstMemberKey} data-heading-member-keys={JSON.stringify(group.memberKeys)} onToggle={event => {
      const open = event.currentTarget.open;
      setOpenMemberships(previous => {
        const next = new Map([...previous].filter(([key]) => memberships.has(key)));
        next.set(membershipKey(group), open);
        return next;
      });
    }}><summary ref={window?.headingRef} data-viewport-key={window?.headingRef ? `heading:${group.key}` : undefined} data-windowed-heading={window ? "" : undefined} data-item-key={headingAnchor?.key} data-node={headingAnchor?.source.nodeId} data-work-heading="" aria-label={`${t("work.group")}: ${label}${stateLabel ? ` · ${stateLabel}` : ""}`}><Icon role="work.group" /><span class="tool-group-label b4-facts">{pending ? <span class="muted">{pending}</span> : null}{facts.filter(f=>f.n && !("exception" in f)).map(f=><span key={f.icon}>{f.label}</span>)}</span><span class="b4-facts b4-exceptions">{facts.filter(f=>f.n && "exception" in f).map(f=><span key={f.icon} class={"problem" in f ? "b4-problem" : "muted"}>{f.label}</span>)}</span>{active ? <StatusMark shell status="running" label={t("status.running")} /> : stateLabel ? <span class="b4-problem">{stateLabel}</span> : null}</summary><div class="step-group-list">{children}</div></Disclosure>;
  };
  const workRow = (item: ConversationItem) => {
    const bundle=capturedWorkElementDisplay(item, planByKey.get(item.key)?.work);
    if(!bundle)return <div data-work-display-unavailable="">{t("work.textUnavailable")}</div>;
    const display=formatWorkElementDisplay(bundle);
    if(bundle.detailPolicy!=="none"&&bundle.detailPolicy!=="unavailable")return null;
    return <WorkElementRow display={display} anchorKey={item.key} detailPolicy={bundle.detailPolicy}/>;
  };
  if (!planCurrent) return <section role="status" data-display-plan-unavailable="">{t("work.textUnavailable")}</section>;
  return <ConversationItems {...projection} ordinalByNode={ordinalByNode} groupOpen={groupOpen} items={planItems} sequence={displayPlan!.sequence} workGroups={displayPlan!.workGroups} isItemAbsent={item=>membership.get(item.key)==="empty-saved"} localRegion={localRegion} renderWorkGroup={renderWorkGroup} renderBefore={renderBefore} trailing={trailing} isItemHidden={hidden} renderHeading={summary => {
    const groupKey = membershipKey(summary);
    const steps = stepsByGroup.get(groupKey) ?? [];
    const active = steps.find(step => step.status === "running");
    const nonzero = steps.filter(step => typeof step.exitCode === "number" && step.exitCode !== 0).length;
    const members = groupProjection.itemsByGroup.get(groupKey) ?? [];
    const missingExecution = members.some(item => item.source.kind !== "tool" || !(item.source.executionIds?.length || item.source.executionId)) || steps.length !== summary.executionIds.length;
    const status = toolGroupStatus(steps, !missingExecution);
    const label = [t(summary.memberKeys.length === 1 ? "tools.countOne" : "tools.count", { n: summary.memberKeys.length }), ...(missingExecution ? [t("work.textUnavailable")] : []), ...(nonzero ? [t("tools.nonzero", { n: nonzero })] : []), ...(active ? [t("tools.active", { command: toolLabel(active.description, active.command) })] : [])].join(" · ");
    return <section class="steps"><StepRow group open={opened(summary)} command={label} status={status ? <StatusMark shell status={status} label={activityStatusLabel(t, status)} /> : <span class="muted caption">{t("work.textUnavailable")}</span>} onToggle={open => {
      setOpenMemberships(previous => {
        const next = new Map([...previous].filter(([key]) => memberships.has(key)));
        next.set(membershipKey(summary), open);
        return next;
      });
    }}>{null}</StepRow></section>;
  }}
    renderItem={item => {
      if (item.source.kind === "attachment") return <SavedAttachmentImage model={model} snapshot={snapshot} attachment={item.source.attachmentId} />;
      const displayEntry = planByKey.get(item.key);
      const displayText = item.source.kind === "text" && "domain" in item.source && item.source.namespace === "handoff" ? item.source.text : displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-canonical" || displayEntry?.body.kind === "typed-partial" ? displayEntry.body.text : undefined;
      const sharedNode = item.source.nodeId ? nodes?.find(node => node.node_id === item.source.nodeId) : undefined;
      if (item.source.kind === "text" || item.source.kind === "user" || item.source.kind === "summary") {
        const node = item.source.nodeId ? nodes?.find(node => node.node_id === item.source.nodeId) : undefined;
        if(membership.get(item.key)==="content-unavailable" && node)return <BodyReadMessage model={model} node={node} displayText={displayText} />;
        if (!node && "domain" in item.source) {
          const source = item.source;
          const handle = model.handle.value;
          const record = source.namespace === "handoff" ? handle?.handoff.value.find(record => record.key === source.recordId) : undefined;
          return <div data-live-overlay={assistantTextMembership(item)==="live-presence" ? "" : undefined}><Message bot who={t("convo.shellboy")} at={t("convo.live")} text={displayText ?? ""} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} live={assistantTextMembership(item)==="live-presence" || displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-partial"}>
            {record ? <LiveRecordChrome model={model} record={record} /> : null}
          </Message></div>;
        }
        if (!node) return <Markdown text={displayText ?? ""} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")} live={!item.source.nodeId && item.source.kind === "text" && item.source.textComplete === false} />;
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
        return <><ProjectedMessage model={model} provenance={node.provenance?.message} authorizedText={displayText ?? ""} wholeMessage={wholeMessage} bodyPartial={item.source.kind === "text" && item.source.textComplete === false} bodyUnavailable={!nodeAuthoritative && item.source.kind === "text" && item.source.textComplete === false} nodeAuthoritative={nodeAuthoritative} row={{ type: "message", id: node.node_id!, itemIdentity: nodeAuthoritative ? undefined : item.source.kind === "text" ? item.source.itemIdentity : undefined, speaker, text: displayText ?? "", truncated: false, at: node.provenance?.created_at }} />{savedLimit ? <OutputLimitNotice model={model} fact={savedLimit} openThreadSettings={openThreadSettings} /> : null}{(item.source.kind === "text" || item.source.kind === "user" || item.source.kind === "summary") && (displayEntry?.body.kind === "preview" || displayEntry?.body.kind === "typed-partial") && body?.text === undefined ? <div class="caption muted" data-item-partial="">{t("history.partialMessage")}</div> : null}</>;
      }
      if (item.source.kind === "tool") {
        const ids = item.source.executionIds ?? (item.source.executionId ? [item.source.executionId] : []);
        const steps = allSteps;
        const source = item.source;
        const badge = source.compressed ? <span class="caption muted" data-tool-compressed="">{t("work.compressed")}</span> : null;
        return <div data-tool-call-id={source.callId} data-tool-detail-unavailable={source.detailUnavailable ? "true" : undefined}>{badge}{!ids.length ? <div class="caption muted" data-execution-unavailable="">{workRow(item)}</div> : ids.map(id => {
          const step = steps.find(step => step.executionId === id);
          const display=capturedWorkExecutionDisplay(item, planByKey.get(item.key)?.work,id);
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
  return <OutputLimitNoticeRow actions={<>{target ? <Button variant="ghost" onClick={target}>{t("convo.outputLimitAction")}</Button> : null}<Button variant="ghost" onClick={() => void model.send(t("convo.continue"))}>{t("convo.continue")}</Button></>}>
    <Icon role="conversation.outputLimit" size="small" /><span>{t(fact.sent_max_tokens == null ? "convo.outputLimitNoticeUnknown" : "convo.outputLimitNotice", { limit: fact.sent_max_tokens == null ? "" : String(fact.sent_max_tokens) })}</span>
  </OutputLimitNoticeRow>;
}

function outputLimitNoticeFacts(live: AttemptOutputLimit | null | undefined, saved?: import("../../../data/src").SavedOutputLimit) {
  const fact = live?.stop ? live : saved?.stop ? saved : undefined;
  return fact ? { stop: true as const, ...(fact.sent_max_tokens !== undefined ? { sent_max_tokens: fact.sent_max_tokens } : {}), ...(fact.source ? { source: fact.source } : {}), ...(fact.connection ? { connection: fact.connection } : {}) } : undefined;
}

function OwnSendContent({model,snapshot,plan,trailing,openThreadSettings}: {model:AppModel;snapshot:WindowAcceptedSnapshot;plan:ConversationDisplayPlan;trailing?:ComponentChildren;openThreadSettings?:OpenThreadSettings}) {
  const projection = useMemo(() => projectionFromDisplayPlan(plan), [plan.entries, plan.sequence, plan.workGroups]);
  const renderLocal=(message:import("../../../ui-core/src/model").PendingOwnMessage | Extract<import("../../../ui-core/src/own-send-presentation").PositionedOwnSendRow,{kind:"live"}>)=> { if ("kind" in message) { const fact = outputLimitNoticeFacts(message.outputLimit); return fact ? <OutputLimitNotice model={model} fact={fact} openThreadSettings={openThreadSettings} /> : null; } return <aside data-pending-own-message={message.operationId} data-pending-phase={message.phase}><Message bot={false} who={model.t.value("convo.you")} text={message.text} at={model.t.value(message.phase === "sending" || message.phase === "accepted" ? "composer.pending.waiting" : `composer.pending.${message.phase}`)} copyLabel={model.t.value("code.copy")} copiedLabel={model.t.value("code.copied")}/>
    {model.ownMessageWaitsForShell(message) ? <div class="caption muted">{model.t.value("composer.pending.shellWait")}</div> : null}
    {message.heldAtAcceptance ? <div class="caption muted"><OwnerDiagnostic t={model.t.value} code="held" message={model.t.value("diagnostic.heldAtAcceptance")} hint={message.heldAtAcceptance.hint} operationId={message.heldAtAcceptance.operationId} /></div> : null}
    {message.phase==="failed"?<><Button variant="ghost" disabled={!model.canResend(message)} disabledReason={model.t.value("composer.retryUnavailable")} onClick={()=>void model.resend(message)}>{model.t.value("action.retry")}</Button></>:null}</aside>; };
  return <SavedConversationItems model={model} projection={projection} displayPlan={plan} nodes={snapshot.rows} snapshot={snapshot}
    localRegion={plan.localRegion.tailRows.length?{kind:"unqualified",tailRows:plan.localRegion.tailRows,renderRow:renderLocal}:undefined}
    trailing={trailing} openThreadSettings={openThreadSettings}/>;
}

export function SavedWindowContent({ model, snapshot, openThreadSettings }: { model: AppModel; snapshot: WindowAcceptedSnapshot; openThreadSettings?: OpenThreadSettings }) {
  const handle = model.handle.value;
  const acceptedPlan = snapshot.displayPlan;
  const capability = model.longReader.value?.acceptedView.currentCapability;
  if (!acceptedPlan || acceptedPlan.acceptedGeneration !== snapshot.generation || acceptedPlan.revision !== snapshot.revision
    || acceptedPlan.capability !== capability || !(model.longReader.value?.acceptedView.isCurrent(snapshot) ?? false)) return null;
  return <OwnSendContent model={model} snapshot={snapshot} plan={acceptedPlan} openThreadSettings={openThreadSettings}
    trailing={<>{acceptedPlan.coverage==='unavailable' ? <div role="status" data-work-scope-rejected="" data-state-source="client" data-state-value="scope-qualification-rejected">CLIENT: {model.t.value('work.textUnavailable')} (scope-qualification-rejected)</div> : null}
    {handle?.handoffOverflow.value ? <div class="caption muted" data-live-overflow="">{model.t.value('convo.handoffLimit')}</div> : null}</>} />;
}

function useStepDuration(model: AppModel, step: Step | undefined, visible: boolean) {
  const fixed = step?.durationMs;
  const start = fixed === undefined && step?.status === "running" ? parseTime(step.startedAt) : undefined;
  const elapsed = useClockText(visible && start !== undefined ? model.now : undefined,
    now => start === undefined ? undefined : formatDuration(now - start), [visible, start]);
  return fixed === undefined ? elapsed : formatDuration(fixed);
}

const exitText = (s: Step): string | undefined => (typeof s.exitCode === "number" ? `exit ${s.exitCode}` : undefined);

export function statusCharacter(status: string): string {
  switch (status) {
    case "awaiting": return "ask";
    case "recovery": case "failed": return "error";
    case "running": case "waiting": return "thinking";
    default: return "neutral";
  }
}

function ConnectionRecovery({ model }: { model: AppModel }) {
  const t = model.t.value;
  return <><a class="nav-link" href={formatRoute({ view: "setup" })}>{t("setup.openConnection")}</a><External href={FIRST_SETUP_GUIDE}>{t("setup.guide")}</External></>;
}

export function ConversationStatus({ model }: { model: AppModel }) {
  const t = model.t.value;
  const work = model.work.value;
  const row = model.selectedRow.value;
  const status = model.replyPages.asked_by.value.items.some(r => r.recipient.kind === "name" && r.recipient.name === "human") ? "awaiting" : row?.status === "awaiting" ? "awaiting" : activityStatus(row?.summary.activity);
  const running = work.running[0];
  const start = running?.startedAt ? parseTime(running.startedAt) : undefined;
  const activity = row?.summary.activity;
  const errorActivity = status === "error" && (activity === "recovery" || activity === "failed") ? activity : undefined;
  const character = errorActivity ?? status;
  const label = errorActivity ? t(`status.${errorActivity}`) : status === "running" && activity ? activityLabel(model.lang.value, activity) : status ? activityStatusLabel(t, status) : "";
  const interrupted = status !== "running" && row?.summary.latest_run_stop_reason === "app_shutdown";
  // Informational only: the failure names its own Run; stopping stays with the existing Activity action.
  const settlement = work.stopSettlementFailure;
  const line = <div key="conversation-status" class={`work-row conversation-status${running ? " conversation-status-tools" : ""}`}>{status === "idle" ? <StatusMark status="idle" label={interrupted ? t("core.runInterrupted") : statusLabel(t, "idle")} /> : status ? <><ConversationCharacter name={statusCharacter(character ?? "neutral")} running={status === "running"} /><span>{interrupted ? t("core.runInterrupted") : label}</span>
    {running ? <span class="conversation-status-run">
      <Tooltip className="conversation-status-description-tooltip" label={running.label}><span tabIndex={0} data-status-description>{running.label}</span></Tooltip>
      <span class="conversation-status-facts">
        {work.running.length > 1 ? <span>{t("work.runningCount", { n: work.running.length })}</span> : null}
        {start === undefined ? null : <span data-run-elapsed><ClockElapsed clock={model.now} started={start} /></span>}
      </span>
    </span> : null}
  </> : " "}</div>;
  // Supporting text under the status (Material 3 supporting text): it wraps in full, never ellipsized.
  return <>{line}
    {settlement ? <div key="conversation-stop-settlement" class="conversation-stop-note muted" data-stop-settlement-failure={settlement.failure} data-stop-settlement-run={settlement.runId}>{t(`run.stopSettlement.${settlement.failure}`, { run: settlement.runId })}</div> : null}
    <span key="conversation-announcement" class="conversation-announcement" data-conversation-announcement role="status" aria-live="polite" aria-atomic="true">
      {interrupted ? t("core.runInterrupted") : status === "idle" ? statusLabel(t, "idle") : label}
    </span>
  </>;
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
    <OwnerDiagnostic t={t} {...recovery} />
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
  const needCommand = step.commandTruncated || !step.command;
  const fullCommand = full?.id === step.executionId ? full.command : undefined;
  useEffect(() => {
    if (!open || !readable || !needCommand || fullCommand) return;
    const cancel = new Cancel();
    void model.ops.shellCommand(step.executionId, { cancel }).then(out => {
      if (out.ok && !cancel.cancelled) setFull({ id: step.executionId, command: out.value });
    });
    return () => cancel.cancel();
  }, [model, open, readable, needCommand, fullCommand, step.executionId]);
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
  return <Message bot={speaker.kind === "shellboy"} who={sender.header ? { ...sender.header, role: t("convo.modelSender") } : sender.label} at={at} text={body?.text ?? displayText ?? ""} copyMessage={(node.items === null || nodeAuthoritative) && completeBody(body) ? t("convo.copyMessage") : undefined} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")}>
    <MessageRelation model={model} id={node.node_id!} provenance={node.provenance?.message} />
    {sender.claim ? <div class="caption">{sender.claim}</div> : null}
    <BodyReadButton model={model} nodeId={node.node_id!} itemIdentity={itemIdentity} typedNode={nodeAuthoritative} unavailable={!nodeAuthoritative && node.items !== null} />
  </Message>;
}

function BodyReadButton({model,nodeId,itemIdentity,typedNode,unavailable}:{model:AppModel;nodeId:string;itemIdentity?:string;typedNode?:boolean;unavailable?:boolean}) {
  const body=model.bodyState(nodeId,itemIdentity);
  if (unavailable) return <span class="muted caption" data-body-unavailable="">{model.t.value("work.textUnavailable")}</span>;
  return <Button variant="ghost" onClick={() => void model.loadBody(nodeId, typedNode ? { kind: "typed", identity: undefined } : itemIdentity === undefined ? undefined : { kind: "typed", identity: itemIdentity })}>{body?.loading ? model.t.value("convo.loadingBody") : model.t.value("convo.fullMessage")}</Button>;
}

function speakerDisplay(speaker: Speaker, model: AppModel) {
  const t = model.t.value;
  const title = speaker.kind === "model" ? model.senderTitles.values.value.get(speaker.threadId) : undefined;
  return projectSpeakerDisplay(speaker, title, {
    you: t("convo.you"), shellboy: t("convo.shellboy"), cli: t("convo.cli"), model: t("convo.modelSender"),
    unknownModel: t("convo.unknownModelSender"), unknown: t("convo.unknownSender"),
    claimed: label => t("convo.senderClaimedLabel", { label }),
  });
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

function ProjectedMessage({ model, row, authorizedText, wholeMessage, provenance, bodyPartial, bodyUnavailable, nodeAuthoritative }: { provenance?: CaptionProvenance; model: AppModel; row: Extract<ConversationRow, {type:"message"}>; authorizedText: string; wholeMessage?: "inline" | "read"; bodyPartial?: boolean; bodyUnavailable?: boolean; nodeAuthoritative?: boolean }) {
  const t = model.t.value;
  const at = useClockText(model.localDate, date => formatClock(row.at, false, date, model.lang.value), [row.at, model.lang.value]);
  const threadId = model.handle.value?.threadId;
  const point = threadId !== undefined ? formatRoute({ view: "branches", threadId, nodeId: row.id }) : undefined;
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
    <Message bot={row.speaker.kind === "shellboy"} who={header} at={at} text={renderedText} copyMessage={canCopy ? t("convo.copyMessage") : undefined} actions={<>
      {mark}
      {point ? <a class="quiet" href={point}>{t("branches.fromHere")}</a> : null}
    </>} copyLabel={t("code.copy")} copiedLabel={t("code.copied")} copyFailedLabel={t("output.copyFailed")}>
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
    </Message>
  );
}

/** The one place that fixes the Activity section order: running, pending, services, schedules. Every section is always shown, with an empty line when it has no rows. Attachments are their own tab after it. */
const activitySections = [
  { key: "running", label: "work.running", kind: "step", icon: "work.command" },
  { key: "pending", label: "panel.pending", kind: "message", icon: "panel.awaiting_reply" },
  { key: "service", kind: "service" },
  { key: "schedule", kind: "schedule" },
  { key: "context-command" },
] as const;

function PanelPossessions({ model, platform }: { model: AppModel; platform: ReturnType<typeof useArtifactReveal> }) {
  const t = model.t.value;
  const state = model.attachmentSection.state.value;
  const attachmentHeading = useRef<HTMLHeadingElement>(null);
  const committedRemoval = useRef<string>();
  const owner = model.data.owner.value;
  const instance = owner.state === "connected" ? owner.info.instance_id : undefined;
  const thread = model.handle.value?.threadId;
  const allowed = !!instance && !!thread && model.data.coreManagement.value && model.connection.value === "connected";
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
    {model.data.capabilities.value.includes(CAPABILITY_ARTIFACTS) ? <ArtifactList model={model} platform={platform} onSelect={(id, opener) => model.openInPanel({ kind: "artifact", id }, panelFocusReturn(opener), true)} /> : null}
    {model.data.capabilities.value.includes(CAPABILITY_ATTACHMENT_PAGE) ? <PanelSection headingRef={attachmentHeading} label={t("panel.attachments")} count={state.loaded ? state.items.length : undefined}
      resource={{ value: state.loaded ? state.items : undefined, loading: state.loading, error: state.error }} disconnected={model.connection.value !== "connected"}
      partial={state.loaded && !state.complete} loadingLabel={t("panel.attachmentsLoading")} unavailableLabel={t("panel.attachmentsFailed")} refreshFailedLabel={t("activity.refreshFailed")}
      emptyLabel={<EmptyState compact role="empty.panelAttachments" title={t("panel.empty.attachments")} body={t("panel.empty.attachmentsBody")} />}>
      {refusal && refusal.thread === thread && refusal.instance === instance && <Notice tone="bad"><OwnerDiagnostic t={t} message={refusal.error.message}
        code={"code" in refusal.error ? refusal.error.code : undefined} hint={refusal.error.kind === "owner" ? refusal.error.hint : undefined} /></Notice>}
      {state.items.map(row => {
        const name = row.path.split(/[\\/]/).filter(Boolean).at(-1) ?? row.path;
        return <SectionRow key={row.attachment_id}><ListRow card id={row.attachment_id}
        title={name} icon="panel.attachment"
        afterActions={allowed && row.selected && instance && thread && row.thread_id === thread ? <Button variant="ghost" label={t("attachment.removeNamed", { name })}
          disabled={pending} onClick={event => { committedRemoval.current = undefined; select({ id: row.attachment_id, name, image: row.kind === "image", managed: row.managed, thread, instance, opener: event.currentTarget }); }}>{t("attachment.remove")}</Button> : undefined}
        subtitle={t(row.kind === "image" ? "panel.attachmentImage" : "panel.attachmentFile")}
        selected={model.panelOpener.value.possessions?.id === row.attachment_id}
        onSelect={opener => model.openInPanel({ kind: "attachment", id: row.attachment_id }, panelFocusReturn(opener), true)} /></SectionRow>;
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
      {state.cursor !== undefined ? <Button disabled={state.loadingMore} disabledReason={t("common.loadingRows")} onClick={() => model.attachmentSection.more()}>{t("panel.attachmentsMore")}</Button> : null}
    </PanelSection> : null}
  </div>;
}

/** The one reader of the 1 s clock in a panel list: each second re-renders this text, not the list. */
/** `before` and the time since `startedAt`, joined; the clock is read only inside `ClockElapsed`. */
function panelSubtitle(model: AppModel, before: readonly (string | undefined)[], startedAt?: string, after: readonly (string | undefined)[] = []): ComponentChildren {
  const started = parseTime(startedAt);
  const parts: ComponentChildren[] = [...before.filter(Boolean), ...(started === undefined ? [] : [<ClockElapsed key="elapsed" clock={model.now} started={started} />]), ...after.filter(Boolean)];
  return parts.length ? parts.flatMap((part, index) => index ? [" · ", part] : [part]) : undefined;
}

function panelFocusReturn(opener?: HTMLElement): (() => boolean) | undefined {
  if (!opener) return;
  return () => {
    if (!opener.isConnected || opener.closest("[hidden]")) return false;
    opener.focus();
    return opener.ownerDocument.activeElement === opener;
  };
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

function ContextCommands({ model }: { model: AppModel }) {
  const t = model.t.value;
  const state = model.contextCommands.state.value;
  const disconnected = model.connection.value !== "connected";
  return <PanelSection label={t("contextCommands.heading")} count={state.loaded ? state.items.length : undefined}
    resource={{ value: state.loaded ? state.items : undefined, loading: state.loading, error: state.error }} disconnected={disconnected}
    partial={state.loaded && !state.complete}
    loadingLabel={t("common.loading")} emptyLabel={t("contextCommands.empty")} unavailableLabel={t(disconnected ? "contextCommands.listUnavailable" : "activity.listReadFailed")} refreshFailedLabel={t("activity.refreshFailed")}>
    {state.items.map(row => <SectionRow key={row.name}><ListRow card id={row.name} title={row.name}
      onSelect={opener => model.openInPanel({ kind: "context-command", id: row.name }, panelFocusReturn(opener), true)} /></SectionRow>)}
    {state.loadingMore ? <p role="status">{t("common.loading")}</p> : null}
    {state.cursor !== undefined ? <Button disabled={state.loadingMore} disabledReason={t("common.loadingRows")} onClick={() => model.contextCommands.more()}>{t("contextCommands.more")}</Button> : null}
  </PanelSection>;
}

export function ActivityWorkSection({ t, kind, work, resource, disconnected, action, children }: {
  t: AppModel["t"]["value"]; kind: "running" | "pending"; work: AppModel["work"]["value"];
  resource?: NonNullable<AppModel["handle"]["value"]>["work"]["value"]; disconnected: boolean;
  action?: ComponentChildren; children?: ComponentChildren;
}) {
  const readError = resource?.error ? t("common.readError", { message: resource.error.message }) : kind === "pending" ? t("activity.listReadFailed") : undefined;
  const section = activitySections.find((section): section is Extract<typeof section, { key: "running" | "pending" }> => section.key === kind)!;
  return <PanelSection label={t(section.label)} count={work[kind].length}
    resource={resource} disconnected={disconnected} partial={work.partial} action={action}
    loadingLabel={t("common.loading")} emptyLabel={t("schedule.none")} unavailableLabel={readError}
    refreshFailedLabel={kind === "running" ? t("activity.refreshFailed") : undefined}>{children}</PanelSection>;
}

function PanelActivity({ model, visible }: { model: AppModel; visible: boolean }) {
  const t = model.t.value;
  const [runStopConfirm, setRunStopConfirm] = useState<{ runId: string; opener: HTMLButtonElement }>();
  const requestStop = useContext(RequestShellStop);
  const work = model.work.value;
  const selected = model.panelOpener.value.work;
  const runId = model.details.value?.run_id;
  const runStopMenu = useRowMenu(runId ? { label: t("activity.runningActions"), entries: [{ key: "stop-run", label: t("action.stopEverythingConfirm"), icon: "action.stop", destructive: true, onSelect: (_, opener) => { if (opener instanceof HTMLButtonElement) setRunStopConfirm({ runId, opener }); } }] } : undefined);
  const resource = model.handle.value?.work.value;
  const disconnected = model.connection.value !== "connected";
  return <div class="panel-list" data-panel-list="work">
    {activitySections.map(section => {
      if (section.key === "context-command") return <ContextCommands key={section.key} model={model} />;
      if (section.key === "service" || section.key === "schedule") {
        const kind = section.kind;
        return <SchedulePanel key={`${model.handle.value?.threadId}:${kind}`} model={model} kind={kind} open={(id, opener) => model.openInPanel({ kind, id }, panelFocusReturn(opener), true)} />;
      }
      const rows = work[section.key];
      const showRunStop = section.key === "running";
      return <ActivityWorkSection key={section.key} kind={section.key} t={t} work={work} resource={resource} disconnected={disconnected}
        action={showRunStop ? <>{runStopMenu.trigger}{runStopMenu.menu}</> : undefined}>
        {rows.map(row => {
        const state = row.state === "accepted" ? t("work.accepted") : t("work.held");
        const command = section.kind === "step" ? row.command : undefined;
        // The Work projection already uses toolLabel for the owner description.
        const label = toolLabel(row.label, command, t("work.textUnavailable"));
        const shell = section.kind === "step" ? model.shells.value.get(row.id) : undefined;
        const shellRunning = section.kind === "step" && row.state === "running";
        // Only Core's typed foreground fact on a running shell; absent or null shows no word.
        const placement = shellRunning && typeof shell?.foreground === "boolean" ? shell.foreground ? "foreground" : "background" : undefined;
        return <SectionRow key={row.id}><ListRow card id={row.id} title={label} stacked={shellRunning} command={command?.trim() !== label ? command : undefined}
          subtitle={panelSubtitle(model, section.kind === "step" ? [] : [state], visible ? row.startedAt : undefined)} icon={section.icon}
          selected={selected?.kind === section.kind && selected.id === row.id}
          onSelect={opener => model.openInPanel({ kind: section.kind, id: row.id }, panelFocusReturn(opener), true)} menuLabel={t("panel.rowActions")}
          actions={section.kind === "message" ? [panelCancel(model, row.id)] : section.kind === "step" && model.canActOnShell(row.id) ? shellActionEntries(model, row.id, command ?? row.label, requestStop) : undefined} error={panelOperationError(model, row.id)}>
          {placement ? <StatusMark shell status="running" label={t(`work.${placement}`)} /> : null}
        </ListRow></SectionRow>;
      })}</ActivityWorkSection>;
    })}
    {runStopConfirm ? <RunStopConfirmation model={model} target={runStopConfirm} close={() => setRunStopConfirm(undefined)} confirm={id => void model.stopRun(id)} /> : null}
  </div>;
}

function PanelReplies({ model, side, visible }: { model: AppModel; visible: boolean; side: "owed_by" | "asked_by" }) {
  const t = model.t.value;
  const tab = side === "owed_by" ? "reply-needed" : "awaiting-reply";
  const { page, count } = model.replyPages.presentation(side);
  // Core's typed list of owed duties held open by this Thread's own ask; never derived here.
  const askedBack = side === "owed_by" ? model.details.value?.pending_replies?.awaiting_own_ask : undefined;
  return <div class="panel-list" data-panel-list={tab}>
    <PanelSection label={t(side === "owed_by" ? "panel.heading.reply_needed" : "panel.heading.awaiting_reply")} count={count?.count}
      resource={{ value: page.loaded ? page.items : undefined, loading: page.loading, error: page.error }} disconnected={model.connection.value !== "connected"}
      partial={count?.exact === false} loadingLabel={t("common.loading")} unavailableLabel={page.error ? errorMessage(page.error) : t("activity.listReadFailed")} refreshFailedLabel={t("activity.refreshFailed")}
      emptyLabel={<EmptyState compact role={side === "owed_by" ? "empty.panelReplies" : "empty.panelAwaiting"} title={t(side === "owed_by" ? "panel.empty.owed" : "panel.empty.asked")} body={t(side === "owed_by" ? "panel.empty.owedBody" : "panel.empty.askedBody")} />}>
    {page.items.map(reply => {
      const human = reply.recipient.kind === "name" && reply.recipient.name === "human";
      const peer = side === "owed_by" ? reply.sender.thread_id : reply.recipient.kind === "thread" ? reply.recipient.thread_id : undefined;
      const title = peer ? model.rowById.value.get(peer)?.summary.title || peer : undefined;
      const senderSpeaker = speakerOf({ kind: "message", provenance: { sender: reply.sender } });
      const senderDisplay = speakerDisplay(senderSpeaker, model);
      const senderLabel = senderDisplay.header
        ? `${senderDisplay.header.label}${senderDisplay.header.fallbackId ? ` ${senderDisplay.header.fallbackId}` : ""}${senderDisplay.claim ? ` · ${senderDisplay.claim}` : ""}`
        : [senderDisplay.label, senderDisplay.claim].filter(Boolean).join(" · ");
      const party = side === "owed_by" ? senderLabel
        : human ? t("convo.you") : title ?? (reply.recipient.kind === "name" ? reply.recipient.name : undefined);
      const target = peer && peer !== model.selectedId.value ? formatRoute({ view: "conversation", threadId: peer }) : undefined;
      const actions = [...(target ? [{ key: "open", icon: "nav.conversation" as const, label: t("panel.openThread"), href: target }] : []),
        ...(side === "asked_by" ? [panelCancel(model, reply.message_id, "reply")] : [])];
      return <SectionRow key={reply.message_id}><ListRow card id={reply.message_id} title={reply.excerpt || t("work.textUnavailable")} stacked={{ label: party }}
        subtitle={panelSubtitle(model, [], visible ? reply.created_at : undefined, [askedBack?.some(duty => duty.message_id === reply.message_id) ? t("convo.relation.awaiting_own_ask") : undefined])} waiting={side === "asked_by" && human} selected={model.panelOpener.value[tab]?.id === reply.message_id}
        menuLabel={t("panel.rowActions")} actions={actions} error={panelOperationError(model, reply.message_id)} onSelect={opener => model.openInPanel({ kind: "reply", id: reply.message_id, replySide: side }, panelFocusReturn(opener), true)} /></SectionRow>;
    })}
    {page.loadingMore ? <p role="status">{t("common.loading")}</p> : null}
    {page.cursor ? <Button disabled={page.loadingMore} disabledReason={t("common.loadingRows")} onClick={() => model.replyPages.more(side)}>{t("panel.attachmentsMore")}</Button> : null}
    </PanelSection>
  </div>;
}

function ThreadAnalytics({ model, threadId }: { model: AppModel; threadId: string }) {
  const [observation, setObservation] = useState<ReturnType<AppModel["observeThreadAnalytics"]>>();
  useEffect(() => {
    const next = model.observeThreadAnalytics(threadId);
    setObservation(next);
    return () => next.close();
  }, [model, threadId]);
  const t = model.t.value;
  const usage = observation?.usage.value;
  const rows = usage ? [
    { key: t("usage.input"), value: tokenTotal(t, usage.conversation.input, usage.scopeIncomplete, model.lang.value), mono: true },
    { key: t("usage.output"), value: tokenTotal(t, usage.conversation.output, usage.scopeIncomplete, model.lang.value), mono: true },
    { key: t("usage.cached"), value: tokenTotal(t, usage.conversation.cached, usage.scopeIncomplete, model.lang.value), mono: true },
    { key: t("series.cacheRate"), value: [usage.cachedPercent === undefined ? t("analytics.noValue") : `${usage.cachedPercent}%`, usage.cacheExcluded ? excludedUsageLabel(t, usage.cacheExcluded) : undefined].filter(Boolean).join(" · "), mono: true },
    { key: t("usage.attempts"), value: usage.attempts, mono: true },
  ] : [];
  const summary = usage?.summary;
  const status = observation?.status.value;
  const unavailable = (failed: boolean | undefined) => !status || status.loading ? t("common.loading") : t(failed ? "threadSettings.infoReadFailed" : "common.notReadable");
  const usageUnavailable = unavailable(status?.usageFailed && !status.usageLoaded);
  return <div class="stack" data-panel-info="">
    <Section title={t("usage.conversation")} sub={t("usage.retained")} source={<code>usage.get</code>}>
      {rows.length ? <KeyValue rows={rows} /> : <p class="muted caption">{usageUnavailable}</p>}
      {status?.usageFailed && status.usageLoaded ? <p role="status" class="muted caption">{t("activity.refreshFailed")}</p> : null}
    </Section>
    <UsageSummarySection t={t} summary={summary} language={model.lang.value} usageUnavailable={usageUnavailable}
      refreshFailed={status?.usageFailed && status.usageLoaded} />
    <RecentCompactions t={t} read={observation?.compactions.value} loading={!status || status.loading}
      dateKey={model.localDate} language={model.lang.value} />
  </div>;
}

export function UsageSummarySection({ t, summary, language, usageUnavailable, refreshFailed }: {
  t: AppModel["t"]["value"]; summary: NonNullable<ReturnType<AppModel["observeThreadAnalytics"]>["usage"]["value"]>["summary"];
  language: AppModel["lang"]["value"]; usageUnavailable: string; refreshFailed?: boolean;
}) {
  return <Section title={t("usage.summary")} source={<code>usage.get</code>}>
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
  return <Section title={t("usage.recentCompaction")} source={<code>compact.list</code>}>
      {compactions?.length ? <DataTable caption={t("ana.section.compaction")} flat columns={[{ label: t("compact.at") }, { label: t("compact.kind") }, { label: t("threadSettings.inputBeforeAfter") }]}
        rows={compactions.map(event => ({ key: event.id, cells: [event.at ? <ClockTime dateKey={dateKey} at={event.at} language={language} seconds /> : unreadable, event.kind,
          t("threadSettings.inputRange", { before: event.triggerInput === undefined ? unreadable : formatTokens(event.triggerInput), after: event.afterInput === undefined ? unreadable : formatTokens(event.afterInput) })] }))} />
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
  const backRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (backRef.current?.offsetParent) backRef.current.focus(); }, []);
  const back = <Button buttonRef={backRef} variant="ghost" aria-label={t("panel.backToTab", { tab: tabLabel })} data-panel-back onClick={onBack}><Icon role="panel.back" size="small" /><span data-icon-label="">{tabLabel}</span></Button>;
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
    {replyCancel ? <Button disabled={replyCancel.disabled} disabledReason={replyCancel.disabledReason} onClick={replyCancel.run}>{replyCancel.label}</Button> : null}
  </section>;
}

export function activityTab(t: AppModel["t"]["value"], { running, pending, partial }: AppModel["work"]["value"]) {
  const count = running.length + pending.length;
  return { id: "work", label: t("panel.tab.work"), icon: "panel.work" as const, count: partial ? `${count}+` as const : count };
}

function RightPanel({ model, panelCollapsed = false, phone, destination, clearDestination, onSheetActiveLabel, onChangeOwner }: { model: AppModel; panelCollapsed?: boolean; phone?: boolean; onSheetActiveLabel?: (label: string | undefined) => void; destination?: SettingsDestination | undefined; clearDestination: () => void; onChangeOwner?: (field: RoutedThreadSetting) => void }) {
  const t = model.t.value;
  const caps = model.data.capabilities.value;
  const supportsAttachments = caps.includes(CAPABILITY_ATTACHMENT_PAGE);
  const supportsArtifacts = caps.includes(CAPABILITY_ARTIFACTS);
  const owner = model.data.owner.value;
  const threadId = model.handle.value?.threadId;
  const activeAttachments = supportsAttachments && !panelCollapsed && model.panelTab.value === "possessions";
  useEffect(() => activeAttachments && owner.state === "connected" && threadId
    ? model.attachmentSection.observe(threadId) : undefined, [model, activeAttachments, owner, threadId]);
  const selectedTab = !(supportsAttachments || supportsArtifacts) && model.panelTab.value === "possessions" ? "work" : model.panelTab.value;
  const replyCount = (side: "owed_by" | "asked_by") => {
    return formatCount(model.replyPages.presentation(side).count);
  };
  const tabs = [
    activityTab(t, model.work.value),
    { id: "reply-needed", label: t("panel.tab.reply_needed"), heading: t("panel.heading.reply_needed"), icon: "panel.reply_needed" as const, count: replyCount("owed_by") },
    { id: "awaiting-reply", label: t("panel.tab.awaiting_reply"), heading: t("panel.heading.awaiting_reply"), icon: "panel.awaiting_reply" as const, count: replyCount("asked_by") },
    ...((supportsAttachments || supportsArtifacts) ? [{ id: "possessions", label: t("panel.tab.possessions"), icon: "panel.attachment" as const }] : []),
    { id: "info", label: t("threadSettings.appearance"), icon: "panel.information" as const },
    { id: "settings", label: t("threadSettings.tab"), icon: "panel.threadSettings" as const },
  ];
  const detail = model.panelDetail.value;
  useEffect(() => {
    if (panelCollapsed || !detail) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && event.target instanceof Node && root.current?.contains(event.target)) {
        event.preventDefault(); closeDetail();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [model, detail, panelCollapsed]);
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
  const scheduleHandle = model.handle.value;
  const scheduleShown = (phone || panelVisible) && !panelCollapsed && selectedTab === "work";
  useEffect(() => scheduleShown ? scheduleHandle?.observeDefinitions() : undefined, [scheduleShown, scheduleHandle]);
  useLayoutEffect(() => scheduleShown && owner.state === "connected" && threadId
    ? model.observeContextCommands(threadId) : undefined, [model, scheduleShown, owner, threadId]);
  const artifactId = detail?.kind === "artifact" ? detail.id : undefined;
  const artifactsShown = supportsArtifacts && (phone || panelVisible) && !panelCollapsed && model.panelTab.value === "possessions";
  const artifactPlatform = useArtifactReveal(artifactsShown, owner);
  useEffect(() => artifactsShown && owner.state === "connected" && threadId
    ? model.artifacts.observeList(threadId) : undefined, [model, artifactsShown, owner, threadId]);
  useEffect(() => artifactsShown && owner.state === "connected" && threadId && artifactId
    ? model.artifacts.observeHistory(threadId, artifactId) : undefined, [model, artifactsShown, owner, threadId, artifactId]);
  const usageThread = panelVisible && !panelCollapsed && selectedTab === "info" && !detail && owner.state === "connected" ? threadId : undefined;
  const usageKey = usageThread && owner.state === "connected" ? JSON.stringify([owner.info.instance_id, usageThread]) : undefined;
  const focusAfterBack = useRef<PanelFocusTarget & { restore?: () => boolean }>();
  useLayoutEffect(() => {
    const focus = focusAfterBack.current;
    focusAfterBack.current = undefined;
    if (focus && canRestorePanelFocus(focus, model.panelTab.peek(), model.panelDetail.peek() ?? undefined, panelCollapsed) ) {
      const row = focus.rowId && [...root.current?.querySelectorAll<HTMLElement>('[data-panel-row-id]') ?? []]
        .find(candidate => candidate.dataset.panelRowId === focus.rowId);
      if (row && panelFocusReturn(row.querySelector<HTMLElement>('[data-panel-row-trigger]') ?? undefined)?.()) return;
      if (focus.restore?.()) return;
      root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    }
  }, [detail, panelCollapsed, model]);
  const dispatchPanel = (intent: SidePanelIntent) => {
    const target = model.panelDetail.peek();
    const effect = transitionSidePanel(intent, model.panelTab.peek(), target ?? undefined, !!phone);
    if (effect.kind === "select") {
      clearDestination();
      model.setPanelTab(effect.tab);
    } else {
      focusAfterBack.current = { ...effect.focus, restore: effect.focus.rowId ? undefined : target?.opener };
      model.closePanelDetail();
    }
  };
  const closeDetail = () => dispatchPanel({ type: "back" });
  const select = (id: string) => dispatchPanel({ type: "select", tab: id as import("../../../ui-core/src/model").RightPanelTab });
  return <aside id="conversation-right-panel" ref={root} class={`details${panelCollapsed ? " details-collapsed" : ""}`} aria-label={t("panel.title")} data-panel-root="" data-phone-panel={phone || undefined} data-panel-rail={panelCollapsed ? "" : undefined}>
    <PanelTabs label={t("panel.title")} items={tabs} selected={selectedTab} rail={panelCollapsed} placement={phone ? "sheet" : "dock"} onSheetActiveLabel={onSheetActiveLabel} onSelect={select} />
    <div class="panel-pages">
      {tabs.map(tab => {
        const { active, drilledIn, hidden } = panelPage(tab.id, selectedTab, detail ?? undefined, panelCollapsed);
        return <PanelPage key={tab.id} id={tab.id} hidden={hidden}>
          {tab.id === "settings" ? (active && !panelCollapsed && model.details.value ? <ThreadSettingsPanel key={owner.state === "connected" ? owner.info.instance_id ?? "connected" : owner.state} model={model} details={model.details.value} destination={destination} onChangeOwner={onChangeOwner} /> : null) : <div class="panel-list-frame" hidden={!!drilledIn}>{tab.id === "work" ? <PanelActivity model={model} visible={(phone || panelVisible) && active && !panelCollapsed && !drilledIn} /> : tab.id === "info" ? (usageThread ? <ThreadAnalytics key={usageKey} model={model} threadId={usageThread} /> : null) : tab.id === "possessions" ? <PanelPossessions model={model} platform={artifactPlatform} /> : <PanelReplies model={model} visible={(phone || panelVisible) && active && !panelCollapsed && !drilledIn} side={tab.id === "reply-needed" ? "owed_by" : "asked_by"} />}</div>}
          {drilledIn && detail ? <PanelDetail visible={!!(phone || panelVisible)} key={`${detail.kind}:${detail.id}`} model={model} tabLabel={tab.label} onBack={closeDetail} artifactPlatform={artifactPlatform} /> : null}
        </PanelPage>;
      })}
    </div>
    {!phone ? <ShellFooter side="right"><ShellToggle panel expanded={!panelCollapsed} label={t(panelCollapsed ? "panel.expand" : "panel.collapse")} onClick={() => model.togglePanel()} /></ShellFooter> : null}
  </aside>;
}

export function OrderedHistory({ model, handle, win, t, openThreadSettings }: { model: AppModel; handle: NonNullable<AppModel["handle"]["value"]>; win: AppModel["longReader"]["value"]; t: AppModel["t"]["value"]; openThreadSettings?: OpenThreadSettings }) {
  const [boundary, setBoundary] = useState<{ attempt: string; ordinal: number } | undefined>();
  useEffect(() => {
    let attempt: string | undefined;
    return effect(() => {
      const next = handle.handoff.value[0]?.attemptId;
      if (next === attempt) return;
      attempt = next;
      setBoundary(next === undefined ? undefined : { attempt: next, ordinal: win?.total ?? 0 });
    });
  }, [handle, win]);
  if (!model.historySupported) return <Notice tone="bad" title={t("convo.unsupportedOwner")} />;
  if (!win) return <LoadingRows label={t("convo.loading")} rows={5} />;
  return <><ReplyAnnouncement handle={handle} win={win} t={t} /><WindowedScroll model={model} win={win} live={null} renderRow={() => <></>}
    renderAcceptedView={snapshot => <SavedWindowContent model={model} snapshot={snapshot} openThreadSettings={openThreadSettings} />}
    onVisibleNodes={(snapshot, ids) => win.setVisibleRequestNodes(snapshot, ids)} liveBoundary={boundary?.ordinal} /></>;
}

export function Conversation({ model, panelCollapsed = false, rightPanelWidth, onPanelWidth, phonePanel, onTogglePhonePanel, onClosePhonePanel, onOpenPhonePanel, onRenameThread }: { model: AppModel; panelCollapsed?: boolean; rightPanelWidth?: number; onPanelWidth?: (width: number) => void; phonePanel?: boolean; onTogglePhonePanel?: () => void; onClosePhonePanel?: () => void; onOpenPhonePanel?: () => void; onRenameThread?: () => void }) {
  const [sheetActiveLabel, setSheetActiveLabel] = useState<string>();
  const t = model.t.value;
  const handle = model.handle.value;
  const win = model.longReader.value;

  const details = model.details.value;
  const context = model.context.value;
  const root = useRef<HTMLDivElement>(null);
  const hasComposer = !!handle;
  const [shellStopTarget, setShellStopTarget] = useState<{ executionId: string; command: string }>();
  const shellStopReturnFocus = useRef<HTMLElement | null>(null);
  const requestShellStop = (target: { executionId: string; command: string }) => {
    shellStopReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setShellStopTarget(target);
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
  const [settingsDestination, setSettingsDestination] = useState<SettingsDestination>();
  const clearDestination = () => setSettingsDestination(undefined);
  const tab = model.panelTab.value;
  useLayoutEffect(() => {
    if (settingsDestination && (settingsDestination.thread !== handle?.threadId || tab !== "settings")) clearDestination();
  }, [settingsDestination, handle, tab]);
  const destination = settingsDestination?.thread === handle?.threadId ? settingsDestination : undefined;
  const openPhonePanelIfHidden = () => {
    const pane = root.current?.parentElement?.querySelector<HTMLElement>("[data-panel-root]");
    if (pane && getComputedStyle(pane).display === "none") onOpenPhonePanel?.();
  };
  const openThreadPanel = (tab: "info" | "settings", field: SettingsDestination["field"] = "connection") => {
    if (tab === "settings" && handle) {
      const request: SettingsDestination = { thread: handle.threadId, field,
        consume: () => setSettingsDestination(current => current === request ? undefined : current) };
      setSettingsDestination(request);
    } else clearDestination();
    model.setPanelTab(tab);
    openPhonePanelIfHidden();
  };
  const changeSettingOwner = (field: RoutedThreadSetting) => {
    // The composer is outside the modal phone panel. Release the modal before its search takes focus.
    if (phonePanel) flushSync(() => onClosePhonePanel?.());
    if (field === "title") onRenameThread?.();
    else model.openModelPicker();
  };
  const diagnostic = win?.diagnostic.value;

  return (
    <RequestShellStop.Provider value={requestShellStop}><>
      <div ref={root} class="convo">
        {diagnostic ? <output hidden data-window-diagnostic="true"
          data-reason={diagnostic.reason} data-generation={diagnostic.generation}
          data-revision={diagnostic.revision ?? ""} data-owner-epoch={diagnostic.ownerEpoch} /> : null}
        {handle ? <OpenPhonePanelIfHidden.Provider value={openPhonePanelIfHidden}><OrderedHistory model={model} handle={handle} win={win} t={t} openThreadSettings={field => openThreadPanel("settings", field)} /></OpenPhonePanelIfHidden.Provider> :
          <EmptyState role="empty.noThread" title={t("convo.noThread")} body={t("convo.noThreadBody")}>
            <Button variant="primary" onClick={() => void model.createThread()}>{t("action.new")}</Button>
          </EmptyState>}
        <ConversationStatus key="permanent-conversation-status" model={model} />
        {handle ? <><UnconfirmedSendNotice model={model} /><div class="dock"><ConversationComposer model={model} allowImages allowStop
          configurationRecovery={<ConnectionRecovery model={model} />}
          recovery={<RecoveryNotice key={handle.threadId} model={model} />}
          start={details ? <ModelPicker model={model} details={details} onThreadSettings={() => openThreadPanel("settings")} /> : undefined}
          context={context ? <ContextRing facts={context} lang={model.lang.value} label={t("context.title")} stateLabel={t(`context.state.${context.state}`)} offLabel={t("context.off")} onOpen={() => openThreadPanel("info")} /> : undefined}
        /></div></> : null}
        {handle ? <div class="phone-panel-footer"><ShellFooter side="right"><ShellToggle panel expanded={!!phonePanel} label={t(phonePanel ? "panel.collapse" : "panel.expand")} onClick={() => onTogglePhonePanel?.()} /></ShellFooter></div> : null}
      </div>
      {handle && !phonePanel && onPanelWidth ? <LayoutSeparator side="right" label={t("panel.resize")} controls="conversation-right-panel"
        width={readRightPanelWidth(rightPanelWidth)} min={RIGHT_PANEL_WIDTH_MIN} max={RIGHT_PANEL_WIDTH_MAX}
        disabled={panelCollapsed} onWidth={onPanelWidth} /> : null}
      {handle && !phonePanel ? <RightPanel key={handle.threadId} model={model} panelCollapsed={panelCollapsed} destination={destination} clearDestination={clearDestination} onChangeOwner={changeSettingOwner} /> : null}
      {handle && phonePanel ? <WorkSheet open title={sheetActiveLabel ? `${t("panel.title")} · ${sheetActiveLabel}` : t("panel.title")} close={{ label: t("common.close"), focus: model.panelDetail.value?.activityRowOnPhone ? "initial" : undefined }} onClose={() => onClosePhonePanel?.()} getReturnFocusTarget={() => root.current?.querySelector<HTMLElement>(".phone-panel-footer .shell-toggle-panel") ?? null}><RightPanel key={handle.threadId} model={model} phone onSheetActiveLabel={setSheetActiveLabel} destination={destination} clearDestination={clearDestination} onChangeOwner={changeSettingOwner} /></WorkSheet> : null}
      {shellStopTarget ? <WorkSheet open role="alertdialog" dismissOnOutside={false} title={t("action.shellStop")} close={{ label: t("thread.deleteCancel"), focus: "initial" }} describedBy="shell-stop-description" onClose={() => setShellStopTarget(undefined)} getReturnFocusTarget={() => shellStopReturnFocus.current}>
        <div class="shell-stop-confirmation"><p id="shell-stop-description">{t("action.shellStopConfirmCommand", { command: shellStopTarget.command })}</p><Button variant="stop" onClick={() => { const {executionId}=shellStopTarget; setShellStopTarget(undefined); void model.stopShell(executionId); }}>{t("action.shellStop")}</Button></div>
      </WorkSheet> : null}
    </></RequestShellStop.Provider>
  );
}
