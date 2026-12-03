import type { StartupStage } from "../../../data/src/protocol";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { useEffect, useState } from "preact/hooks";
import { projectStartup, startupSteps, type StartupProgressRecord } from "../../../data/src/startup-progress";
import type { Translate } from "../../../ui-core/src/i18n";
import { StatusMark } from "../system/components/StatusMark";
import { CopyDetails, startupMessage } from "./StartupTroubleshooting";

const seconds = (ms: number) => Math.floor(ms / 1000);
const interruptionCopy: Readonly<Record<string, Parameters<Translate>[0]>> = {
  retry: "startup.plan.retryCost", release_lock_and_retry: "startup.plan.lockCost",
  reopen_database: "startup.plan.dbCost", reapply_pragmas: "startup.plan.pragmaCost",
  resume_committed_migrations: "startup.plan.migrationCost", restart_read_only_check: "startup.plan.checkCost",
  roll_back_settlement: "startup.plan.settlementCost", resume_control_recovery: "startup.plan.controlCost",
  rebind_endpoint: "startup.plan.endpointCost", unclean_close: "startup.plan.closeCost",
};

export function StartupProgress({ stage, record, t, onQuit, quitNotSent }: { stage: StartupStage | null | undefined; record: StartupProgressRecord | null; t: Translate; onQuit: () => void; quitNotSent: boolean }) {
  return <main class={record ? "startup-progress startup-plan" : "startup-progress"}>
    <PageHeader title={t("core.starting")} />
    <div key="progress" class={record ? "startup-plan-content" : undefined}>{record ? <StartupPlan record={record} t={t} /> : <div role="status"><StatusMark status="running" label={startupMessage(stage, t)} /></div>}</div>
    <div key="quit">
      <Button onClick={onQuit}>{t("launcher.exit")}</Button>
      {quitNotSent ? <Notice tone="bad">{t("launcher.exitNotSent")}</Notice> : null}
    </div>
  </main>;
}

function operationFacts(record: StartupProgressRecord, t: Translate) {
  const { current, detail: detailLabel } = projectStartup(record.stage);
  const check = record.interruption === "restart_read_only_check";
  const migration = record.migration;
  const capture = record.settlement?.unit === "staged_capture_threads" && record.settlement.total
    ? { done: record.settlement.done, total: record.settlement.total } : null;
  const workLabel = record.work?.unit === "cache_misses" ? t("startup.plan.activity", { count: record.work.done })
    : record.work?.unit === "sqlite_progress_callbacks" ? t("startup.plan.callbacks", { count: record.work.done }) : null;
  const fraction = record.estimated_fraction_done;
  const remaining = record.estimated_remaining_ms;
  const lastCheck = check && record.estimate_source === "last_check";
  const fractionLabel = lastCheck && fraction != null
    ? t("startup.plan.fraction", { percent: Math.floor(fraction * 100 + 1e-9) }) : null;
  const etaSeconds = remaining != null && remaining > 0 && (lastCheck || capture)
    ? Math.ceil(remaining / 1000) : null;
  const eta = etaSeconds == null ? null : {
    seconds: etaSeconds,
    label: t(lastCheck ? "startup.plan.checkEta" : "startup.plan.captureEta", { seconds: etaSeconds }),
  };
  const previous = migration ? record.previous_migration_ms : record.previous_stage_ms;
  const label = detailLabel === "updating" && migration ? t("startup.plan.update", { ...migration, done: migration.current - 1 })
    : detailLabel === "settling" && capture ? t("startup.plan.captures", capture) : t(`startup.plan.${detailLabel}`);
  return {
    current, check, label, fractionLabel, eta,
    counter: migration ? migration.current - 1 : capture?.done,
    work: workLabel && record.work ? { value: record.work.done, label: workLabel } : null,
    hasActivity: Boolean(record.work || record.settlement),
    progressMeter: fraction == null ? null : {
      value: fraction,
      label: t(migration ? "startup.plan.migrationMeter" : capture ? "startup.plan.captureMeter" : "startup.plan.checkMeter"),
    },
    prior: previous == null || eta ? null
      : t(migration ? "startup.plan.priorMigration" : "startup.plan.prior", { seconds: seconds(previous) }),
    noEstimate: check && !fractionLabel && !eta,
  };
}

function interruptionLabel(record: StartupProgressRecord, t: Translate) {
  const key = Object.hasOwn(interruptionCopy, record.interruption) ? interruptionCopy[record.interruption] : undefined;
  return key ? t(key) : null;
}

export function startupPlanFacts(record: StartupProgressRecord, t: Translate, now = Date.now()): string[] {
  const { current, label, work, progressMeter, fractionLabel, eta, noEstimate, prior } = operationFacts(record, t);
  return [t("startup.plan.heading"), ...startupSteps.map(step => `${t(`startup.plan.${step}`)}${step === current ? ` (${t("startup.plan.current")})` : ""}`),
    label, work?.label, progressMeter && `${progressMeter.label}: ${Math.floor(progressMeter.value * 100 + 1e-9)}%`, fractionLabel, eta?.label,
    now >= record.last_progress_at_ms ? t("startup.plan.elapsed", { seconds: seconds(now - record.stage_started_at_ms) }) : null,
    (record.work || record.settlement) && now >= record.last_progress_at_ms ? t("startup.plan.fresh", { seconds: seconds(now - record.last_progress_at_ms) }) : null,
    prior, noEstimate ? t("startup.plan.noEstimate") : null, interruptionLabel(record, t),
  ].filter((fact): fact is string => !!fact);
}

function StartupPlan({ record, t }: { record: StartupProgressRecord; t: Translate }) {
  const { current, check, label, counter, hasActivity, work, prior, progressMeter, fractionLabel, eta, noEstimate } = operationFacts(record, t);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [record.instance_id]);
  const ages = now >= record.last_progress_at_ms
    ? { elapsed: seconds(now - record.stage_started_at_ms), last: seconds(now - record.last_progress_at_ms) } : null;
  const cost = interruptionLabel(record, t);
  const details = JSON.stringify(record, null, 2);
  const status = <StatusMark status="running" label={label} />;
  const detail = <div class="startup-step-detail">
    <div role="status">{counter == null ? status : <data value={counter}>{status}</data>}</div>
    {ages && hasActivity && <p><time dateTime={`PT${ages.last}S`}>{t("startup.plan.fresh", { seconds: ages.last })}</time></p>}
    {work && <p><data value={work.value}>{work.label}</data></p>}
    {progressMeter && <progress aria-label={progressMeter.label} value={progressMeter.value} max={1} />}
    {ages && <p>{t("startup.plan.elapsed", { seconds: ages.elapsed })}{prior && ` · ${prior}`}</p>}
    {(fractionLabel || eta) && <p>{fractionLabel}{fractionLabel && eta ? " · " : null}{eta && <time dateTime={`PT${eta.seconds}S`}>{eta.label}</time>}</p>}
    {noEstimate && <p>{t("startup.plan.noEstimate")}</p>}
  </div>;
  return <>
    <section aria-labelledby="startup-plan-steps">
      <h2 id="startup-plan-steps">{t("startup.plan.heading")}</h2>
      <ol>{startupSteps.map((step, i) => <li key={step} aria-current={step === current ? "step" : undefined}>
        <span class="startup-step-number" aria-hidden="true">{i + 1}</span><span class="startup-step-label">{t(`startup.plan.${step}`)}</span><span class="startup-step-state">{step === current ? t("startup.plan.current") : null}</span>
        {step === current && detail}
      </li>)}</ol>
      {!current && <div class="startup-other-step">{detail}</div>}
    </section>
    <div class="startup-plan-footer"><p><strong>{t("startup.plan.quit")}</strong></p><p>{t("startup.plan.background")} {cost}</p>{check && <p>{t("startup.plan.checkReason")}</p>}<p>{t("startup.plan.wait")}</p><CopyDetails key={record.instance_id} t={t} text={details} /></div>
  </>;
}
