import type { ComponentChildren } from "preact";
import type { AgentCheckFacts } from "../../../data/src";
import { useEffect, useRef, useState } from "preact/hooks";
import { fieldOf, type AppModel } from "../../../ui-core/src";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { displayCommand, parseCommand } from "../../../ui-core/src/command-argv";
import { Button } from "../system/components/Button";
import { Section } from "../system/section/Section";
import type { PropertyRowSpec } from "../system/section/spec";
import { Field } from "../system/components/Field";
import { Notice, NoticeActions, NoticeBetweenBlocks } from "../system/components/Notice";
import type { Translate } from "../../../ui-core/src/i18n";
import { UNAVAILABLE, running } from "../system/connection-status";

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
  | { kind: "result"; launch: AgentLaunchCheck; authLabel?: string | undefined };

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

export function agentLaunchExplanation(t: Translate, command: unknown, failure: AgentCheckFacts["launchFailure"]): string {
  if (failure?.kind === "not_found") {
    const executable = Array.isArray(command) ? command[0] : undefined;
    return t(typeof executable === "string" && /^shellboy-acp-client(?:\.exe)?$/i.test(executable)
      ? "agentConnection.launchMissingServices" : "agentConnection.launchMissing");
  }
  if (failure?.kind === "not_executable") return t("agentConnection.launchNotExecutable");
  if (failure?.kind === "exited") {
    if (failure.code !== undefined) return t("agentConnection.launchExitCode", { status: failure.code });
    if (failure.signal !== undefined) return t("agentConnection.launchExitSignal", { status: failure.signal });
    return t("agentConnection.launchExited");
  }
  return t("agentConnection.checkUnavailable");
}

export function AgentConnectionCheck({ t, state, reply, checkFeedback, replyFeedback, disabled, onCheck, onTryReply }: {
  t: Translate;
  state: AgentConnectionCheckState;
  reply?: "pending" | "received" | "failed" | "uncertain";
  checkFeedback?: ComponentChildren;
  replyFeedback?: ComponentChildren;
  disabled?: boolean;
  onCheck(): void;
  onTryReply?(): void;
}) {
  const launch = state.kind === "result" ? state.launch : undefined;
  const busy = state.kind === "checking" || reply === "pending";
  const checkLabel = t("agentConnection.check");
  const fact = (id: string, label: string, name: string): PropertyRowSpec => ({ family: "property", id, label, value: { kind: "scope", name } });
  const result = state.kind === "checking" ? <span role="status">{t("agentConnection.checking")}</span> :
    launch?.kind === "cannotStart" ? <Notice tone="bad">{t("agentConnection.cannotStart", { explanation: launch.explanation })}</Notice> :
    launch?.kind === "incompatible" ? <Notice tone="bad">{launch.version === undefined ? t("agentConnection.unsupportedProtocol") : t("agentConnection.incompatible", { version: launch.version })}</Notice> :
    launch?.kind === "ready" ? <div role="status"><Section t={t} subject="agent-check" spec={{ title: t("config.connectionCheck"), state: SUBJECT_READY, rows: [
      fact("start", t("agentConnection.canStart"), t("agentConnection.yes")),
      fact("login", t("agentConnection.login"), t(`agentConnection.login.${launch.login}`)),
      ...(launch.cwdChange === false ? [fact("cwd", t("threadSettings.cwd"), t("agentConnection.cwdUnsupported"))] : []),
      ...(launch.canResume ? [fact("resume", t("agentConnection.capabilities"), t("agentConnection.resume"))] : []),
    ] }} /></div> : undefined;
  const feedback = state.kind === "result" && state.authLabel !== undefined
    ? <>{result}<div class="caption muted">{state.authLabel}</div></>
    : result;
  return <>
    <div class="stack" role="region" aria-label={t("config.connectionCheck")}>
      <div class="band"><div><strong>{t("config.connectionCheck")}</strong><p class="muted caption">{t("agentConnection.checkHelp")}</p></div>
        <Button variant="primary" state={busy ? running(t("activity.actionPending")) : disabled ? UNAVAILABLE : undefined} onClick={onCheck}>{checkLabel}</Button></div>
      {checkFeedback ?? feedback}
    </div>
    {(launch?.kind === "ready" || reply || replyFeedback) && onTryReply && <div class="stack" role="region" aria-label={t("agentConnection.replyTest")}>
      <div class="band"><div><strong>{t("agentConnection.replyTest")}</strong><p class="muted caption">{t("agentConnection.quota")}</p></div>
        {launch?.kind === "ready" && <Button variant="ghost" state={busy ? running(t("activity.actionPending")) : disabled ? UNAVAILABLE : undefined} onClick={onTryReply}>{t("agentConnection.tryReply")}</Button>}</div>
      {replyFeedback ?? (reply === "pending" ? <span role="status">{t("agentConnection.reply.pending")}</span>
        : reply ? <div role="status"><Section t={t} subject="agent-check" spec={{ title: t("agentConnection.replyTest"), state: SUBJECT_READY, rows: [
          { family: "property", id: "reply", label: t("agentConnection.reply.fact"), value: { kind: "agent-reply", outcome: reply } },
        ] }} /></div> : undefined)}
    </div>}
  </>;
}

/** The same Command field for an add draft and an accepted saved connection. */
export function AgentCommandEditor({ model, name, accepted, hash, feedback }: {
  model: AppModel; name?: string; accepted?: unknown; hash: string; feedback?: ComponentChildren;
}) {
  const t = model.t.value;
  const [template, setTemplate] = useState<Template | "">("");
  const [draft, setDraft] = useState<{ owner: string | undefined; hash: string; value: string }>();
  const [named, setNamed] = useState<{ owner: string | undefined; value: string }>();
  const owner = model.config.agentDraftOwner();
  const newName = named && named.owner === owner ? named.value : "";
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const adding = name === undefined;
  const target = name ?? newName;
  const current = adding ? "" : displayCommand(accepted);
  const config = model.config;
  const opening = config.commandDraft.value;
  const expired = !adding && opening && "expired" in opening && opening.name === target;
  const active = !adding && opening && "intent" in opening && opening.intent.name === target ? opening : undefined;
  const raw = (adding && draft?.owner === owner && draft?.hash === hash ? draft.value : active?.value ?? current) ?? "";
  const argv = parseCommand(raw);
  const writable = adding ? config.agentWritable(hash) : config.connectionAdmission(target, "agent-save", active?.intent) === "ready";
  const changeDraft = (value: string) => adding ? (setDraft({ owner, hash, value }), true) : config.changeCommandDraft(target, value);
  const busy = config.fieldSaving.value;
  const field = fieldOf(["connections", target, "handler", "command"]);
  const error = adding ? config.fieldError.value : undefined;
  if (expired) return <NoticeBetweenBlocks tone="wait" actions={<NoticeActions><Button variant="ghost" state={!writable ? UNAVAILABLE : undefined} onClick={() => {
    if (config.reopenCommandDraft(target)) setTemplate("");
  }}>{t("agentConnection.reopenCommand")}</Button></NoticeActions>}>{t("agentConnection.commandChanged")}</NoticeBetweenBlocks>;
  const occupied = adding && model.config.agentNameOccupied(target);
  if (current === undefined) return <Field label={t("agentConnection.command")} value="" readOnly help={t("agentConnection.editInConfig")} />;
  const save = async () => {
    if (!argv || occupied) return;
    if (!adding) {
      config.saveCommandDraft(target, argv);
      return;
    }
    if (owner) await model.config.saveAgent(target, argv, hash, true, owner,
      () => { if (mounted.current) model.navigate({ view: "settings", section: "connections" }); });
  };
  return <div class="stack">
    <AgentConnectionFields t={t} template={template} command={raw} disabled={!writable || busy}
      onTemplate={(choice, text) => {
        if (!changeDraft(text)) return;
        setTemplate(choice);
        if (adding) setNamed({ owner, value: newName || suggestedNames[choice] });
      }} onCommand={changeDraft} />
    {adding && <Field label={t("setup.name.label")} value={newName} disabled={!writable || busy}
      onInput={event => setNamed({ owner, value: event.currentTarget.value })} />}
    {feedback}
    {occupied && <Notice tone="bad">{t("agentConnection.nameOccupied")}</Notice>}
    {error?.field === field && <Notice tone="bad">{error.reason}</Notice>}
    <div class="setup-actions"><Button variant="primary" state={busy ? running(t("activity.actionPending")) : !writable || occupied || !argv || (!adding && raw === current) || !/^[A-Za-z0-9_-]+$/.test(target) ? UNAVAILABLE : undefined}
      onClick={() => void save()}>{t("agentConnection.save")}</Button></div>
  </div>;
}
