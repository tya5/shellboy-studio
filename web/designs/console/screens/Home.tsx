import type { ComponentChildren } from "preact";
import type { Lang, Translate } from "../../../ui-core/src/i18n";
import type { CountEvidence } from "../../../ui-core/src/accepted-page";
import type { Block } from "../system/connection-status";
import { PageHeader } from "../system/components/PageHeader";
import { countFact } from "../system/components/StableValue";
import { Section } from "../system/section/Section";
import type { ListRowSpec, MetricRowSpec, SectionSpec } from "../system/section/spec";

type SourcePresentation = Pick<SectionSpec, "state" | "title" | "failureSubject" | "failureEvidence" | "retry">;
type DatedRow = { id: string; title: string; at: string };
type TokenFact = Omit<Extract<MetricRowSpec["value"], { kind: "tokens" }>, "kind">;

export type HomeSource = SourcePresentation & (
  | { kind: "questions"; count?: CountEvidence; more?: Pick<NonNullable<SectionSpec["more"]>, "hidden" | "open">;
      rows: readonly (DatedRow & { thread: string; href?: string })[] }
  | { kind: "schedule"; count?: CountEvidence;
      rows: readonly (DatedRow & { command: string; open?: () => void })[] }
  | { kind: "usage";
      refresh?: { label: string; run: () => void; block?: Block };
      totals?: { asOf: { label: string; iso: string }; input: TokenFact & { label: string }; output: TokenFact & { label: string } } }
);

function sectionSpec(source: HomeSource): SectionSpec {
  const { state, title, failureSubject, failureEvidence, retry } = source;
  const section = { state, title, failureSubject, failureEvidence, retry };
  if (source.kind === "usage") {
    const rows: MetricRowSpec[] = [];
    if (source.totals) {
      const { asOf, input, output } = source.totals;
      for (const [id, { label, ...fact }] of [["input", input], ["output", output]] as const) {
        rows.push({ family: "metric", id, label, value: { kind: "tokens", ...fact } });
      }
      rows.push({ family: "metric", id: "as-of", label: asOf.label, value: { kind: "clock-time", iso: asOf.iso } });
    }
    return { ...section, rows,
      headingAction: (state === "ready" || state === "empty") && source.refresh
        ? { kind: "icon", icon: "action.refresh", compact: true, ...source.refresh } : undefined };
  }
  const rows: ListRowSpec[] = source.kind === "questions"
    ? source.rows.map(row => ({
      family: "list", id: row.id, title: row.title, target: state === "retained-unavailable" || !row.href ? { kind: "none" } : { kind: "link", href: row.href },
      mark: { kind: "thread-status", state: "awaiting" },
      line2: { left: { kind: "scope", name: row.thread }, right: { kind: "clock-time", iso: row.at } },
    }))
    : source.rows.map(row => ({
      family: "list", id: row.id, title: row.title, target: state !== "retained-unavailable" && row.open ? { kind: "open", open: row.open } : { kind: "none" },
      mark: { kind: "icon", icon: "work.command" },
      line2: { left: { kind: "command", command: row.command }, right: { kind: "clock-time", iso: row.at } },
    }));
  const more = source.kind === "questions" && (state === "ready" || state === "stale") ? source.more : undefined;
  const count = source.count;
  return { ...section, rows, more,
    count: count && !count.exact && (more || count.count > rows.length) ? countFact(count) : undefined };
}

export function Home({ title, sources, actions, t, language }: {
  title: string;
  sources: readonly [HomeSource] | readonly [HomeSource, HomeSource] | readonly [HomeSource, HomeSource, HomeSource];
  actions?: ComponentChildren;
  t: Translate;
  language: Lang;
}) {
  const renderSource = (source: HomeSource) => <Section key={source.kind} subject={`home-${source.kind}`} t={t} language={language} spec={sectionSpec(source)} />;
  return <div class="home-page">
    <PageHeader title={title} actions={actions} alignTitle="center" />
    <div class="home-sections" data-home-split={sources.length === 3 || undefined}>
      {renderSource(sources[0])}
      {sources.length > 1 && <div class="home-sections">{sources.slice(1).map(renderSource)}</div>}
    </div>
  </div>;
}
