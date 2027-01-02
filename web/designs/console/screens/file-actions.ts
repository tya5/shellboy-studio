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
  const groups = useMemo(() => new Map<string, { latest: string; attempts: Map<string, Attempt> }>(), [scope, scheduler]);
  const [, update] = useState(0);
  const publish = () => update(n => n + 1);
  const forget = (stays: (key: string) => boolean) => {
    for (const [key, group] of groups) {
      if (stays(key)) continue;
      for (const attempt of group.attempts.values()) { attempt.abort.abort(); attempt.clear?.(); }
      groups.delete(key);
    }
  };
  useLayoutEffect(() => () => forget(() => false), [groups]);
  return {
    said: (key: string, action = ""): Said => groups.get(key)?.attempts.get(action)?.said ?? {},
    latest(key: string): Said {
      const group = groups.get(key);
      return group?.attempts.get(group.latest)?.said ?? {};
    },
    forget,
    run(key: string, act: FileAct, done?: MessageKey, action = ""): void {
      const group = groups.get(key) ?? { latest: action, attempts: new Map<string, Attempt>() };
      const { attempts } = group;
      if (attempts.get(action)?.said.running) return;
      // Older operations may finish, but their results never speak after a newer press.
      for (const [slot, prior] of attempts) if (!prior.said.running) { prior.clear?.(); attempts.delete(slot); }
      const attempt: Attempt = { abort: new AbortController(), said: { running: true } };
      group.latest = action;
      groups.set(key, group);
      attempts.set(action, attempt); publish();
      const current = () => groups.get(key) === group && attempts.get(action) === attempt;
      const retire = () => {
        attempts.delete(action);
        if (!attempts.size) groups.delete(key);
        publish();
      };
      void act(attempt.abort.signal).catch((): MessageKey => "fileLink.unavailable").then(failed => {
        if (!current()) return;
        if (group.latest !== action) { retire(); return; }
        if (failed) attempt.said = { failed };
        else if (done) {
          attempt.said = { done };
          attempt.clear = scheduler.timeout(() => { if (current()) retire(); }, 1500);
        } else { retire(); return; }
        publish();
      });
    },
  };
}

export type FileAttempts = ReturnType<typeof useFileAttempts>;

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
