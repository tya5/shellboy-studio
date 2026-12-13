import type { ComponentChildren, ComponentProps } from "preact";
import type { PendingReply } from "../../../data/src/protocol";
import { speakerDisplay, type Speaker } from "../../../ui-core/src/conversation";
import { formatRoute } from "../../../ui-core/src";
import type { Translate } from "../../../ui-core/src/i18n";
import { toolLabel, type WorkRow } from "../../../ui-core/src/work";
import { ListRow, rowButton } from "../system/components/ListRow";
import { StatusMark } from "../system/components/StatusMark";
import { Section } from "../system/components/Section";
import { panelStatus } from "./panel-read";

export const workListSections = [
  { key: "running", label: "work.running", kind: "step", icon: "work.command" },
  { key: "pending", label: "panel.pending", kind: "message", icon: "panel.awaiting_reply" },
] as const;

type WorkSection = typeof workListSections[number];
type Resource = Parameters<typeof panelStatus>[0];
export function SidePanelWorkSection({ section, rows, resource, partial, disconnected, action, t, children }: {
  section: WorkSection; rows: readonly WorkRow[]; resource: (Omit<NonNullable<Resource>, "error"> & { error?: { message: string } }) | undefined; partial: boolean; disconnected: boolean;
  action?: ComponentChildren; t: Translate; children?: ComponentChildren;
}) {
  return <Section inspectorHeading title={t(section.label)} count={partial ? `${rows.length}+` : rows.length} actions={action}
    status={panelStatus(resource, disconnected, partial, t("common.loading"), resource?.error ? t("common.readError", { message: resource.error.message }) : t("activity.listReadFailed"), t("activity.refreshFailed"))}
    empty={!disconnected && !rows.length && !partial && resource?.value !== undefined ? t("schedule.none") : undefined}>{children}</Section>;
}

type ActionSlots = Pick<Extract<ComponentProps<typeof ListRow>, { navigation?: false }>, "actions" | "error" | "selected" | "subtitle"> & { onSelect(opener: HTMLButtonElement): void };
export function SidePanelWorkRow({ row, section, foreground, t, onSelect, ...slots }: ActionSlots & {
  row: WorkRow; section: WorkSection; foreground?: boolean | null; t: Translate;
}) {
  const command = section.kind === "step" ? row.command : undefined;
  const label = toolLabel(row.label, command, t("work.textUnavailable"));
  const running = section.kind === "step" && row.state === "running";
  const placement = running && typeof foreground === "boolean" ? foreground ? "foreground" : "background" : undefined;
  return <ListRow {...slots} target={rowButton(onSelect)} card id={row.id} title={label} stacked={running} command={command?.trim() !== label ? command : undefined}
    icon={section.icon} menuLabel={t("panel.rowActions")}>
    {placement ? <StatusMark shell status="running" label={t(`work.${placement}`)} /> : null}
  </ListRow>;
}

export function renderSpeakerFacts(speaker: Speaker, title: Parameters<typeof speakerDisplay>[1], t: Translate) {
  return speakerDisplay(speaker, title, {
    you: t("convo.you"), shellboy: t("convo.shellboy"), cli: t("convo.cli"), model: t("convo.modelSender"),
    unknownModel: t("convo.unknownModelSender"), unknown: t("convo.unknownSender"),
    claimed: label => t("convo.senderClaimedLabel", { label }),
  });
}

type ReplySide = "owed_by" | "asked_by";
export function SidePanelReplySection({ side, count, resource, disconnected, readError, emptyAllowed, t, children }: {
  side: ReplySide; count?: { count: number; exact: boolean }; resource: Resource; disconnected: boolean;
  readError?: string; emptyAllowed: boolean; t: Translate; children: ComponentChildren;
}) {
  const owed = side === "owed_by";
  return <Section inspectorHeading title={t(owed ? "panel.heading.reply_needed" : "panel.heading.awaiting_reply")}
    count={count?.exact === false ? `${count.count}+` : count?.count}
    status={panelStatus(resource, disconnected, count?.exact === false, t("common.loading"), readError ?? t("activity.listReadFailed"), t("activity.refreshFailed"))}
    empty={emptyAllowed && !disconnected ? t(owed ? "panel.empty.owed" : "panel.empty.asked") : undefined}>{children}</Section>;
}

export function SidePanelReplyRow(props: Parameters<typeof replyRowProps>[0]) {
  return <ListRow {...replyRowProps(props)} />;
}

export function replyRowProps({ reply, side, peerTitle, speaker, senderTitle, selectedThread, t, actions, onSelect, ...slots }: ActionSlots & {
  reply: PendingReply; side: ReplySide; peerTitle?: string; speaker: Speaker; senderTitle?: Parameters<typeof speakerDisplay>[1]; selectedThread?: string; t: Translate;
}) {
  const human = reply.recipient.kind === "name" && reply.recipient.name === "human";
  const peer = side === "owed_by" ? reply.sender.thread_id : reply.recipient.kind === "thread" ? reply.recipient.thread_id : undefined;
  const display = renderSpeakerFacts(speaker, senderTitle, t);
  const senderLabel = display.header
    ? `${display.header.label}${display.header.fallbackId ? ` ${display.header.fallbackId}` : ""}${display.claim ? ` · ${display.claim}` : ""}`
    : [display.label, display.claim].filter(Boolean).join(" · ");
  const party = side === "owed_by" ? senderLabel
    : human ? t("convo.you") : (peerTitle || peer) ?? (reply.recipient.kind === "name" ? reply.recipient.name : undefined);
  const target = peer && peer !== selectedThread ? formatRoute({ view: "conversation", threadId: peer }) : undefined;
  return { ...slots, target: rowButton(onSelect), card: true, id: reply.message_id, title: reply.excerpt || t("work.textUnavailable"), stacked: { label: party },
    waiting: side === "asked_by" && human, menuLabel: t("panel.rowActions"),
    actions: [...(target ? [{ key: "open", icon: "nav.conversation" as const, label: t("panel.openThread"), href: target }] : []), ...(actions ?? [])] } satisfies ComponentProps<typeof ListRow>;
}
