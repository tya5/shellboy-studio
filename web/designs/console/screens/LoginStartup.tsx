import { refusalWords } from "../../../ui-core/src/refusal-words";
import { useContext, useEffect, useId, useRef, useState } from "preact/hooks";
import type { MessageKey, Translate } from "../../../ui-core/src/i18n";
import { AppQuit } from "./AppConnection";
import { Button } from "../system/components/Button";
import { Notice } from "../system/components/Notice";
import { WorkSheet } from "../system/components/WorkSheet";
import { blocked, ConnectionStatus, control, LOST_CONNECTION, type Block } from "../system/connection-status";
import { Section } from "../system/section/Section";

const details = {
  on: "studio.startup.on", off: "studio.startup.off", approval: "studio.startup.approval",
  unknown: "studio.startup.unknown", unavailable: "studio.startup.unavailable",
  no_desktop_launcher: "studio.startup.noLauncher",
} as const satisfies Record<string, MessageKey>;
type Status = keyof typeof details;
type Readback = { state: Status; refused: boolean };

async function readOS(signal: AbortSignal, enabled?: boolean): Promise<Readback> {
  try {
    const response = await fetch("/login-startup", enabled === undefined ? { signal } : {
      signal, method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }),
    });
    if (enabled === undefined && response.status === 404) return { state: "unavailable", refused: false };
    if (response.ok) {
      const body = await response.json();
      if (typeof body?.state === "string" && Object.hasOwn(details, body.state) && typeof body.refused === "boolean") {
        return { state: body.state, refused: body.refused };
      }
    }
  } catch { /* A failed read is not evidence for Off. */ }
  return { state: "unknown", refused: enabled !== undefined };
}

export function LoginStartup({ t, desktop, linkOpen }: { t: Translate; desktop?: boolean; linkOpen?: boolean }) {
  const appQuit = useContext(AppQuit);
  const connectionStatus = useContext(ConnectionStatus);
  const [confirmExit, setConfirmExit] = useState(false);
  const exitOpener = useRef<HTMLButtonElement>(null);
  const quit = desktop ? appQuit : undefined;
  const exitBlock = blocked(linkOpen ? undefined : LOST_CONNECTION, t);
  const openerBlock: Block | undefined = quit?.view.quitting ? { kind: "unavailable" } : exitBlock;
  const closeExit = () => setConfirmExit(false);
  const [result, show] = useState<Readback>();
  // What runs: the read of the system setting (on focus) or the person's own change of it.
  const [busy, pending] = useState<false | "read" | "change">("read");
  const current = useRef<AbortController>();
  const statusId = useId();

  async function refresh(enabled?: boolean) {
    if (current.current) return;
    const request = new AbortController();
    current.current = request;
    pending(enabled === undefined ? "read" : "change");
    const next = await readOS(request.signal, enabled);
    if (request.signal.aborted) return;
    current.current = undefined;
    show(next);
    pending(false);
  }

  useEffect(() => {
    const onFocus = () => { void refresh(); };
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      current.current?.abort();
      current.current = undefined;
    };
  }, []);

  const label = t("studio.startup.open");
  const state = result?.state;
  const known = state === "on" || state === "off" || state === "approval";
  const status = busy ? t("studio.startup.checking") : state === "on" ? t("studio.startup.enabled")
    : state === "off" ? t("studio.startup.notRegistered") : state ? t(details[state]) : undefined;
  const message = result?.refused && !busy ? `${t("studio.startup.refused")} ${status ?? ""}` : status;
  return <><Section t={t} subject="studio-startup" spec={{ title: t(quit ? "studio.startup.exitTitle" : "studio.startup.title"), state: "ready",
    actions: quit ? { items: [{ label: t("launcher.exit"), block: openerBlock, buttonRef: exitOpener, run: () => setConfirmExit(true) }] } : undefined, rows: [{
    family: "property", id: "startup", settingId: "studio.startup", label,
    value: known ? { kind: "boolean", on: state === "on" } : { kind: "missing" },
    help: { id: `${statusId}-hint`, text: t("studio.startup.hint") }, feedback: { id: statusId, kind: "status", message: message ?? "" },
    editor: known ? { kind: "switch", label, on: state === "on", describedBy: statusId,
      block: busy === "change" ? { kind: "running", words: t("studio.startup.checking") } : busy === "read" ? { kind: "reading" } : state === "approval" ? { kind: "unavailable" } : undefined, change: enabled => void refresh(enabled) } : undefined,
  }] }} />
    {quit?.view.problem && <Notice tone="bad">{"key" in quit.view.problem ? t(quit.view.problem.key) : refusalWords(t, "studio.quit", quit.view.problem.error)}</Notice>}
    {quit && confirmExit && <WorkSheet t={t} open role="alertdialog" dismissOnOutside={false} title={t("launcher.exit")}
      close={{ placement: "footer", focus: "initial", cancel: { label: t("core.cancel") } }} onClose={closeExit}
      getReturnFocusTarget={() => exitOpener.current} footerActions={<Button variant="warn" {...control(exitBlock, connectionStatus)} onClick={() => {
        closeExit();
        quit.quit();
      }}>{t("launcher.exit")}</Button>}>
      <p>{t("launcher.exitScope")}</p>
    </WorkSheet>}
  </>;
}
