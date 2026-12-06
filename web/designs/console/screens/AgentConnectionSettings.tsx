import { useEffect, useState } from "preact/hooks";
import { formatRoute, fieldOf, type AppModel } from "../../../ui-core/src";
import { displayCommand, parseCommand } from "../../../ui-core/src/command-argv";
import { Button } from "../system/components/Button";
import { FactList } from "../system/components/FactList";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { SettingRow } from "../system/components/SettingRow";
import type { Translate } from "../../../ui-core/src/i18n";

const templates = {
  claude: ["Claude Code (ACP)", "shellboy-acp-client -- claude-agent-acp"],
  codex: ["Codex (ACP)", "shellboy-acp-client -- codex-acp"],
  gemini: ["Gemini CLI (ACP)", "shellboy-acp-client -- gemini --acp"],
  custom: ["", ""],
} as const;
export type Template = keyof typeof templates;
const suggestedNames: Record<Template, string> = { claude: "claude-local", codex: "codex-local", gemini: "gemini-local", custom: "" };

// This is the renderer's input, not an IPC response. The owner adapter will
// supply facts and retire stale results when the connection generation changes.
export type AgentLaunchCheck =
  | { kind: "ready"; login: "signedIn" | "notSignedIn" | "unknown"; canResume?: boolean; cwdChange?: boolean }
  | { kind: "cannotStart"; explanation: string }
  | { kind: "incompatible"; version?: number };

export type AgentConnectionCheckState =
  | { kind: "idle" | "checking" }
  | { kind: "result"; launch: AgentLaunchCheck; reply?: "pending" | "received" | "failed" | "uncertain" };

export function AgentConnectionFields({ t, template, command, onTemplate, onCommand, disabled }: {
  t: Translate;
  template: Template | "";
  command: string;
  onTemplate(template: Template, command: string): void;
  onCommand(command: string): void;
  disabled?: boolean;
}) {
  return <>
    <Field as="select" label={t("agentConnection.template")} value={template} disabled={disabled}
      options={[{ value: "", label: t("agentConnection.chooseTemplate"), disabled: true },
        ...Object.entries(templates).map(([value, [label]]) => ({ value, label: label || t("agentConnection.custom") }))]}
      onSelectChange={(value) => {
        if (Object.hasOwn(templates, value)) {
          const choice = value as Template;
          onTemplate(choice, templates[choice][1]);
        }
      }} />
    <Field label={t("agentConnection.command")} class="mono" value={command} disabled={disabled}
      autoComplete="off" spellcheck={false} help={t("agentConnection.commandHelp")}
      onInput={(event) => onCommand(event.currentTarget.value)} />
  </>;
}

export function AgentConnectionCheck({ t, state, disabled, onCheck, onTryReply }: {
  t: Translate;
  state: AgentConnectionCheckState;
  disabled?: boolean;
  onCheck(): void;
  onTryReply?(): void;
}) {
  const launch = state.kind === "result" ? state.launch : undefined;
  const reply = state.kind === "result" ? state.reply : undefined;
  const busy = state.kind === "checking" || reply === "pending";
  const checkLabel = t("agentConnection.check");
  return <>
    <SettingRow label={t("config.connectionCheck")} description={t("agentConnection.checkHelp")}
      control={<Button variant="primary" disabled={disabled || busy} onClick={onCheck}>{checkLabel}</Button>}
      feedback={state.kind === "checking" ? <span role="status">{t("agentConnection.checking")}</span> :
        launch?.kind === "cannotStart" ? <Notice tone="bad">{t("agentConnection.cannotStart", { explanation: launch.explanation })}</Notice> :
        launch?.kind === "incompatible" ? <Notice tone="bad">{launch.version === undefined ? t("agentConnection.unsupportedProtocol") : t("agentConnection.incompatible", { version: launch.version })}</Notice> :
        launch?.kind === "ready" ? <div role="status"><FactList missing={t("agentConnection.login.unknown")} facts={[
          { label: t("agentConnection.canStart"), value: t("agentConnection.yes") },
          { label: t("agentConnection.login"), value: t(`agentConnection.login.${launch.login}`) },
          ...(launch.cwdChange === false ? [{ label: t("threadSettings.cwd"), value: t("agentConnection.cwdUnsupported") }] : []),
          ...(launch.canResume ? [{ label: t("agentConnection.capabilities"), value: t("agentConnection.resume") }] : []),
        ]} /></div> : undefined} />
    {launch?.kind === "ready" && onTryReply && <SettingRow label={t("agentConnection.replyTest")} description={t("agentConnection.quota")}
      control={<Button variant="ghost" disabled={disabled || busy} onClick={onTryReply}>{t("agentConnection.tryReply")}</Button>}
      feedback={reply ? <span role="status">{t(`agentConnection.reply.${reply}`)}</span> : undefined} />}
  </>;
}

/** The same Command field for an add draft and an accepted saved connection. */
export function AgentCommandEditor({ model, name, accepted, hash }: {
  model: AppModel; name?: string; accepted?: unknown; hash: string;
}) {
  const t = model.t.value;
  const [template, setTemplate] = useState<Template | "">("");
  const [draft, setDraft] = useState<{ hash: string; value: string }>();
  const [submitted, setSubmitted] = useState<string>();
  const [newName, setNewName] = useState("");
  const adding = name === undefined;
  const target = name ?? newName;
  const current = adding ? "" : displayCommand(accepted);
  const raw = (draft?.hash === hash ? draft.value : current) ?? "";
  const argv = parseCommand(raw);
  const writable = model.config.agentWritable(hash);
  const busy = model.config.fieldSaving.value;
  const field = fieldOf(["connections", target, "handler", "command"]);
  const error = model.config.fieldError.value;
  const saved = model.config.lastSaved.value;
  useEffect(() => {
    if (adding && submitted && saved?.field === field && saved.hash === submitted && saved.hash === hash) {
      model.navigate({ view: "settings", section: "connections" });
    }
  }, [adding, submitted, saved, field, hash, model]);
  if (current === undefined) return <Field label={t("agentConnection.command")} value="" readOnly help={t("agentConnection.editInConfig")} />;
  const save = async () => {
    if (!argv) return;
    const result = await model.config.saveAgent(target, argv, hash, adding);
    if (result?.kind === "admitted") {
      if (adding) setSubmitted(result.hash);
    }
  };
  return <div class="stack">
    <AgentConnectionFields t={t} template={template} command={raw} disabled={!writable || busy}
      onTemplate={(choice, text) => {
        setTemplate(choice);
        setDraft({ hash, value: text });
        if (adding) setNewName(previous => previous || suggestedNames[choice]);
      }} onCommand={value => setDraft({hash, value})} />
    {adding && <Field label={t("setup.name.label")} value={newName} disabled={!writable || busy}
      onInput={event => setNewName(event.currentTarget.value)} />}
    {error?.field === field && <Notice tone="bad">{error.reason}</Notice>}
    <div class="setup-actions"><Button variant="primary" disabled={!writable || busy || !argv || (!adding && raw === current) || !/^[A-Za-z0-9_-]+$/.test(target)}
      onClick={() => void save()}>{t("setup.save.run")}</Button></div>
  </div>;
}
