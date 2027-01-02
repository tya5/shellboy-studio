import { useContext, useLayoutEffect, useMemo, useState } from "preact/hooks";
import type { PathBrowse, ShownFileUrl } from "../../../data/src";
import type { FileLinkReason } from "../../../data/src/file-links";
import type { AppModel } from "../../../ui-core/src";
import type { MessageKey } from "../../../ui-core/src/i18n";
import { ACTION_PENDING, type Block } from "../system/connection-status";
import { SchedulerContext } from "../system/scheduler-context";

/** What one action of a file says: it runs, its success for a moment, or its failure until the next press. */
export type Said = { readonly running?: true; readonly done?: MessageKey; readonly failed?: MessageKey };
type Attempt = { readonly abort: AbortController; said: Said; clear?: () => void };
/** Resolves with the words of a failure, or with nothing. */
export type FileAct = (signal: AbortSignal) => Promise<MessageKey | undefined>;

/** The one owner of a file's running actions (Studio issue 769): the frame, a list row and the viewer. They end with `scope`. */
export function useFileAttempts(scope: unknown) {
  const scheduler = useContext(SchedulerContext);
  const attempts = useMemo(() => new Map<string, Attempt>(), [scope, scheduler]);
  const [, update] = useState(0);
  const publish = () => update(n => n + 1);
  const forget = (stays: (key: string) => boolean) => {
    for (const [key, attempt] of attempts) {
      if (stays(key)) continue;
      attempt.abort.abort(); attempt.clear?.(); attempts.delete(key);
    }
  };
  useLayoutEffect(() => () => forget(() => false), [attempts]);
  return {
    said: (key: string): Said => attempts.get(key)?.said ?? {},
    forget,
    run(key: string, act: FileAct, done?: MessageKey): void {
      const prior = attempts.get(key);
      if (prior?.said.running) return;
      prior?.clear?.();
      const attempt: Attempt = { abort: new AbortController(), said: { running: true } };
      attempts.set(key, attempt); publish();
      void act(attempt.abort.signal).catch((): MessageKey => "fileLink.unavailable").then(failed => {
        if (attempts.get(key) !== attempt) return;
        if (!failed && !done) { attempts.delete(key); publish(); return; }
        attempt.said = failed ? { failed } : done ? { done } : {};
        if (!failed && done) attempt.clear = scheduler.timeout(() => {
          if (attempts.get(key) === attempt) { attempts.delete(key); publish(); }
        }, 1500);
        publish();
      });
    },
  };
}

export const fileRefusal = (reason: FileLinkReason | undefined): MessageKey | undefined => reason && `fileLink.${reason}`;

export const saveFile = (model: { data: Pick<AppModel["data"], "shownFiles"> }, address: () => ShownFileUrl | undefined): FileAct =>
  async signal => fileRefusal(await model.data.shownFiles.save(address, signal));

/** Why a file's action waits: the lost connection first, then its own run. */
export function fileBlock(model: Pick<AppModel, "connection" | "t">, running: boolean | undefined): Block | undefined {
  return model.connection.value !== "connected" ? { kind: "connection" } : running ? { kind: "running", words: model.t.value(ACTION_PENDING) } : undefined;
}

/** Why this page reads no file at all. Nothing is said before the bridge's first hello. */
export const noFiles = (browse: PathBrowse | undefined): MessageKey | undefined =>
  browse === "remote_owner" ? "fileLink.remote_core" : browse === "rescue_session" ? "fileLink.forbidden" : undefined;
