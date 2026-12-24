import { BlockedActionNotice } from "../system/components/Notice/BlockedActionNotice";
import { useId, useState } from "preact/hooks";
import { embeddingBlockParts, formatRoute, type DesignContext, type EmbeddingBlock, type MessageKey } from "../../../ui-core/src";
import { Button } from "../system/components/Button";
import { ChoiceList } from "../system/components/ChoiceList";
import { Field } from "../system/components/Field";
import { Notice } from "../system/components/Notice";
import { PageHeader } from "../system/components/PageHeader";
import { Rich } from "./Rich";
import { RestartAfterSetup, TestResult } from "./SetupParts";
import { running } from "../system/connection-status";

/** Longest model list drawn at once; the filter narrows the rest. */
const MODELS_SHOWN = 50;

/** The optional embeddings step. It sends no embeddings request: the model list is the only call to the service. */
export function SetupEmbedding({ context }: { context: DesignContext }) {
  const model = context.model;
  const t = model.t.value;
  const e = model.embedding;
  const [filter, setFilter] = useState("");
  const chosen = e.connection.value;
  const list = e.list.value;
  const save = e.saveState.value;
  const current = e.current.value;
  const unsupported = e.unsupportedReason.value;
  const saveBlock = e.saveBlock.value;
  const renderReason = (reason: EmbeddingBlock) => embeddingBlockParts(t, reason).map((part, i) => (
    part.kind === "code" ? <code key={i}>{part.text}</code> : part.text
  ));
  const saveNotice = useId();
  const needle = filter.trim().toLowerCase();
  const matching = e.models.value.filter((m) => m.toLowerCase().includes(needle));
  const shown = matching.slice(0, MODELS_SHOWN);

  const restart = save.kind === "saved" ? save.restart === "required" ? <RestartAfterSetup model={model} /> : (
    <Notice tone={save.restart === "none" ? undefined : "wait"}>
      <Rich text={t(`setup.saved.restart.${save.restart}` as MessageKey)} />
    </Notice>
  ) : null;

  const connectionNote = (name: string): string => {
    const api = e.apiOf(name);
    return api ? t("setup.embed.conn.note", { api }) : t("setup.embed.conn.noteUnknown");
  };

  return (
    <div class="mon">
      <div class="setup">
        <PageHeader title={t("setup.embed.title")} description={t("setup.embed.intro")} />

        {save.kind === "saved" ? (
          <div class="stack" role="region" aria-label={t("setup.saved.title")}>
            <h3>{t("setup.saved.title")}</h3>
            <p class="muted">{<Rich text={save.change === "on" ? t("setup.embed.savedOn", { connection: save.connection, model: save.model }) : t("setup.embed.savedOff")} />}</p>
            {restart}
            <div class="setup-actions">
              <a class="btn primary" href={formatRoute({ view: "conversation" })}>{t("setup.embed.done")}</a>
            </div>
          </div>
        ) : (
          <>
            <div class="stack" role="region" aria-label={t("setup.embed.step.conn")}>
              <h3>{t("setup.embed.step.conn")}</h3>
              <p class="muted">{<Rich text={current ? t("setup.embed.current", current) : t("setup.embed.currentNone")} />}</p>
              {e.connections.value.length === 0 ? (
                <div class="muted">{t("setup.embed.conn.none")}</div>
              ) : (
                <ChoiceList
                  label={t("setup.embed.conn.label")}
                  mono
                  value={chosen}
                  onChange={(name) => {
                    setFilter("");
                    e.choose(name);
                  }}
                  choices={e.connections.value.map((name) => ({ value: name, label: name, note: connectionNote(name) }))}
                />
              )}
              {unsupported ? <Notice tone="bad">{renderReason(unsupported)}</Notice> : null}
              <div class="setup-actions">
                <a class="nav-link" href={formatRoute({ view: "setup" })} onClick={() => e.startAdd()}>{t("setup.embed.add")}</a>
              </div>
            </div>

            <div class="stack" role="region" aria-label={t("setup.embed.step.model")}>
              <h3>{t("setup.embed.step.model")}</h3>
              <p class="muted">{t("setup.embed.model.hint")}</p>
              {chosen === undefined ? <div class="muted">{t("setup.embed.model.wait")}</div> : null}
              {chosen !== undefined && !unsupported ? (
                <>
                  <TestResult t={t} state={list} />
                  {e.models.value.length > 0 ? <Field ariaLabel={t("setup.model.filter")} placeholder={t("setup.model.filter")} autoComplete="off" value={filter} onInput={(ev) => setFilter(ev.currentTarget.value)} /> : null}
                  {shown.length > 0 ? <ChoiceList label={t("setup.model.list")} mono scroll value={e.modelDraft.value} onChange={(m) => e.setModel(m)} choices={shown.map((m) => ({ value: m, label: m }))} /> : e.models.value.length > 0 ? <div class="muted">{t("setup.model.none")}</div> : null}
                  {matching.length > shown.length ? <div class="muted caption">{t("setup.model.shown", { n: shown.length, total: matching.length })}</div> : null}
                  <Field ariaLabel={t("setup.model.type")} class="mono" placeholder={t("setup.model.type")} autoComplete="off" spellcheck={false} value={e.modelDraft.value} onInput={(ev) => e.setModel(ev.currentTarget.value)} />
                </>
              ) : null}
            </div>

            <div class="stack" role="region" aria-label={t("setup.embed.step.on")}>
              <h3>{t("setup.embed.step.on")}</h3>
              <Notice tone="wait" title={t("setup.embed.warn.title")}>
                <ul class="setup-steps">
                  {(["setup.embed.warn.1", "setup.embed.warn.2", "setup.embed.warn.3"] as const).map((k) => <li key={k}>{t(k)}</li>)}
                </ul>
              </Notice>
              {save.kind === "failed" ? <Notice tone="bad">{t("setup.embed.failed", { message: save.message })}</Notice> : null}
              <div class="setup-actions">
                <Button variant="primary" state={save.kind === "saving" ? running(t("setup.embed.saving")) : saveBlock ? { kind: "unavailable", by: saveNotice } : undefined} onClick={() => void e.save()}>{t("setup.embed.on")}</Button>
                <a class="nav-link" href={formatRoute({ view: "conversation" })}>{t("setup.embed.skip")}</a>
              </div>
              <BlockedActionNotice id={saveNotice} reason={saveBlock ? renderReason(saveBlock) : undefined} />
            </div>

            {current ? (
              <div class="stack" role="region" aria-label={t("setup.embed.off")}>
                <h3>{t("setup.embed.off")}</h3>
                <p class="muted">{<Rich text={t("setup.embed.offNote")} />}</p>
                <div class="setup-actions">
                  <Button variant="ghost" state={save.kind === "saving" ? running(t("activity.actionPending")) : undefined} onClick={() => void e.turnOff()}>{t("setup.embed.off")}</Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
