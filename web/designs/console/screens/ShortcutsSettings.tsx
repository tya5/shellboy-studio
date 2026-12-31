import { useState } from "preact/hooks";
import { commandHint, commands, isImeKeydown, matchesCommandBinding, type CommandId } from "../../../ui-core/src/commands";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import type { AppModel } from "../../../ui-core/src/model";
import { Field } from "../system/components/Field";
import { Icon, type IconRole } from "../system/components/Icon";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";
import "./shortcuts-settings.css";

export type ShortcutAvailability = { apps: boolean; sidebar: boolean };
const icons: Partial<Record<CommandId, IconRole>> = {
  "view.conversation": "nav.conversation", "view.inbox": "nav.inbox", "view.analytics": "nav.analytics",
  "view.settings": "nav.settings", "view.branches": "nav.branches", "view.apps": "nav.apps",
  "nav.toggle": "settings.shortcuts", "panel.toggle": "settings.shortcuts", "conversation.focus": "nav.conversation",
};
const defaults = (Object.keys(commands) as CommandId[]).filter(id => commands[id].binding);

export function ShortcutsSettings({ model, availability }: { model: AppModel; availability?: ShortcutAvailability }) {
  const t = model.t.value;
  const [pressed, setPressed] = useState<{ key: string; matches: CommandId[] }>();
  const rows = (pressed?.matches ?? defaults).map(id => ({
    scope: commands[id].scope === "studio" ? "studio" : "conversation",
    row: {
      family: "property", id, label: t(commands[id].name), value: { kind: "shortcut", key: commandHint(id)!,
        icon: icons[id] ?? "settings.shortcuts", unavailable: id === "view.apps" ? availability?.apps === false
          : id === "nav.toggle" ? availability?.sidebar === false : commands[id].scope !== "studio" && !model.selectedId.value },
    } satisfies PropertyRowSpec,
  }));
  return <div class="shortcuts-settings" tabIndex={-1}>
    <PageHeader title={t("set.section.shortcuts")} toolbar={<>
      <Field ariaLabel={t("shortcuts.capture")} placeholder={t("shortcuts.capture")} value={pressed?.key ?? ""}
        leading={<Icon role="thread.search" size="small" />} readOnly inputMode="none" onKeyDown={event => {
          if (event.key === "Tab" || isImeKeydown(event) || event.getModifierState("AltGraph")) return;
          if (/^(Alt|AltGraph|Control|Meta|Shift|Dead|Process|Unidentified)$/.test(event.key)) return;
          event.preventDefault();
          const matches = defaults.filter(id => matchesCommandBinding(commands[id].binding!, event));
          const key = [event.ctrlKey && "Ctrl", event.metaKey && "Cmd", event.altKey && "Alt", event.shiftKey && "Shift", event.key === " " ? "Space" : /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : /^Digit[0-9]$/.test(event.code) ? event.code.slice(5) : event.key.length === 1 ? event.key.toUpperCase() : event.key].filter(Boolean).join("+");
          setPressed({ key, matches });
          if (event.key === "Escape") event.currentTarget.closest<HTMLElement>(".shortcuts-settings")?.focus();
        }} />
      <span class="shortcuts-announcement" role="status">{pressed?.key}</span>
    </>} />
    {rows.length === 0 && <p role="status">{t("shortcuts.noMatch")}</p>}
    {(["studio", "conversation"] as const).map(scope => {
      const group = rows.filter(item => item.scope === scope).map(item => item.row);
      return group.length > 0 && <Section key={scope} t={t} subject={`shortcuts-${scope}`} spec={{
        title: t(scope === "studio" ? "shortcuts.allScreens" : "view.conversation"), state: SUBJECT_READY, rows: group,
      }} />;
    })}
  </div>;
}
