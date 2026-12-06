import { Button } from "../system/components/Button";
import { FactList } from "../system/components/FactList";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { SettingRow } from "../system/components/SettingRow";
import type { Translate } from "../../../ui-core/src/i18n";

const templates = {
  claude: ["Claude Code (ACP)", "shellboy-acp-client claude-agent-acp"],
  codex: ["Codex (ACP)", "shellboy-acp-client codex-acp"],
  gemini: ["Gemini CLI (ACP)", "shellboy-acp-client gemini --acp"],
  custom: ["", ""],
} as const;
type Template = keyof typeof templates;

// This is the renderer's input, not an IPC response. The owner adapter will
// supply facts and retire stale results when the connection generation changes.
export type AgentLaunchCheck =
  | { kind: "ready"; login: "signedIn" | "notSignedIn" | "unknown"; canResume?: boolean }
  | { kind: "cannotStart"; explanation: string }
  | { kind: "incompatible"; version: number };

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
  onTryReply(): void;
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
        launch?.kind === "incompatible" ? <Notice tone="bad">{t("agentConnection.incompatible", { version: launch.version })}</Notice> :
        launch?.kind === "ready" ? <div role="status"><FactList missing={t("agentConnection.login.unknown")} facts={[
          { label: t("agentConnection.canStart"), value: t("agentConnection.yes") },
          { label: t("agentConnection.login"), value: t(`agentConnection.login.${launch.login}`) },
          ...(launch.canResume ? [{ label: t("agentConnection.capabilities"), value: t("agentConnection.resume") }] : []),
        ]} /></div> : undefined} />
    {launch?.kind === "ready" && <SettingRow label={t("agentConnection.replyTest")} description={t("agentConnection.quota")}
      control={<Button variant="ghost" disabled={disabled || busy} onClick={onTryReply}>{t("agentConnection.tryReply")}</Button>}
      feedback={reply ? <span role="status">{t(`agentConnection.reply.${reply}`)}</span> : undefined} />}
  </>;
}
