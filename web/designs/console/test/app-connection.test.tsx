// @vitest-environment happy-dom
import { scopeOf } from "./fixtures/screen-data";
import { render } from "../../../test/mounted-render";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { LauncherState, StartupStage } from "../../../data/src/protocol";
import type { StartupProgressRecord } from "../../../data/src/startup-progress";
import { manualScheduler } from "../../../test-support/manual-scheduler";
import { translator } from "../../../ui-core/src/i18n";
import { AppConnectionFooter, AppStartupChrome } from "../screens/AppConnection";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { isDatabaseStage, projectAppConnection, runQuit, transitionAppConnection, type AppConnectionFacts, type AppConnectionState } from "../screens/app-connection-state";
import type { CallReply } from "../../../data/src/link";
import { OverlayHost } from "../system/components/OverlayHost";
import { StartupTroubleshooting } from "../screens/StartupTroubleshooting";

const t = translator("en");
const initial: AppConnectionState = { wasConnected: false };
const desktop: AppConnectionFacts = { connection: "ownerDown", managedDesktop: true, launcher: null, owner: scopeOf({ state: "unreachable" }) };
const starting: LauncherState = { phase: "starting", instance_id: null, ready_at_ms: null, automatic_restart_available: false, restarted_after: null, failure: null };
const el = document.createElement("div");
function drawStartup(facts: AppConnectionFacts, stage?: StartupStage, record: StartupProgressRecord | null = null, scheduler?: ReturnType<typeof manualScheduler>["scheduler"]) {
  const view = projectAppConnection(initial, facts);
  act(() => render(view.startup ? <AppStartupChrome view={view} t={t} stage={stage} record={record} onQuit={() => {}}
    trouble={view.startup.kind === "trouble" ? <StartupTroubleshooting key={view.startup.launcher.phase} state={view.startup.launcher} t={t} onRetry={() => true} /> : undefined} /> : <main data-normal />, el, scheduler));
}
afterEach(() => { act(() => render(null, el)); el.remove(); vi.restoreAllMocks(); });

it("renders connection states from typed facts and gives the launcher refusal precedence", () => {
  let state = initial;
  const draw = (facts: AppConnectionFacts) => {
    state = transitionAppConnection(state, { type: "connection", connection: facts.connection }).state;
    const view = projectAppConnection(state, facts);
    act(() => render(<AppConnectionFooter view={view} t={t} />, el));
    return view;
  };
  const facts = { ...desktop, managedDesktop: false };
  for (const [connection, status] of [["connecting", "connecting"], ["connected", "connected"], ["connecting", "reconnecting"], ["ownerDown", "disconnected"]] as const) {
    draw({ ...facts, connection });
    expect(el.querySelector("footer")?.textContent).toContain(t(`conn.${status}`));
  }
  expect(el.querySelector("a")?.textContent).toBe(t("setup.openConnection"));
  const refusal = { message: "Launcher refused", client_protocol_version: 85, owner_protocol_version: 88, owner_version: null, hint: "Launcher guidance" };
  const mismatch: AppConnectionFacts = { ...desktop, launcher: { ...starting, phase: "failed", failure: { kind: "protocol_mismatch", message: refusal } },
    owner: scopeOf({ state: "protocol_refused", refusal: { ...refusal, message: "Observer refused", owner_protocol_version: 90, hint: "Observer guidance" } }) };
  draw(mismatch);
  expect(el.querySelector("a")?.textContent).toBe(t("conn.releaseNotes"));
  expect(el.textContent).toContain(t("desktop.failure.protocol_mismatch"));
  expect(el.textContent).toContain(`${t("conn.ownerProtocol")}: 88`);
  expect(el.textContent).not.toContain(`${t("conn.ownerProtocol")}: 90`);
  expect(el.textContent).not.toContain(refusal.message);
  expect(el.textContent).not.toContain(refusal.hint);
  expect(el.textContent).not.toContain("Observer guidance");
  drawStartup(mismatch);
  const main = el.querySelector("main.startup-troubleshooting");
  expect(main?.textContent).toContain(refusal.message);
  expect(main?.textContent).toContain(refusal.hint);
  expect(main?.textContent).toContain(`${t("conn.ownerProtocol")}: 88`);
  expect(main?.textContent).not.toContain("Observer refused");
  expect(main?.textContent).not.toContain("Observer guidance");
  draw({ ...mismatch, launcher: { ...starting, phase: "failed", failure: { kind: "owner_failure", message: "Core exited" } } });
  expect(el.querySelector("a")?.textContent).toBe(t("setup.openConnection"));
  draw({ ...mismatch, connection: "connected" });
  expect(el.textContent).toContain(t("conn.connected"));
  expect(el.querySelector("a")).toBeNull();
});

it("keeps one phone connection trigger and discloses existing guidance only on demand", () => {
  document.body.append(el);
  const draw = (connection: AppConnectionFacts["connection"]) => act(() => render(
    <OverlayHost><AppConnectionFooter phone view={projectAppConnection({ wasConnected: true }, { ...desktop, connection })} t={t} /></OverlayHost>, el));
  draw("connected");
  const footer = el.querySelector("footer")!;
  const trigger = footer.querySelector("button")!;
  expect(trigger.textContent).toBe(t("conn.connected"));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  draw("ownerDown");
  expect(footer.querySelector("button")).toBe(trigger);
  expect(trigger.textContent).toBe(t("conn.disconnected"));
  expect(el.textContent).not.toContain(t("conn.guidance.disconnected"));
  act(() => trigger.click());
  const content = document.getElementById(trigger.getAttribute("aria-controls")!)!;
  expect(footer.contains(content)).toBe(false);
  expect(content.textContent).toContain(t("conn.guidance.disconnected"));
  const link = content.querySelector("a")!;
  expect(link.textContent).toBe(t("setup.openConnection"));
  expect(link.getAttribute("href")).toBe("#/setup");
  expect(document.activeElement).toBe(link);
  draw("connected");
  expect(content.querySelector("a")).toBe(link);
  expect(content.textContent).toContain(t("conn.live"));
  expect(document.activeElement).toBe(link);
  act(() => { link.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(content.isConnected).toBe(false);
  expect(document.activeElement).toBe(trigger);
});

it.each(["token", "signedOut"] as const)("says only that there is no connection while the view holds the %s prompt, at both widths (#762)", connection => {
  document.body.append(el);
  const draw = (phone: boolean, band = {}, state: AppConnectionFacts["connection"] = connection) => act(() => render(
    <OverlayHost><AppConnectionFooter key={String(phone)} phone={phone} view={projectAppConnection({ wasConnected: true }, { ...desktop, connection: state })} t={t} band={band} /></OverlayHost>, el));
  const footer = () => el.querySelector("footer")!;
  for (const phone of [false, true]) {
    draw(phone);
    expect(footer().textContent).toBe(t("conn.disconnected"));
    expect(footer().querySelector("a, button")).toBeNull();
  }
  // The open sheet loses its advice with the state that gave it.
  draw(true, {}, "ownerDown");
  act(() => footer().querySelector("button")!.click());
  expect(document.querySelector(".status-phone-details")).not.toBeNull();
  draw(true);
  expect(document.querySelector(".status-phone-details")).toBeNull();
  // A band fact can still be read in full.
  draw(true, { fact: { kind: "error", text: "Fixture failure" } });
  act(() => footer().querySelector("button")!.click());
  expect(document.querySelector(".status-phone-details")!.textContent).toBe("Fixture failure");
});

it("keeps startup progress until connected and reserves troubleshooting for startup failure", () => {
  drawStartup({ ...desktop, launcher: starting });
  const progress = el.querySelector('.startup-progress [role="status"]');
  expect(progress).not.toBeNull();
  expect(el.querySelector(".brand")).not.toBeNull();
  const before = progress?.textContent;
  drawStartup({ ...desktop, launcher: starting }, "database_migration");
  expect(el.querySelector('.startup-progress [role="status"]')).toBe(progress);
  expect(progress?.textContent).not.toBe(before);
  drawStartup({ ...desktop, launcher: starting, connection: "connected" });
  expect(el.querySelector("[data-normal]")).not.toBeNull();
  drawStartup({ ...desktop, launcher: { ...starting, phase: "exited" } });
  expect(el.querySelector("[data-normal]")).not.toBeNull();
  for (const [phase, kind] of [["failed", "owner_failure"], ["exited", "exited_before_ready"]] as const) {
    drawStartup({ ...desktop, launcher: { ...starting, phase, failure: { kind, message: "Fixture exit" } } });
    expect(el.querySelector(".startup-progress")).toBeNull();
    expect(el.querySelector(".startup-troubleshooting button")?.textContent).toContain(t("desktop.failure.retry"));
  }
});

const accepted: CallReply = { ok: true, response: { ok: true, operation_id: "gateway", protocol_version: 0, result: { accepted: true } } };
function quitHarness(stage: () => StartupStage | null) {
  let state: AppConnectionState = { wasConnected: false };
  const effects: string[] = [];
  let answer: (reply: CallReply) => void = () => {};
  const link = { studioExit: () => { effects.push("exit"); return new Promise<CallReply>(resolve => { answer = resolve; }); }, stop: () => { effects.push(`stop:${state.quit?.phase}`); } };
  const draw = () => render(<AppStartupChrome view={projectAppConnection(state, { ...desktop, launcher: starting })} t={t} record={null}
    onQuit={() => runQuit(link, () => state, next => { state = next; draw(); }, () => isDatabaseStage(stage()))} />, el);
  act(draw);
  const quit = () => el.querySelector<HTMLButtonElement>(".startup-progress button");
  return { effects, quit, state: () => state, press: () => act(() => quit()!.click()), answer: (reply: CallReply) => act(async () => { answer(reply); }) };
}

it("keeps startup and Quit when the bridge cannot be asked, refuses, or its answer is lost", async () => {
  const quit = quitHarness(() => null);
  quit.press();
  expect(quit.quit()!.disabled).toBe(true);
  expect(quit.effects).toEqual(["exit"]);
  await quit.answer({ ok: false, error: { kind: "not_connected", diagnosticText: "not connected to Studio" } });
  expect(quit.quit()!.disabled).toBe(false);
  expect(el.textContent).toContain(t("launcher.exitNotSent"));
  quit.press();
  await quit.answer({ ok: false, error: { kind: "bridge", code: "not_allowed", diagnosticText: "Quitting Studio requires the desktop launcher" } });
  expect(el.textContent).toContain("Couldn't quit Studio.");
  expect(el.textContent).not.toContain(t("launcher.quitDone"));
  quit.press();
  await quit.answer({ ok: false, error: { kind: "unconfirmed", diagnosticText: "The reply was lost" } });
  expect(quit.state().quit).toBeUndefined();
  expect(el.textContent).not.toContain(t("launcher.exitNotSent"));
  expect(el.textContent).not.toContain(t("launcher.quitDone"));
  expect(el.querySelector(".startup-progress")).not.toBeNull();
  expect(quit.effects).toEqual(["exit", "exit", "exit"]);
});

it("publishes the accepted Quit before stopping Link and ends with the quit line only", async () => {
  const quit = quitHarness(() => "owner_lock");
  quit.press();
  await quit.answer(accepted);
  expect(quit.effects).toEqual(["exit", "stop:quit"]);
  expect([...el.querySelectorAll("main.startup-troubleshooting [role=status]")].map(node => node.textContent)).toEqual([t("launcher.quitDone")]);
  expect(el.querySelector(".startup-progress")).toBeNull();
});

it("adds the database line as a second line only while a startup database stage runs", async () => {
  const quit = quitHarness(() => "database_quick_check");
  quit.press();
  await quit.answer(accepted);
  expect([...el.querySelectorAll("main.startup-troubleshooting [role=status]")].map(node => node.textContent)).toEqual([t("launcher.quitDone"), t("launcher.exitDeferred")]);
});

it("updates startup ages every second and cancels the next update when startup exits", () => {
  const start = 1_800_000_000_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  const manual = manualScheduler();
  const facts = { ...desktop, launcher: starting };
  const record: StartupProgressRecord = {
    version: 1, instance_id: "d6bc1f07-553b-4123-a67a-d61b43bf2ffc",
    stage: "database_quick_check", stage_started_at_ms: start - 24000, last_progress_at_ms: start - 2000,
    interruption: "restart_read_only_check", work: { unit: "cache_misses", done: 1840 },
  };
  const ages = (elapsed: number, last: number) => {
    expect(el.querySelector(".startup-plan time")?.textContent).toBe(t("startup.plan.fresh", { seconds: last }));
    expect(el.textContent).toContain(t("startup.plan.elapsed", { seconds: elapsed }));
  };

  drawStartup(facts, "database", record, manual.scheduler);
  ages(24, 2);
  expect(manual.pendingTimeouts).toBe(1);
  clock.mockReturnValue(start + 999);
  act(() => manual.advance(999));
  ages(24, 2);
  clock.mockReturnValue(start + 1000);
  act(() => manual.advance(1));
  ages(25, 3);
  expect(manual.pendingTimeouts).toBe(1);

  drawStartup({ ...facts, connection: "connected" }, "database", record, manual.scheduler);
  expect(el.querySelector("[data-normal]")).not.toBeNull();
  expect(el.querySelector(".startup-plan")).toBeNull();
  expect(manual.pendingTimeouts).toBe(0);
  clock.mockClear().mockReturnValue(start + 2000);
  act(() => manual.advance(1000));
  expect(clock).not.toHaveBeenCalled();
  expect(manual.pendingTimeouts).toBe(0);
});

it("renders Core startup activity and qualified estimates independently of the legacy stage", () => {
  const now = 1_800_000_000_000;
  vi.spyOn(Date, "now").mockReturnValue(now);
  document.body.appendChild(el);
  drawStartup({ ...desktop, launcher: starting });
  const record = { version: 1 as const, instance_id: "d6bc1f07-553b-4123-a67a-d61b43bf2ffc", stage_started_at_ms: now - 24000, last_progress_at_ms: now - 2000, interruption: "retry" };
  const push = (progress: StartupProgressRecord | null) => drawStartup({ ...desktop, launcher: starting }, "database", progress);
  const show = (stage: string, fields: Omit<Partial<StartupProgressRecord>, "stage">) => {
    push({ ...record, ...fields, stage });
    return el.querySelector('[aria-current="step"], .startup-other-step')!;
  };
  const row = (label: string) => [...el.querySelectorAll(".startup-plan li")]
    .find(item => item.querySelector(".startup-step-label")?.textContent === label);
  const meter = () => el.querySelector<HTMLProgressElement>(".startup-plan progress");
  const quit = el.querySelector<HTMLButtonElement>(".startup-progress button")!;
  quit.focus();
  const unplaced = (detail: Element, label: string) => {
    expect(el.querySelector('li[aria-current="step"]')).toBeNull();
    expect(detail.querySelector('[role="status"]')?.textContent).toBe(label);
  };
  const check = { interruption: "restart_read_only_check", work: { unit: "cache_misses", done: 1840 } } as const;
  expect(show("configuration", { interruption: "retry" })).toBe(row(t("startup.plan.preparing")));
  expect(show("database", { interruption: "retry" })).toBe(row(t("startup.plan.opening")));
  expect(quit.ownerDocument.activeElement).toBe(quit);
  const first = show("database_quick_check", check);
  unplaced(first, t("startup.plan.checking"));
  expect(first.querySelector("data")?.value).toBe("1840");
  expect(first.querySelector("time")?.dateTime).toBe("PT2S");
  expect(meter()).toBeNull();
  const advancing = show("database_quick_check", { ...check, last_progress_at_ms: now - 1000, work: { ...check.work, done: 1860 }, estimate_source: "last_check", estimated_remaining_ms: 24000 });
  expect(advancing.querySelector("data")?.value).toBe("1860");
  expect(advancing.querySelector("time")?.dateTime).toBe("PT1S");
  expect(advancing.querySelector('time[datetime="PT24S"]')).not.toBeNull();
  expect(meter()).toBeNull();
  show("database_quick_check", { ...check, estimated_fraction_done: .46, estimate_source: "last_check" });
  expect(meter()?.value).toBe(.46);
  unplaced(show("database_pragmas", { interruption: "reapply_pragmas" }), t("startup.plan.pragmas"));
  const migration = show("database_migration", { interruption: "resume_committed_migrations", migration: { version: 85, current: 2, total: 4 }, estimated_fraction_done: .25, previous_migration_ms: 19000 });
  expect(migration).toBe(row(t("startup.plan.updating")));
  expect(migration.querySelector(".startup-step-state")?.textContent).toBe(t("startup.plan.current"));
  expect(migration.querySelector("data")?.value).toBe("1");
  expect(meter()?.value).toBe(.25);
  expect(meter()?.getAttribute("aria-label")).toBe(t("startup.plan.migrationMeter"));
  unplaced(show("database_validate", { interruption: "retry" }), t("startup.plan.validating"));
  unplaced(show("database_quick_check", check), t("startup.plan.checking"));
  expect(show("database_foreign_keys", check)).toBe(row(t("startup.plan.after")));
  const settlement = show("interrupted_work", { interruption: "roll_back_settlement", settlement: { unit: "staged_capture_threads", done: 6, total: 10 }, estimated_fraction_done: .6, estimated_remaining_ms: 12000 });
  expect(settlement).toBe(row(t("startup.plan.settling")));
  expect(settlement.querySelector("data")?.value).toBe("6");
  expect(settlement.querySelector('time[datetime="PT12S"]')?.textContent).toBe(t("startup.plan.captureEta", { seconds: 12 }));
  expect(meter()?.value).toBe(.6);
  expect(meter()?.getAttribute("aria-label")).toBe(t("startup.plan.captureMeter"));
  expect(show("endpoint", { interruption: "retry" })).toBe(row(t("startup.plan.services")));
  const other = show("future_internal_stage", { interruption: "future_interruption" });
  expect(other.querySelector('[role="status"]')?.textContent).toBe(t("startup.plan.other"));
  expect(el.textContent).not.toContain("future_internal_stage");
  expect(meter()).toBeNull();
  push(null);
  expect(el.querySelector(".startup-plan")).toBeNull();
  expect(quit.ownerDocument.activeElement).toBe(quit);
});

it("shows the band slot's text only on phone and keeps its actions in the status popover (Studio 552)", () => {
  document.body.append(el);
  const dismiss = vi.fn();
  act(() => render(<OverlayHost><AppConnectionFooter phone view={projectAppConnection({ wasConnected: true }, { ...desktop, connection: "connected" })} t={t}
    band={{ fact: { kind: "release", version: "v9.9.9" }, dismiss }} /></OverlayHost>, el));
  const footer = el.querySelector("footer")!;
  const slot = footer.querySelector<HTMLElement>("[data-band-notice]")!;
  expect(slot.dataset.bandNotice).toBe("release");
  expect(slot.textContent).toBe(t("studio.updates.available", { version: "v9.9.9" }));
  expect(slot.querySelector("a, button")).toBeNull();
  act(() => footer.querySelector<HTMLButtonElement>(".status-phone-trigger")!.click());
  const details = document.querySelector(".status-phone-details")!;
  expect(details.querySelector("a[href$='/releases/tag/v9.9.9']")).not.toBeNull();
  act(() => details.querySelector<HTMLButtonElement>(`button[aria-label="${t("studio.updates.dismiss")}"]`)!.click());
  expect(dismiss).toHaveBeenCalledOnce();
});

it("makes the whole phone band one target, and the popover's failure line has the failure tone (Studio 635)", () => {
  document.body.append(el);
  act(() => render(<OverlayHost><AppConnectionFooter phone view={projectAppConnection({ wasConnected: true }, { ...desktop, connection: "connected" })} t={t}
    band={{ fact: { kind: "error", text: "Fixture failure with a long reason" }, dismiss: vi.fn() }} /></OverlayHost>, el));
  const footer = el.querySelector("footer")!;
  const alert = footer.querySelector<HTMLElement>('[data-band-notice] [role="alert"]')!;
  expect(alert.closest("button")).toBeNull();
  const trigger = footer.querySelector<HTMLButtonElement>(".status-phone-trigger")!;
  expect(buttonAccessibleName(trigger)).toBe(t("conn.connected"));
  act(() => trigger.click());
  const details = document.querySelector(".status-phone-details")!;
  const line = [...details.querySelectorAll<HTMLElement>("span")].find(span => span.textContent === "Fixture failure with a long reason")!;
  expect(line.dataset.tone).toBe("bad");
});
