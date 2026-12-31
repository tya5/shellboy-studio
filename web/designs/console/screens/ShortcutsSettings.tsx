import { useState } from "preact/hooks";
import { commandHint, commands, isImeKeydown, matchesCommandBinding, type CommandId, type KeyFacts } from "../../../ui-core/src/commands";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import type { AppModel } from "../../../ui-core/src/model";
import { formatRoute } from "../../../ui-core/src/route";
import { ActionRow, Button } from "../system/components/Button";
import { Field } from "../system/components/Field";
import { Icon, type IconRole } from "../system/components/Icon";
import { PageHeader } from "../system/components/PageHeader";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";
import { customStroke } from "./shortcut-keys";
import "./shortcuts-settings.css";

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

export function ShortcutsSettings({ model, sidebarAvailable }: { model: AppModel; sidebarAvailable: boolean }) {
  const t = model.t.value;
  const [pressed, setPressed] = useState<KeyFacts>();
  const caption = pressed ? strokeText(pressed) : "";
  const selection = model.shortcuts, trial = selection?.trial.value, saved = selection?.saved.value;
  const current = trial ?? (!selection?.off.value && saved?.kind === "kept" ? saved : undefined);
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
    </>} actions={selection && <Button variant="ghost" onClick={() => void selection.reset()}>{t("home.reset")}</Button>} />
    {current && <ActionRow><strong>{current.record.label ?? current.record.slug}</strong>{current.record.thread_id &&
      <a href={formatRoute({ view: "conversation", threadId: current.record.thread_id })}>{t("shortcuts.origin")}</a>}</ActionRow>}
    {selection?.busy.value && <span role="status">{t("common.loading")}</span>}
    {selection?.feedback.value && <ActionRow><span role="status">{t(selection.feedback.value === "reset" ? "home.resetRefused" : selection.feedback.value === "stale" ? "shortcuts.stale" : "shortcuts.readFailed")}</span>
      <Button variant="retry" onClick={() => void selection.read(true)}>{t("action.retry")}</Button></ActionRow>}
    {saved?.kind === "broken" && <p role="status">{t("shortcuts.readFailed")} ({saved.reason ?? saved.validation?.reason})</p>}
    <ShortcutRows model={model} sidebarAvailable={sidebarAvailable} pressed={pressed} />
  </div>;
}

export function ShortcutRows({ model, sidebarAvailable, pressed }: { model: AppModel; sidebarAvailable: boolean; pressed?: KeyFacts }) {
  const t = model.t.value;
  const selection = model.shortcuts, custom = selection?.active.value ?? [];
  const rows = defaults.filter(id => !custom.some(row => (!row.keys && row.command === id || row.keys?.length === 1 && row.keys[0] === commandHint(id)) && row.scope === (commands[id].scope === "studio" ? "everywhere" : "conversation")) && (!pressed || matchesCommandBinding(commands[id].binding!, pressed))).map(id => ({
    scope: commands[id].scope === "studio" ? "everywhere" : "conversation",
    row: {
      family: "property", id, label: t(commands[id].name), value: { kind: "shortcut", key: commandHint(id)!,
        icon: icons[id] ?? "settings.shortcuts", unavailable: id === "nav.toggle" && !sidebarAvailable },
    } satisfies PropertyRowSpec,
  }));
  const captured = pressed ? customStroke(pressed) : undefined;
  const customRows = custom.flatMap(({ command, scope, keys }) => keys && (!pressed || captured !== undefined && keys.includes(captured)) ? [{ scope, row: {
    family: "property", id: `${scope}:${command}`, label: t(commands[command].name), value: { kind: "shortcut", key: keys.join(" "),
      custom: true, icon: icons[command] ?? "settings.shortcuts", unavailable: command === "request.open-next" },
  } satisfies PropertyRowSpec }] : []);
  return <>
    {rows.length === 0 && customRows.length === 0 && <p role="status">{t("shortcuts.noMatch")}</p>}
    {[...new Set(["everywhere", "conversation", ...customRows.map(item => item.scope)])].map(scope => {
      const group = [...customRows, ...rows].filter(item => item.scope === scope).map(item => item.row);
      return group.length > 0 && <Section key={scope} t={t} subject={`shortcuts-${scope}`} spec={{
        title: t(scope === "everywhere" ? "shortcuts.allScreens" : `view.${scope as Exclude<typeof model.route.value.view, "setup" | "enrolled">}`), state: SUBJECT_READY, rows: group,
      }} />;
    })}
  </>;
}
