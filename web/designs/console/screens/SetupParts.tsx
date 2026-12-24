import type { DesignContext, MessageKey, TestState } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { Rich } from "./Rich";
import { ownerInfo } from "../../../ui-core/src/owner-connection";

export const FIRST_SETUP_GUIDE = "https://github.com/tya5/shellboy/blob/v0.16.0/docs/guides/configuration.md#first-setup-without-an-owner";

export type T = DesignContext["model"]["t"]["value"];

export function External({ href, children }: { href: string; children: string }) {
  return (
    <a class="nav-link" href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

export function Unavailable({ t }: { t: T }) {
  return (
    <div class="stack" role="region" aria-label={t("setup.unavailable.title")}>
      <h3>{t("setup.unavailable.title")}</h3>
      <p class="muted">{t("setup.unavailable.body")}</p>
      <ol class="setup-steps">
        {(["setup.manual.1", "setup.manual.2", "setup.manual.3"] as const).map((k) => (
          <li key={k}>
            <Rich text={t(k)} />
          </li>
        ))}
      </ol>
    </div>
  );
}

export function TestResult({ t, state }: { t: T; state: TestState }) {
  if (state.kind === "idle") return null;
  if (state.kind === "testing") return <Notice>{t("setup.test.running")}</Notice>;
  if (state.kind === "error") return <Notice tone="bad">{t("setup.test.error", { message: state.message })}</Notice>;
  const status = (n: number | undefined) => (n === undefined ? t("setup.status.none") : t("setup.status", { n }));
  if (state.kind === "ok") return <Notice>{t("setup.test.ok", { n: state.facts.models.length, status: status(state.facts.httpStatus) })}</Notice>;
  return (
    <Notice tone="bad">
      <Rich text={t(`setup.test.fail.${state.failure}` as MessageKey, { status: status(state.status) })} />
      {state.message ? <div class="muted caption">{t("setup.test.ownerWords", { message: state.message })}</div> : null}
    </Notice>
  );
}


export function RestartAfterSetup({ model }: { model: DesignContext["model"] }) {
  const t = model.t.value;
  const id = ownerInfo(model.data)?.instance_id;
  const managed = id && model.data.managedInstance.value === id;
  return <Notice tone="wait" actions={managed ? <Button variant="ghost" onClick={() => model.navigate({ view: "settings", section: "core" })}>{t("launcher.restart")}</Button> : undefined}>
    {t(managed ? "setup.restartManaged" : "setup.restartExternal")}
  </Notice>;
}
