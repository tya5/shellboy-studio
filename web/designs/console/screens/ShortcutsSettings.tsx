import { useState } from "preact/hooks";
import { commands, isImeKeydown, type CommandId, type KeyFacts } from "../../../ui-core/src/commands";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import type { AppModel } from "../../../ui-core/src/model";
import { formatRoute } from "../../../ui-core/src/route";
import { ActionRow, Button } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { Icon, type IconRole } from "../system/components/Icon";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";
import { matchesShortcut, shortcutAvailable, shortcutCaption, shortcutRows } from "../../../ui-core/src/shortcut-map";
import { nextHumanQuestion } from "./inbox-state";
import "./shortcuts-settings.css";

const icons: Record<CommandId, IconRole> = {
  "view.conversation": "nav.conversation", "view.inbox": "nav.inbox", "view.analytics": "nav.analytics",
  "view.settings": "nav.settings", "view.branches": "nav.branches", "view.apps": "nav.apps",
  "view.home": "nav.home", "request.open-next": "request.direction", "thread.create": "thread.create", "threads.search": "thread.search",
  "composer.focus": "thread.rename", "conversation.newest": "conversation.newest", "panel.decisions": "nav.inbox",
  "panel.work": "panel.work", "panel.outputs": "panel.outputs", "panel.thread": "panel.information",
  "nav.toggle": "shell.leftPanel", "panel.toggle": "shell.rightPanel", "conversation.focus": "nav.conversation",
};


export function ShortcutsSettings({ model, sidebarAvailable }: { model: AppModel; sidebarAvailable: boolean }) {
  const t = model.t.value;
  const [pressed, setPressed] = useState<KeyFacts>();
  const caption = pressed ? shortcutCaption(pressed) : "";
  const selection = model.shortcuts, trial = selection?.trial.value, saved = selection?.saved.value;
  const current = trial ?? (!selection?.off.value && saved?.kind === "kept" ? saved : undefined);
  const name = current?.record.label ?? current?.record.slug, threadId = current?.record.thread_id;
  const feedback = selection?.feedback.value;
  const owner = feedback?.owner;
  const unread = selection && selection.active.value === undefined;
  const offline = model.connection.value !== "connected";
  return <div class="shortcuts-settings" tabIndex={-1}>
    <PageHeader title={t("set.section.shortcuts")} titleAction={name && (threadId
      ? <a class="nav-link shortcut-set-name" href={formatRoute({ view: "conversation", threadId })}>{name}</a>
      : <span class="shortcut-set-name">{name}</span>)} toolbar={<>
      <Field ariaLabel={t("shortcuts.capture")} placeholder={t("shortcuts.capture")} value={caption}
        leading={<Icon role="thread.search" size="small" />} readOnly inputMode="none" onKeyDown={event => {
          if (event.key === "Tab" || isImeKeydown(event) || event.getModifierState("AltGraph")) return;
          if (/^(Alt|AltGraph|Control|Meta|Shift|Dead|Process|Unidentified)$/.test(event.key)) return;
          event.preventDefault();
          const { key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
          setPressed({ key, code, ctrlKey, metaKey, altKey, shiftKey });
          if (event.key === "Escape") event.currentTarget.closest<HTMLElement>(".shortcuts-settings")?.focus();
        }} />
      <span class="shortcuts-announcement" role="status">{caption}</span>
    </>} actions={selection && <Button variant="ghost" onClick={() => void selection.reset()}>{t("home.reset")}</Button>} />
    {selection?.busy.value && <span role="status">{t("common.loading")}</span>}
    {selection && (owner === "read" || owner === "reset") && <ActionRow><span role="status">{t(feedback?.state === "stale" ? "shortcuts.stale" : owner === "reset" ? "home.resetRefused" : "shortcuts.readFailed")}</span>
      <Button variant="retry" onClick={() => void selection.read(owner)}>{t("action.retry")}</Button></ActionRow>}
    {saved?.kind === "broken" && <p role="status">{t("shortcuts.readFailed")} ({saved.reason ?? saved.validation?.reason})</p>}
    {unread && owner !== "read" && <ActionRow><span role="status">{t(offline ? "conn.disconnected" : "common.loading")}</span>
      {offline && <Button variant="retry" onClick={() => void selection.read()}>{t("action.retry")}</Button>}</ActionRow>}
    {!unread && <ShortcutRows model={model} sidebarAvailable={sidebarAvailable} pressed={pressed} />}
  </div>;
}

export function ShortcutRows({ model, sidebarAvailable, pressed, trial }: { model: AppModel; sidebarAvailable: boolean; pressed?: KeyFacts; trial?: boolean }) {
  const t = model.t.value;
  const available = (id: CommandId) => shortcutAvailable(id, { sidebar: sidebarAvailable,
    apps: !model.apps.list.value.unavailable, nextQuestion: !!nextHumanQuestion(model.pending.confirmed?.value, model.pending.items.value), home: model.homeSelection?.choice.value?.kind === "kept" });
  const rows = shortcutRows(model.shortcuts?.active.value ?? [], !!trial).filter(({ row, custom }) => !pressed || matchesShortcut(row, pressed, custom)).map(entry => {
    const { command, scope, keys } = entry.row;
    const all = entry.winners;
    const winners = all && entry.replaced && all.every(item => item.winner.command === all[0]?.winner.command) ? all.slice(0, 1) : all;
    return { scope, row: { family: "property", id: `${scope}:${command}:${entry.custom}`, label: t(commands[command].name), value: {
      kind: "shortcut", key: keys!.join(" "), custom: entry.custom, icon: icons[command], unavailable: !available(command), strike: entry.strike,
      winners: winners?.map(({ view, winner }) => ({ icon: icons[winner.command], unavailable: !available(winner.command),
        scope: entry.replaced && winners.length === 1 ? undefined : `view.${view}`, command: commands[winner.command].name })),
    } } satisfies PropertyRowSpec };
  });
  return <>
    {rows.length === 0 && <p role="status">{t("shortcuts.noMatch")}</p>}
    {[...new Set(["everywhere", "conversation", ...rows.map(item => item.scope)])].map(scope => {
      const group = rows.filter(item => item.scope === scope).map(item => item.row);
      return group.length > 0 && <Section key={scope} t={t} subject={`shortcuts-${scope}`} spec={{
        title: t(scope === "everywhere" ? "shortcuts.allScreens" : `view.${scope as Exclude<typeof model.route.value.view, "setup" | "enrolled">}`), state: SUBJECT_READY, rows: group,
      }} />;
    })}
  </>;
}
