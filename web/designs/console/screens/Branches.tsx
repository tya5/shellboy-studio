import { displayThreadTitle } from "../../../ui-core/src/threads";
import { refusalWords } from "../../../ui-core/src/refusal-words";
import { CountPhrase, countFact } from "../system/components/StableValue";
import { ownedScrollport } from '../system/owned-scrollport';
import { useClockPane, useClockText } from "./clock-display";
// Branches (#138): a Thread's lines of work as coloured vertical lanes, where each split off, the two picked lines
// compared from their split, and New branch / Rewind on a selected message. Approved mock:
// web/designs/console/mocks/branches.tsx on wip/studio-branches-redesign-mock (53cf3c7). No flicker: rows keep
// their Core-ID keys across re-reads, loading shows only on the first read and on Show more, and the selection,
// its open actions and the scroll position survive event refreshes.
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { HistoryItem } from "../../../data/src";
import { createConversationDisplayPlan } from "../../../ui-core/src/conversation-display-plan";
import { projectHistoryWindowItems } from "../../../ui-core/src/conversation-items";
import { SavedConversationItems } from "./Conversation";
import { CONNECTION_STATUS_ID } from "./AppConnection";
import { readFailed } from "../../../ui-core/src/accepted-page";
import { anchorCandidate, branchTitle, headNeed, formatAge, formatRoute, leavingRows, plainExcerpt, type AppModel, type BranchFamily, type BranchItem, type BranchTarget, type CompareSide, type Lane, type LaneGraph, type LaneNeed, type LaneRow, type NodeExcerpt, type RewindFacts, type Translate } from "../../../ui-core/src";
import { BranchLanes, LaneName, LaneTinted, type LaneMark, type LaneRowView } from "../system/components/BranchLanes";
import { Button } from "../system/components/Button";
import { Check } from "../system/components/Check";
import { EmptyState } from "../system/components/EmptyState";
import { Field } from "../system/components/Field";
import { Icon } from "../system/components/Icon";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";
import { LoadingRows } from "../system/components/LoadingRows";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { StatusMark } from "../system/components/StatusMark";
import { useThreadRows } from "./thread-rows";
import { ConnectionStatus, HELD, LOST_CONNECTION, READY, blocked, control, running, type Control, type ControlState } from "../system/connection-status";

/**
 * A Branches action's control (Studio issue 651): its own run first, then the lost connection, named by the status
 * bar, then the new instance's re-read of the shown family, which holds it without words.
 */
function useActionControl(model: AppModel): (run: ControlState | undefined) => Control {
  const status = useContext(ConnectionStatus);
  const lost = model.connection.value !== "connected";
  const qualified = model.branches.qualified.value;
  const t = model.t.value;
  return run => run ? { state: run } : lost ? control(blocked(LOST_CONNECTION, t), status) : qualified ? { state: READY } : { state: HELD };
}

const markOf = (l: Lane): LaneMark => ({ column: l.column, tone: l.tone });
const conversation = (threadId: string) => formatRoute({ view: "conversation", threadId });

function isGraphMessage(kind: string | undefined): boolean {
  return kind === "user" || kind === "assistant" || kind === "assistant_response" || kind === "summary";
}

function graphExcerpt(node: NodeExcerpt | HistoryItem | undefined): string | undefined {
  return isGraphMessage(node?.kind) ? plainExcerpt(node?.excerpt) : undefined;
}

function who(t: Translate, kind: string | undefined): string {
  if (kind === "user") return t("branches.whoUser");
  if (kind === "assistant" || kind === "assistant_response") return t("branches.whoAssistant");
  if (kind === "summary") return t("compact.summaryKind");
  if (kind === "tool_result") return t("branches.whoTool");
  return t("branches.whoOther");
}

function Said({ t, excerpt }: { t: Translate; excerpt: NodeExcerpt }) {
  return isGraphMessage(excerpt.kind) ? <><b>{who(t, excerpt.kind)}</b> {graphExcerpt(excerpt) ?? ""}</> : <span class="muted">{who(t, excerpt.kind)}</span>;
}

function LaneStatus({ t, item }: { t: Translate; item: BranchItem }) {
  return item.running ? <StatusMark status="running" label={t("status.running")} /> : <StatusMark status="idle" label={t("branches.idle")} word={false} />;
}

/** One line of work: its colour and name, where it came from, its size and age, and the Compare choice. */
function LineCard({ t, language, lane, name, parentName, now, picked, onPick }: { t: Translate; language: string; lane: Lane; name: string; parentName: string | undefined; now: AppModel["coarseNow"] | undefined; picked: boolean; onPick: () => void }) {
  const i = lane.item;
  const origin = i.divergence && !lane.detached && parentName ? t("branches.splitFrom", { parent: parentName, n: i.divergence.ordinal + 1 }) : lane.detached && parentName ? t("branches.apart", { parent: parentName }) : t("branches.original");
  const age = useClockText(now, clock => formatAge(i.tipAt, clock), [i.tipAt]);
  const facts = [origin, ...(i.pathNodes !== undefined ? [<CountPhrase locale={language} pattern={t("branches.messages")} facts={{ n: countFact(i.pathNodes) }} />] : []), ...(age ? [t("branches.lastAt", { age })] : [])];
  return <LaneTinted as="li" mark={markOf(lane)} class="branch-line" data-picked={picked || undefined}>
    <span class="branch-line-head"><LaneName mark={markOf(lane)} name={name} strong /><LaneStatus t={t} item={i} /></span>
    <span class="caption muted">{facts.map((fact, index) => <span key={index}>{index > 0 ? " / " : ""}{fact}</span>)}</span>
    <Check checked={picked} onChange={onPick}>{t("branches.compare")}</Check>
  </LaneTinted>;
}

function RewindFactsView({ t, language, facts, lane, ordinal, at }: { t: Translate; language: string; facts: RewindFacts; lane: string; ordinal: number | undefined; at: NodeExcerpt | undefined }) {
  const property = (id: string, label: string, name: string): PropertyRowSpec => ({ family: "property", id, label, value: { kind: "scope", name } });
  const countRow = (id: string, label: string, pattern: string, facts: Extract<PropertyRowSpec["value"], {kind: "count-phrase"}>["facts"]): PropertyRowSpec => ({ family: "property", id, label, value: { kind: "count-phrase", pattern, facts } });
  const rows = [
    ...(facts.removedNodes !== undefined ? [countRow("leaves", t("branches.leaves"), t("branches.leavesValue", { lane }), { nodes: countFact(facts.removedNodes), turns: countFact(facts.removedTurns ?? 0) })] : []),
    ...(ordinal !== undefined ? [property("ends", t("branches.endsAt"), `#${ordinal + 1}${graphExcerpt(at) ? ` “${graphExcerpt(at)}”` : ""}`)] : []),
    property("kept", t("branches.keptAs"), t("branches.keptAsValue")),
    countRow("shells", t("branches.notUndoneKey"), t("branches.notUndoneValue"), { n: countFact(facts.shells.count) }),
    countRow("other", t("branches.alsoKey"), t("branches.alsoValue"), { children: countFact(facts.children.count), replies: countFact(facts.pendingReplies.count), attachments: countFact(facts.attachmentsRemoved) }),
  ];
  return <>
    <Section t={t} language={language} subject="rewind-facts" spec={{ title: t("branches.rewindConfirm", { lane }), state: "ready", rows }} />
    {facts.shells.items.length > 0 && <ul>{facts.shells.items.map((command, index) => <li key={index}><code>{command}</code></li>)}</ul>}
    {facts.shells.truncated || facts.children.truncated || facts.pendingReplies.truncated ? <p class="muted caption">{t("branches.truncated")}</p> : null}
    {facts.intoSummary ? <p class="muted caption">{t("branches.intoSummary")}</p> : null}
    <Notice tone="wait">{t("branches.notUndone")}</Notice>
  </>;
}

/** The selected message's actions, open under its row: New branch from here, then Rewind with its preview first. */
function PointActions({ model, target, lane, ordinal, at }: { model: AppModel; target: BranchTarget; lane: string; ordinal: number | undefined; at: NodeExcerpt | undefined }) {
  const t = model.t.value;
  const b = model.branches;
  const prompt = b.requestDraft("fork", target);
  const rewindPrompt = b.requestDraft("rewind", target);
  const rewind = b.rewind.value;
  const fork = b.fork.value;
  const error = b.actionError.value;
  const gate = useActionControl(model);
  const previewShown = rewind.kind === "ready" || rewind.kind === "rewinding" || rewind.kind === "failed";
  if (previewShown) {
    return <>
      <h3>{t("branches.rewindAsk", { lane, n: ordinal !== undefined ? ordinal + 1 : "?" })}</h3>
      <RewindFactsView t={t} language={model.lang.value} facts={rewind.facts} lane={lane} ordinal={ordinal} at={at} />
      {rewind.kind === "failed" ? <Notice tone="bad">{refusalWords(t, "thread.rewind", rewind.error)}</Notice> : null}
      {rewindPrompt && <Field label={t("branches.forkRequest")} value={rewindPrompt} onInput={e => b.setRequestDraft("rewind", target, e.currentTarget.value)} />}
      <div class="branch-buttons">
        <Button variant="primary" {...gate(rewind.kind === "rewinding" ? running(t("activity.actionPending")) : undefined)} onClick={() => void b.confirmRewind()}>{t("branches.rewindConfirm", { lane })}</Button>
        <Button variant="ghost" state={rewind.kind === "rewinding" ? running(t("activity.actionPending")) : undefined} onClick={() => b.clearActions()}>{t("branches.cancel")}</Button>
      </div>
    </>;
  }
  return <>
    <Field label={t("branches.forkRequest")} value={prompt} onInput={(e) => b.setRequestDraft("fork", target, e.currentTarget.value)} />
    <div class="branch-buttons">
      <Button variant="primary" {...gate(fork.kind === "forking" ? running(t("activity.actionPending")) : undefined)} onClick={() => void b.forkAt(target)}><Icon role="branch.mark" size="small" /><span data-icon-label="">{t("branches.forkHere")}</span></Button>
      <Button variant="ghost" {...gate(rewind.kind === "previewing" ? running(t("common.loadingRows")) : undefined)} onClick={() => void b.previewRewind(target)}>{t("branches.rewindHere", { lane })}</Button>
    </div>
    <p class="caption muted">{t("branches.forkNote", { n: ordinal !== undefined ? ordinal + 1 : "?", lane })}</p>
    {fork.kind === "failed" ? <Notice tone="bad">{refusalWords(t, "thread.fork", fork.error)}</Notice> : null}
    {fork.kind === "done" ? <Notice actions={<a class="nav-link" href={conversation(fork.threadId)}>{t("branches.openConversation")}</a>}>{t("branches.forkDone", { title: fork.title })}</Notice> : null}
    {rewind.kind === "refused" ? <Notice tone="bad">{refusalWords(t, "thread.rewind", rewind.error)}</Notice> : null}
    {rewind.kind === "done" ? <Notice actions={rewind.facts.branchThreadId ? <a class="nav-link" href={conversation(rewind.facts.branchThreadId)}>{t("branches.openRemoved")}</a> : undefined}>{t("branches.rewoundLane", { lane, nodes: rewind.facts.removedNodes ?? 0 })}</Notice> : null}
    {error ? <Notice tone="bad">{refusalWords(t, error.operation, error.error)}</Notice> : null}
  </>;
}

/** Rows of one compared side after the split, skipping the anchor and the one-row overlap of later pages. */
function afterSplit(pages: readonly (readonly HistoryItem[])[]): HistoryItem[] {
  return pages.flatMap((page) => page.slice(1));
}

function CompareSideView({ model, t, language, side, lane, name, now, gate, onMore }: { model: AppModel; t: Translate; language: string; side: CompareSide; lane: Lane | undefined; name: string; now: AppModel["coarseNow"] | undefined; gate: (run: ControlState | undefined) => Control; onMore: () => void }) {
  const mark = lane ? markOf(lane) : { column: 0, tone: 0 };
  const { pages, revision, context } = side;
  const { rows, plan } = useMemo(() => {
    const rows = afterSplit(pages);
    if (revision === undefined || !pages.length) return { rows };
    const scope = JSON.stringify(["compare", context.owner.endpoint, context.threadId]);
    const projection = projectHistoryWindowItems({ keyScope: [scope], revision, nodes: rows }).projection;
    return { rows, plan: createConversationDisplayPlan({ rows, scope, generation: 0, revision, coverage: "complete",
      capability: undefined, firstOrdinal: rows[0]?.selection?.ordinal, projection, canonicalProjection: projection,
      userDecision: { cohortVersion: [], localRegion: { cohort: [], localRows: [], retire: [], tailRows: [] } } }) };
  }, [pages, revision, context]);
  const count = side.total !== undefined && side.ordinal !== undefined ? side.total - side.ordinal - 1 : undefined;
  const age = useClockText(count === undefined ? undefined : now, clock => formatAge(side.item.tipAt, clock), [side.item.tipAt]);
  const first = side.busy && side.pages.length === 0;
  return <LaneTinted as="article" mark={mark} class="branch-side">
    <header class="branch-side-head"><LaneName mark={mark} name={name} strong /><LaneStatus t={t} item={side.item} /></header>
    {count !== undefined ? <p class="caption muted"><CountPhrase locale={language} pattern={t("convo.total")} facts={{ n: countFact(count) }} />{age && <span> / {t("branches.lastAt", { age })}</span>}</p> : null}
    {first ? <LoadingRows label={t("common.loading")} rows={2} /> : null}
    {side.error ? <Notice tone="wait">{t("branches.compareError")}</Notice> : null}
    {plan ? plan.sequence.length ? <SavedConversationItems model={model} nodes={rows} displayPlan={plan} />
      : side.next === undefined ? <EmptyState role="empty.conversation" title={t("branches.noOwn")} /> : null : null}
    {side.next !== undefined && side.pages.length < 4 ? <Button variant="list-action" {...gate(side.busy ? running(t("common.loading")) : undefined)} onClick={onMore}>{t("branches.compareMore")}</Button> : null}
    <a class="nav-link branch-open" href={conversation(side.item.threadId)}><span data-icon-label="">{t("branches.openConversation")}</span><Icon role="app.open" size="small" /></a>
  </LaneTinted>;
}

/** Last shown pages per side, held while a refresh of the same pair reads again, so nothing blanks out. */
type Held = Map<string, CompareSide>;

function Compare({ model, family, graph, name, held, visible }: { model: AppModel; family: BranchFamily; graph: LaneGraph; name: (i: BranchItem) => string; held: Held; visible: boolean }) {
  const t = model.t.value;
  const c = model.branchCompare;
  const s = c.state.value;
  const now = visible ? model.coarseNow : undefined;
  const gate = useActionControl(model);
  if (s.selected.length !== 2) return <p class="muted">{t("branches.pickTwo")}</p>;
  if (!model.branches.windows.value) return <p class="muted">{t("branches.compareNeedsReads")}</p>;
  const pair = s.selected.map((id) => family.items.find((i) => i.threadId === id));
  if (s.unavailable || (pair[0] && pair[1] && !anchorCandidate(pair[0], pair[1], family))) return <Notice tone="wait">{t("branches.cantCompare")}</Notice>;
  const sides = s.selected.map((id) => {
    const live = s.sides.find((x) => x.item.threadId === id);
    const kept = held.get(`${s.selected.join("|")}|${id}`);
    // Keep what was shown while the same side is read again; the first read shows its loading rows.
    if (live && (live.pages.length || live.error || !kept)) return live;
    return kept;
  });
  const first = sides[0];
  const anchor = first?.pages.flat().find((item) => item.node_id === first.anchor);
  const split = first?.ordinal;
  return <>
    {split !== undefined ? <p class="branch-shared"><Icon role="branch.mark" size="small" /><span>{graphExcerpt(anchor) ? t("branches.shared", { n: split + 1, text: (graphExcerpt(anchor) ?? "").replace(/[.。]+$/u, "") }) : t("branches.sharedNoText", { n: split + 1 })}</span></p> : null}
    <div class="branch-sides">{sides.map((side, index) => side ? <CompareSideView model={model} language={model.lang.value} key={side.item.threadId} t={t} side={side} lane={graph.byId.get(side.item.threadId)} name={name(side.item)} now={now} gate={gate} onMore={() => void c.more(index)} /> : null)}</div>
  </>;
}

export function Branches({ model }: { model: AppModel }) {
  const t = model.t.value;
  const b = model.branches;
  const c = model.branchCompare;
  const reader = b.lanes;
  const state = b.state.value;
  const family = b.graphFamily.value;
  const threadId = model.selectedId.value;
  const openFailed = b.openFailed.value;
  const compare = c.state.value;
  const graphCurrent = b.graphCurrent.value;
  const target = b.actionTarget.value;
  const rewind = b.rewind.value;
  const linesPane = useClockPane();
  const comparePane = useClockPane();
  const now = linesPane.visible ? model.coarseNow : undefined;
  // The shown cut's own fact, so rows keep their look while Core is away (Studio issue 651).
  const supported = b.windows.value;
  const gate = useActionControl(model);
  const [phoneView, setPhoneView] = useState<"family" | "compare">("family");
  const scroller = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const visible = useRef(new Set<string>());
  const held = useRef<Held>(new Map());
  const picked = useRef<string | undefined>(undefined);

  const graph = b.graph.value;
  // The family's own read names its Threads; a row another screen holds has the newer title (Studio issue 612).
  const shown = useThreadRows(model.data, [...new Set([...(family?.items ?? []), ...(graph?.lanes ?? []).map(lane => lane.item)]
    .map(item => item.threadId).concat(threadId ?? []))], false);
  const name = (i: BranchItem) => displayThreadTitle(t, shown.get(i.threadId)?.summary) ?? i.title ?? branchTitle(i);

  const needOf = (row: LaneRow): LaneNeed | undefined => {
    const lane = graph?.byId.get(row.lane);
    if (!lane || row.kind === "run") return undefined;
    if (row.nodeId) return { kind: "node", threadId: row.lane, nodeId: row.nodeId };
    return row.kind === "start" ? headNeed(lane) : undefined;
  };
  // Rows on screen ask for their text; a re-read asks again only for what is missing (want is idempotent).
  useEffect(() => {
    if (!graph) return;
    for (const row of graph.rows) if (visible.current.has(row.key)) { const need = needOf(row); if (need) b.want(need); }
  });
  const onVisible = (key: string, on: boolean) => {
    if (on) visible.current.add(key); else visible.current.delete(key);
    const row = graph?.rows.find((r) => r.key === key);
    const need = row && needOf(row);
    if (need) on ? b.want(need) : b.release(need);
  };

  // Default comparison: this Thread and the first line it can be compared with, once per Thread opened.
  useEffect(() => {
    if (!family || !graph || picked.current === family.threadId || compare.selected.length) return;
    const current = family.items.find((i) => i.threadId === family.threadId) ?? graph.lanes[0]?.item;
    const other = current && graph.lanes.map((l) => l.item).find((i) => i !== current && anchorCandidate(current, i, family));
    if (!current || !other) return;
    picked.current = family.threadId;
    c.choose(current.threadId);
    c.choose(other.threadId);
  }, [family, graph, compare.selected.length]);

  // Read the comparison when the pair changes, or when either side's tip or size changes in a re-read.
  useEffect(() => {
    // A side the lost connection left unfinished is busy and stale: read it again (Studio issue 651).
    if (!family || compare.selected.length !== 2 || (compare.sides.some((x) => x.busy) && !compare.stale)) return;
    const fresh = compare.selected.every((id) => {
      const side = compare.sides.find((x) => x.item.threadId === id);
      const item = family.items.find((i) => i.threadId === id);
      return side && item && side.item.tipNodeId === item.tipNodeId && side.item.pathNodes === item.pathNodes;
    });
    if ((!fresh || compare.stale) && !compare.unavailable && family.threadId) void c.refresh(family.context, family);
  }, [family, compare, supported]);
  const pairKey = compare.selected.join("|");
  for (const side of compare.sides) if (side.pages.length && !side.busy && !side.error) held.current.set(`${pairKey}|${side.item.threadId}`, side);
  for (const key of [...held.current.keys()]) if (!key.startsWith(`${pairKey}|`) || compare.selected.length !== 2) held.current.delete(key);

  // The selected message: a row on the graph, or (from a Conversation link) a node shown above the graph.
  const targetRow = target ? graph?.rows.find((r) => r.lane === target.threadId && r.nodeId === target.nodeId) : undefined;
  const targetExcerpt = reader.node(target?.nodeId);
  const targetOrdinal = targetRow?.ordinal ?? targetExcerpt?.ordinal;
  useEffect(() => {
    if (target && !targetRow) b.want({ kind: "node", threadId: target.threadId, nodeId: target.nodeId });
  });

  // Phone: the comparison is its own view; coming back restores where the lane list was.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && phoneView === "family") ownedScrollport('branches', box)?.setTop(savedScroll.current);
  }, [phoneView]);

  const heldActions = b.heldActions().map(action => {
    if (action.type === "result") {
      const { result } = action;
      const fork = "threadId" in result;
      const child = fork ? result.threadId : result.facts.branchThreadId;
      const message = fork ? t("branches.forkDone", { title: result.title })
        : t("branches.rewoundLane", { lane: result.facts.title ?? action.target.threadId, nodes: result.facts.removedNodes ?? 0 });
      const dismiss = () => b.dismissResult(action.id);
      return <Notice key={action.id} actions={action.running ? undefined : <>
        {child && <a class="nav-link" href={conversation(child)} onClick={dismiss}>{t(fork ? "branches.openConversation" : "branches.openRemoved")}</a>}
        <Button variant="ghost" onClick={dismiss}>{t("composer.discard")}</Button>
      </>}>{message}</Notice>;
    }
    const destination = action.destination ?? action.target.threadId;
    const address = action.destinationTitle ? `${action.destinationTitle} (${destination})` : destination;
    const context = action.kind === "fork" && !action.destination
      ? t("branches.pendingDestination", { thread: address, node: action.target.nodeId }) : t("branches.destination", { thread: address });
    const retry = action.choice === "restart";
    const label = retry ? t("action.retry") : action.choice === "check" ? t("composer.checkReceipt") : t("composer.send");
    return <Notice key={action.id} tone="wait" actions={<>
      {action.choice && !action.running ? retry
        ? <Button variant="retry" aria-label={`${label}: ${context}`} onClick={() => void b.recover(action.id)}>{t("action.retry")}</Button>
        : <Button variant="warn" aria-label={`${label}: ${context}`} onClick={() => void b.recover(action.id)}>{label}</Button> : null}
      {!action.running && <Button variant="ghost" aria-label={`${t("composer.discard")}: ${context}`} onClick={() => b.recover(action.id, true)}>{t("composer.discard")}</Button>}
    </>}>
      {action.notSent ? <div>{t("branches.notSent")}</div> : null}
      <div>{context}</div>
      {action.text ? <div>{action.text}</div> : null}
    </Notice>;
  });
  if (threadId === undefined)
    return <div class="branches"><div class="branches-main">{heldActions}<EmptyState role="empty.branches" title={t("branches.noThread")} body={t("branches.noThreadBody")} /></div></div>;

  const current = family?.items.find((i) => i.threadId === family.threadId);
  const title = current ? name(current) : (displayThreadTitle(t, shown.get(threadId)?.summary) ?? threadId.slice(0, 8));
  const lanes = graph?.lanes ?? [];
  const nameOf = (id: string) => { const i = graph?.byId.get(id)?.item; return i ? name(i) : id.slice(0, 8); };

  const previewing = (rewind.kind === "ready" || rewind.kind === "rewinding" || rewind.kind === "failed") && target && rewind.target.threadId === target.threadId && rewind.target.nodeId === target.nodeId;
  const leaving = graph && previewing && targetOrdinal !== undefined ? leavingRows(graph, target!.threadId, targetOrdinal) : new Set<string>();
  const targetLane = target ? nameOf(target.threadId) : "";
  const actions = target ? <PointActions key={JSON.stringify([target.threadId, target.nodeId, b.targetRevision.value])} model={model} target={target} lane={targetLane} ordinal={targetOrdinal} at={targetExcerpt} /> : null;

  const firstRows = new Set<string>();
  const seenLanes = new Set<string>();
  for (const row of graph?.rows ?? []) if (!seenLanes.has(row.lane)) { seenLanes.add(row.lane); firstRows.add(row.key); }
  const views: LaneRowView[] = graph ? graph.rows.map((row) => {
    const lane = graph.byId.get(row.lane)!;
    const item = lane.item;
    const laneName = name(item);
    const base = { key: row.key, kind: row.kind, lane: markOf(lane), pass: row.pass.map((id) => markOf(graph.byId.get(id)!)), branchTo: row.branchTo.map((id) => markOf(graph.byId.get(id)!)), leaving: leaving.has(row.key) };
    if (row.kind === "run") {
      const from = row.from!, to = row.to!;
      const admission = b.expansion(row.key).kind;
      const busy = admission === "opening";
      const button = admission === "ready" || admission === "blocked" || admission === "reading" || admission === "lost" || busy;
      return { ...base, run: {
        text: from === to ? t("branches.runOne", { n: from + 1 }) : <CountPhrase locale={model.lang.value} pattern={t("branches.run", { from: from + 1, to: to + 1 })} facts={{ n: countFact(to - from + 1) }} />,
        action: admission === "unavailable" ? undefined : admission === "limit" ? t("branches.openedMax") : openFailed.has(row.key) ? t("branches.showFailed") : t("branches.showMore"),
        control: busy ? { state: running(t("common.loadingRows")) } : admission === "lost" ? gate(undefined) : admission === "reading" ? { state: HELD } : admission === "blocked" ? { state: READY, reason: t("branches.expansionBlocked") } : { state: READY },
        label: t("branches.showMoreAria", { from: from + 1, to: to + 1 }),
        ...(button ? { onOpen: () => void b.open(row.key) } : {}),
      }, leavingNote: targetOrdinal !== undefined ? t("branches.leavingNote", { lane: laneName, n: targetOrdinal + 1 }) : undefined };
    }
    const excerpt = reader.node(row.nodeId);
    const need = needOf(row);
    const failed = need ? b.failedFor(need) : false;
    const fallback = row.kind === "split" ? family!.items.find((i) => i.parentId === row.lane && i.divergence?.nodeId === row.nodeId)?.divergence?.request : row.kind === "tip" ? item.tipRequest : undefined;
    const pending = !excerpt && supported && !failed;
    const kindOnly = excerpt && !isGraphMessage(excerpt.kind);
    const whoText = excerpt ? kindOnly ? undefined : who(t, excerpt.kind) : fallback ? (row.kind === "tip" ? t("branches.lastRequest") : t("branches.request")) : undefined;
    const text: ComponentChildren = excerpt ? kindOnly ? <span class="muted">{who(t, excerpt.kind)}</span> : graphExcerpt(excerpt) ?? ""
      : fallback ? fallback
      : row.kind === "start" ? (lane.start > 0 ? t("branches.firstAfter") : t("branches.startText"))
      : t("branches.unread");
    const shared = row.kind === "tip" && lane.end !== undefined && lane.end < lane.start;
    const meta = shared ? t("branches.noOwn") : row.ordinal !== undefined ? t("branches.at", { n: row.ordinal + 1, lane: laneName }) : laneName;
    const head = row.kind === "tip" ? <><LaneName mark={markOf(lane)} name={laneName} strong /><LaneStatus t={t} item={item} />{item.threadId === family?.threadId ? <span class="caption muted">{t("branches.thisThread")}</span> : null}<span class="caption muted">{t("branches.latest")}</span></> : undefined;
    const note = row.branchTo.length ? <>{row.branchTo.map((id) => <span key={id} class="branch-split-name"><Icon role="branch.mark" size="small" /><LaneName mark={markOf(graph.byId.get(id)!)} name={nameOf(id)} strong /></span>)}<span class="muted">{t("branches.splitsHere")}</span></> : undefined;
    return { ...base, first: firstRows.has(row.key) && (lane.start === 0 || lane.detached), head, who: pending ? undefined : whoText, text, pending, meta, note };
  }) : [];
  const selectedKey = targetRow?.key;
  const pickedLanes = compare.selected.map((id) => graph?.byId.get(id)).filter((l): l is Lane => !!l);
  const canCompare = pickedLanes.length === 2;
  const openCompare = () => {
    if (!canCompare) return;
    savedScroll.current = scroller.current?.scrollTop ?? 0;
    setPhoneView("compare");
    ownedScrollport('branches', scroller.current)?.setTop(0);
  };
  const pick = (id: string) => {
    const chosen = compare.selected;
    if (!chosen.includes(id) && chosen.length >= 2) c.choose(chosen[0]!);
    c.choose(id);
  };
  const choose = (key: string) => {
    if (!graphCurrent || b.graphFamily.peek() !== family) return;
    const row = graph?.rows.find((r) => r.key === key);
    if (!row?.nodeId) return;
    b.choose(key === selectedKey ? undefined : { threadId: row.lane, nodeId: row.nodeId });
  };

  const compareInstruction = useId();
  return <div class="branches" data-phone-view={phoneView}>
    <div class="branches-main" ref={scroller}>
      {heldActions}
      <div class="branches-family">
        <PageHeader title={t("view.branches")} description={lanes.length > 1 ? t("branches.intro", { title, n: lanes.length }) : lanes.length === 1 ? t("branches.introOne", { title }) : undefined} />
        {readFailed(state.error) ? <Notice tone="bad" actions={<Button variant="retry" state={model.connection.value !== "connected" ? { kind: "unavailable", by: CONNECTION_STATUS_ID } : state.loading ? running(t("common.loading")) : undefined} onClick={() => void b.read(threadId)}>{t("action.retry")}</Button>}>{t(family ? "section.namedStale" : "section.namedFailure", { subject: t("branches.readHistory") })}</Notice> : null}
        {!family && state.loading && !readFailed(state.error) ? <LoadingRows label={t("common.loading")} rows={3} /> : null}
        {family?.familyTruncated ? <Notice tone="wait">{t("branches.familyTruncated", { n: family.familyThreads ?? 256 })}</Notice> : null}
        {family?.ancestorsTruncated ? <Notice tone="wait">{t("branches.ancestorsTruncated")}</Notice> : null}
        {family?.rootParentUnavailable ? <p class="muted caption">{t("branches.rootParent")}</p> : null}
      </div>
      {graph ? <section ref={linesPane.ref} class="branches-lines" aria-label={t("branches.linesAria")}>
        <h2 class="branches-h branches-phone-only">{t("branches.compareTwo")}</h2>
        <ul class="branch-lines">{lanes.map((l) => <LineCard language={model.lang.value} key={l.item.threadId} t={t} lane={l} name={name(l.item)} parentName={l.parent ? name(l.parent) : undefined} now={now} picked={compare.selected.includes(l.item.threadId)} onPick={() => pick(l.item.threadId)} />)}</ul>
      </section> : null}
      {graph ? <div class="branches-columns">
        <section class="branches-where" aria-label={t("branches.where")}>
          <h2 class="branches-h">{t("branches.where")}</h2>
          <p class="caption muted branches-key">{t("branches.keyBefore")} <span class="branches-key-split" aria-hidden="true" /> {t("branches.keyAfter")}</p>
          {target && !targetRow ? <div class="branch-pinned">
            <p class="branch-pinned-head"><b>{t("branches.selected")}</b> <span class="caption muted">{targetOrdinal !== undefined ? t("branches.at", { n: targetOrdinal + 1, lane: targetLane }) : targetLane}</span></p>
            {targetExcerpt ? <p class="branch-pinned-text"><Said t={t} excerpt={targetExcerpt} /></p> : null}
            <div class="branch-pinned-actions" role="group" aria-label={t("branches.actionsAria", { n: targetOrdinal !== undefined ? targetOrdinal + 1 : "?" })}>{actions}</div>
          </div> : null}
          <BranchLanes label={t("branches.graphAria", { title })} columns={graph.columns} rows={views} selected={selectedKey} onSelect={choose} actions={targetRow ? actions : undefined} selectedLabel={t("branches.actionsAria", { n: targetOrdinal !== undefined ? targetOrdinal + 1 : "?" })} onVisible={onVisible} />
        </section>
        <section ref={comparePane.ref} class="branches-compare" aria-label={t("branches.differ")}>
          <div class="branches-phone-only branches-back"><Button variant="ghost" onClick={() => setPhoneView("family")}><Icon role="panel.back" size="small" /><span data-icon-label="">{t("view.branches")}</span></Button></div>
          <h2 class="branches-h">{t("branches.differ")}</h2>
          {family ? <Compare visible={comparePane.visible} model={model} family={family} graph={graph} name={name} held={held.current} /> : null}
        </section>
      </div> : null}
    </div>
    {graph && lanes.length > 1 ? <div class="branches-bar branches-phone-only">
      <span class="caption branches-bar-text" id={compareInstruction}>{canCompare ? <><LaneName mark={markOf(pickedLanes[0]!)} name={name(pickedLanes[0]!.item)} /> {t("branches.and")} <LaneName mark={markOf(pickedLanes[1]!)} name={name(pickedLanes[1]!.item)} /></> : t("branches.compareCount")}</span>
      <Button variant="ghost" state={canCompare ? undefined : { kind: "unavailable", by: compareInstruction }} onClick={openCompare}>{t("branches.compare")}</Button>
    </div> : null}
  </div>;
}
