// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { artifactAction, ArtifactDetailView, type ArtifactDetailViewState } from "../screens/ArtifactPanel";
import { ConnectionStatus } from "../system/connection-status";
import { artifactReadIn, selectedArtifactVersion, transitionArtifactRead as step, transitionArtifactVersion as stepVersion, type ArtifactRead } from "../screens/artifact-panel-state";

const t = translator("en");
const at = "2026-11-21T00:00:00Z";
const version = (uri: string, mime: string | null, number = 2) => ({ version: number, title: "Report", uri, mime, created_at: at });
function facts(latest: ReturnType<typeof version>): ArtifactDetailViewState {
  return { t, lang: "en", cut: { loading: false, header: { artifact_id: "report", thread_id: "lead", latest, created_at: at, updated_at: at },
    items: [{ version: 1, created_at: at }] }, selection: undefined, version: latest, action: artifactAction(latest, true),
    platform: undefined, revealStatus: undefined, preview: undefined, failed: false, openFailed: false, disconnected: false };
}

it.each([
  ["shellboy-app:/work/board", null, true], ["/work/report.html", "text/html", true],
  ["https://example.invalid/report.html", "text/html", false], ["/work/note.md", "text/markdown", false],
] as const)("routes artifact %s to Apps only when appropriate", (uri, mime, app) => {
  const host = document.createElement("div");
  try {
    act(() => render(<ArtifactDetailView view={facts(version(uri, mime))} onIntent={() => {}} />, host));
    expect(host.querySelector('a[href^="#/apps/"]')?.getAttribute("href") ?? null).toBe(app ? "#/apps/report" : null);
  } finally { render(null, host); }
});

it("renders the exact selected URI and preview, and emits version, latest and reveal intents", () => {
  const host = document.createElement("div");
  const latest = version("/work/latest.md", "text/markdown");
  const selected = version("/work/draft.md", "text/markdown", 1);
  const onIntent = vi.fn();
  const view = { ...facts(latest), platform: "finder" as const };
  try {
    act(() => render(<ArtifactDetailView view={view} onIntent={onIntent} />, host));
    const versionRow = () => host.querySelector<HTMLElement>('[data-panel-row-id="report:v1"]')!;
    expect(versionRow().querySelector("button")?.getAttribute("aria-pressed")).toBe("false");
    expect(versionRow().querySelector("[data-section-slot=value] time")?.getAttribute("datetime")).toBe(at);
    expect(versionRow().querySelector(".panel-list-choice")).not.toBeNull();
    act(() => versionRow().querySelector("button")!.click());
    expect(onIntent).toHaveBeenLastCalledWith({ type: "select", version: 1 });
    act(() => render(<ArtifactDetailView view={{ ...view, selection: 1, version: selected, action: artifactAction(selected, true),
      preview: { kind: "text", value: "Earlier report" }, revealStatus: "revealed" }} onIntent={onIntent} />, host));
    // The versions list is a single-choice list: the chosen version is pressed and checked, with no disclosure chevron.
    expect(versionRow().querySelector("button")?.getAttribute("aria-pressed")).toBe("true");
    expect(versionRow().querySelector(".panel-list-choice svg")).not.toBeNull();
    expect(versionRow().querySelector(".panel-list-chevron")).toBeNull();
    const uri = [...host.querySelectorAll("[data-row-family=property] dt")].find(label => label.textContent === "URI");
    expect(uri?.nextElementSibling?.textContent).toContain(selected.uri);
    expect(uri?.nextElementSibling?.querySelector("button")?.getAttribute("aria-label")).toBe(t("artifact.copyPath"));
    expect(host.querySelector(".artifact-preview")?.textContent).toContain("Earlier report");
    expect(host.querySelector("[data-artifact-reveal-status]")?.textContent).toBe(t("artifact.reveal.revealed"));
    act(() => host.querySelector<HTMLButtonElement>(`button[aria-label="${t("artifact.reveal.finder")}"]`)?.click());
    expect(onIntent).toHaveBeenLastCalledWith({ type: "reveal" });
    act(() => [...host.querySelectorAll<HTMLButtonElement>("[data-section-slot=action-lane] button")].find(node => node.textContent === t("artifact.latest"))?.click());
    expect(onIntent).toHaveBeenLastCalledWith({ type: "select", version: undefined });
  } finally { render(null, host); }
});

it("rejects superseded results and clears, and hides a published result outside its scope", () => {
  const original = { scope: {} };
  const newer = { scope: {} };
  const a = step<string>(undefined, { type: "request", request: original });
  const first = step(a, { type: "result", request: original, value: "old" });
  expect(artifactReadIn(first, newer.scope)).toBeUndefined();
  const b: ArtifactRead<string> = step(first, { type: "request", request: newer });
  const stale = step(step(b, { type: "result", request: original, value: "late" }), { type: "clear", request: original });
  expect(artifactReadIn(stale, newer.scope)?.result).toBeUndefined();
  const refused = step(stale, { type: "result", request: newer, value: "unavailable" });
  expect(artifactReadIn(refused, newer.scope)?.result).toBe("unavailable");
  expect(step(refused, { type: "clear", request: newer })).toBeUndefined();
});

it("accepts only the selected version for the exact Thread and artifact, and returns to latest on intent", () => {
  const latest = version("/work/latest.md", "text/markdown");
  const draft = version("/work/draft.md", "text/markdown", 1);
  const row = facts(latest).cut.header!;
  const pick = stepVersion({}, { type: "select", version: 1 });
  const request = { scope: {} };
  const pending = stepVersion(pick, { type: "request", request });
  const reply = { artifact_id: row.artifact_id, thread_id: row.thread_id, version: draft, created_at: at, updated_at: at };
  const other = stepVersion(pending, { type: "result", request, value: { ...reply, thread_id: "other" } });
  expect(selectedArtifactVersion(other, request.scope, row)).toBeUndefined();
  const exact = stepVersion(pending, { type: "result", request, value: reply });
  expect(selectedArtifactVersion(exact, request.scope, row)?.uri).toBe(draft.uri);
  const reset = stepVersion(exact, { type: "select", version: undefined });
  expect(selectedArtifactVersion(stepVersion(reset, { type: "result", request, value: reply }), request.scope, row)?.uri).toBe(latest.uri);
});

it("keeps a desktop PDF's Open in place while the connection is lost, blocked by the status bar (Studio issue 603)", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const status = host.appendChild(document.createElement("span"));
  status.id = "connection-status";
  const onIntent = vi.fn();
  const open = () => [...host.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === t("artifact.open"))!;
  const show = (disconnected: boolean) => act(() => render(<ConnectionStatus.Provider value="connection-status">
    <ArtifactDetailView view={{ ...facts(version("/work/report.pdf", "application/pdf")), disconnected }} onIntent={onIntent} />
  </ConnectionStatus.Provider>, host));
  try {
    show(false);
    expect(open().getAttribute("aria-disabled")).toBeNull();
    show(true);
    expect([open().disabled, open().getAttribute("aria-disabled"), open().getAttribute("aria-describedby")?.split(" ")])
      .toEqual([false, "true", expect.arrayContaining(["connection-status"])]);
    act(() => open().click());
    expect(onIntent).not.toHaveBeenCalled();
  } finally { render(null, host); host.remove(); }
});
