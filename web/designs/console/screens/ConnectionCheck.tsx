import { agentLaunchFailure } from "../../../data/src";
import type { ConnectionAdmission, ConnectionReceipt, Translate } from "../../../ui-core/src";
import { SUBJECT_READY } from "../../../ui-core/src/accepted-page";
import { Section } from "../system/section/Section";
import type { Block } from "../system/connection-status";
import type { PropertyRowSpec, PropertyValue } from "../system/section/spec";
import { richText } from "../system/InlineText";
import { agentLaunchExplanation } from "./AgentConnectionSettings";

type CheckKind = "agent" | "http" | "reply";
type Outcome = Extract<PropertyValue, { kind: "connection-check" }>["outcome"];

function projectCheck(t: Translate, kind: CheckKind, receipt: ConnectionReceipt | undefined, command: unknown): { outcome: Outcome; feedback?: PropertyRowSpec["feedback"] } {
  const fail = (message: NonNullable<PropertyRowSpec["feedback"]>["message"]) => ({ outcome: "failed" as const, feedback: { kind: "error" as const, message } });
  if (!receipt) return { outcome: "idle" };
  switch (receipt.state) {
    case "queued": case "sent": return { outcome: "running" };
    case "expired": return fail(t("config.targetExpired"));
    case "notSent": return fail(t("config.notSent"));
    case "unconfirmed": return fail(t(kind === "reply" ? "agentConnection.reply.uncertain" : "config.sentUnconfirmed"));
    case "rejected": {
      if (kind === "agent") {
        const reason = receipt.error?.kind === "owner" ? agentLaunchFailure(receipt.error.details) : undefined;
        return fail(reason ? t("agentConnection.cannotStart", { explanation: agentLaunchExplanation(t, command, reason) })
          : t("agentConnection.checkUnavailable"));
      }
      return fail(t(kind === "reply" ? "agentConnection.reply.failed" : "config.action.testUnavailable"));
    }
    case "confirmed": break;
  }
  if (kind === "reply") {
    if (receipt.agentReply === "received") return { outcome: "received" };
    return fail(t(receipt.agentReply === "uncertain" ? "agentConnection.reply.uncertain" : "agentConnection.reply.failed"));
  }
  if (kind === "agent") {
    const facts = receipt.agentCheck;
    if (!facts) return fail(t("agentConnection.checkUnavailable"));
    if (!facts.launchable) return fail(t("agentConnection.cannotStart", { explanation: agentLaunchExplanation(t, command, facts.launchFailure) }));
    if (!facts.protocolSupported) return fail(t("agentConnection.unsupportedProtocol"));
  } else {
    const failure = receipt.check?.failure;
    const status = receipt.check?.httpStatus;
    if (failure) return fail(richText(t(`setup.test.fail.${failure.kind}`, { status: status === undefined ? t("setup.status.none") : t("setup.status", { n: status }) })));
    if (!receipt.check?.ok) return fail(t("config.action.testUnavailable"));
  }
  return { outcome: "ready" };
}

export function ConnectionCheck({ t, kind, receipt, reply, command, admission, onCheck, onReply }: {
  t: Translate; kind: "agent" | "http"; receipt?: ConnectionReceipt; reply?: ConnectionReceipt; command?: unknown;
  admission: ConnectionAdmission; onCheck(): void; onReply?(): void;
}) {
  const check = projectCheck(t, kind, receipt, command);
  const tried = projectCheck(t, "reply", reply, undefined);
  const facts = kind === "agent" && check.outcome === "ready" ? receipt?.agentCheck : undefined;
  const block: Block | undefined = check.outcome === "running" || tried.outcome === "running" || admission === "busy" ? { kind: "running", words: t("activity.actionPending") }
    : admission === "waiting" ? { kind: "connection", words: t("activity.actionDisconnected") }
    : admission === "unavailable" || admission === "expired" ? { kind: "reason", words: t(admission === "expired" ? "config.targetExpired" : "config.fileUnavailable") } : undefined;
  const fact = (id: string, label: string, name: string, help?: string): PropertyRowSpec => ({ family: "property", id, label, value: { kind: "scope", name }, help: help ? { id: `check-${id}-help`, text: help } : undefined });
  const checkRow = (id: string, label: string, result: ReturnType<typeof projectCheck>, help?: string): PropertyRowSpec => ({ family: "property", id, label,
    value: { kind: "connection-check", outcome: result.outcome, reply: id === "reply" }, feedback: result.feedback,
    help: help ? { id: `check-${id}-help`, text: help } : undefined });
  const capability = (value: boolean | undefined) => t(value === undefined ? "config.checkIdle" : value ? "agentConnection.supported" : "agentConnection.unsupported");
  return <>
    <Section t={t} subject="connection-check" spec={{ title: t("config.connectionCheck"), state: SUBJECT_READY,
      headingAction: { kind: "action", label: t("config.check"), name: t("agentConnection.check"), run: onCheck, block }, rows: [
        checkRow("connection", t("set.section.connections"), check, kind === "agent" ? t("agentConnection.checkHelp") : undefined),
        ...(kind === "agent" ? [fact("login", t("agentConnection.login"), t(facts ? `agentConnection.login.${facts.auth}` : "config.checkIdle"), facts?.authLabel),
          fact("resume", t("agentConnection.resumeLabel"), capability(facts?.resume)),
          fact("cwd", t("agentConnection.cwdLabel"), capability(facts?.cwdChange))] : []),
      ] }} />
    {onReply && <Section t={t} subject="connection-reply" spec={{ title: t("agentConnection.replyTest"), state: SUBJECT_READY,
      headingAction: { kind: "action", label: t("agentConnection.tryShort"), name: t("agentConnection.tryReply"), run: onReply,
        block: block?.kind === "reason" ? { kind: "unavailable" } : block ?? (!facts ? { kind: "reason", words: t("agentConnection.checkFirst") } : undefined) },
      rows: [checkRow("reply", t("agentConnection.reply.fact"), tried, t("agentConnection.quota"))] }} />}
  </>;
}
