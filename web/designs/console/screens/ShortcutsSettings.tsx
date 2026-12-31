import { useState } from "preact/hooks";
import { commandHint, commands, isImeKeydown, matchesCommandBinding, type CommandId, type KeyFacts } from "../../../ui-core/src/commands";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import type { AppModel } from "../../../ui-core/src/model";
import { Field } from "../system/components/Field";
import { Icon, type IconRole } from "../system/components/Icon";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";
import "./shortcuts-settings.css";

export type ShortcutAvailability = { offered: ReadonlySet<string>; sidebar: boolean; conversation: boolean; panel: boolean };
const icons: Partial<Record<CommandId, IconRole>> = {
  "view.conversation": "nav.conversation", "view.inbox": "nav.inbox", "view.analytics": "nav.analytics",
  "view.settings": "nav.settings", "view.branches": "nav.branches", "view.apps": "nav.apps",
  "nav.toggle": "shell.leftPanel", "panel.toggle": "shell.rightPanel", "conversation.focus": "nav.conversation",
};
const defaults = (Object.keys(commands) as CommandId[]).filter(id => commands[id].binding);

function strokeText(stroke: KeyFacts): string {
  const { key, code, ctrlKey, metaKey, altKey, shiftKey } = stroke;
  const letter = /^[a-z]$/i.test(key) ? key.toUpperCase() : altKey && /^Key[A-Z]$/.test(code ?? "") ? code!.slice(3) : key;
  const name = /^Digit[0-9]$/.test(code ?? "") ? code!.slice(5) : key === " " ? "Space" : letter;
  return [ctrlKey && "Ctrl", metaKey && "Cmd", altKey && "Alt", shiftKey && "Shift", name].filter(Boolean).join("+");
}

export function ShortcutsSettings({ model, availability }: { model: AppModel; availability: ShortcutAvailability }) {
  const t = model.t.value;
  const [pressed, setPressed] = useState<KeyFacts>();
  const caption = pressed ? strokeText(pressed) : "";
  const rows = defaults.filter(id => !pressed || matchesCommandBinding(commands[id].binding!, pressed)).map(id => ({
    scope: commands[id].scope === "studio" ? "studio" : "conversation",
    row: {
      family: "property", id, label: t(commands[id].name), value: { kind: "shortcut", key: commandHint(id)!,
        icon: icons[id] ?? "settings.shortcuts", unavailable: id.startsWith("view.") ? !availability.offered.has(id.slice(5))
          : id === "nav.toggle" ? !availability.sidebar : id === "panel.toggle" ? !availability.panel : !availability.conversation },
    } satisfies PropertyRowSpec,
  }));
  return <div class="shortcuts-settings" tabIndex={-1}>
    <PageHeader title={t("set.section.shortcuts")} toolbar={<>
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
