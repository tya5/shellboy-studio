// @vitest-environment happy-dom
import { fixtureModel } from "../../../ui-core/test/fixture";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { artifactAction, ArtifactDetail, ArtifactDetailView, type ArtifactDetailViewState } from "../screens/ArtifactPanel";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { ConnectionStatus } from "../system/connection-status";
import { artifactPage, artifactReadIn, shownArtifactVersion, transitionArtifactRead as step, transitionArtifactVersion as stepVersion, type ArtifactRead } from "../screens/artifact-panel-state";

const t = translator("en");
const at = "2026-11-21T00:00:00Z";
const version = (uri: string, mime: string | null, number = 2) => ({ version: number, title: "Report", uri, mime, created_at: at });
function facts(latest: ReturnType<typeof version>): ArtifactDetailViewState {
  return { t, lang: "en", cut: { loading: false, header: { artifact_id: "report", thread_id: "lead", latest, created_at: at, updated_at: at },
    items: [{ version: 1, created_at: at }] }, selection: undefined, version: latest, action: artifactAction(latest, true),
    preview: undefined, failed: false, openFailed: false, disconnected: false };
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

const named = (root: ParentNode, name: string) => [...root.querySelectorAll("button")].find(button => buttonAccessibleName(button) === name)!;
const versionOne = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')]
  .find(button => buttonAccessibleName(button).startsWith("v1"))!;

it("renders the version date, URI and named Copy action", () => {
  const host = document.createElement("div");
  const latest = version("/work/latest.md", null);
  try {
    act(() => render(<ArtifactDetailView view={facts(latest)} onIntent={() => {}} />, host));
    expect(versionOne(host).querySelector("time")?.getAttribute("datetime")).toBe(at);
    expect(host.textContent).toContain(latest.uri);
    expect(named(host, t("artifact.copyPath"))).toBeDefined();
  } finally { render(null, host); }
});

it("shows the old URI after picking its version and the latest URI on return", async () => {
  const { model, t: transport, data } = await fixtureModel({ route: "conversation", threadId: "lead", lang: "en",
    capabilities: ["artifact.list.page"], ownerResponds: () => true });
  const latest = version("/work/latest.md", null);
  const draft = version("/work/draft.md", null, 1);
  const { latest: _, ...identity } = facts(latest).cut.header!;
  const host = document.body.appendChild(document.createElement("div"));
  const show = async (uri: string, action: () => void) => {
    const published = domPublication(host, () => !!host.textContent?.includes(uri));
    try {
      await act(async () => { action(); });
      await published.promise;
    } finally { published.dispose(); }
  };
  let closeHistory: (() => void) | undefined;
  try {
    const readVersion = (number?: number) => transport.request("artifact.get", call => {
      const args = call.args as { artifact_id?: string; version?: number };
      return args.artifact_id === identity.artifact_id && args.version === number;
    });
    const header = readVersion();
    await act(async () => {
      closeHistory = model.artifacts.observeHistory(data.threadContext("lead"), "report");
      render(<ArtifactDetail model={model} />, host);
    });
    const first = await header;
    await show(latest.uri, () => transport.ok(first.id, { ...identity, latest, versions: { items: [{ version: 1, created_at: at }] } }));
    const older = readVersion(1);
    act(() => versionOne(host).click());
    const selected = await older;
    await show(draft.uri, () => transport.ok(selected.id, { ...identity, version: draft }));
    expect(host.textContent).not.toContain(latest.uri);
    await show(latest.uri, () => named(host, t("artifact.latest")).click());
    expect(host.textContent).not.toContain(draft.uri);
  } finally { render(null, host); closeHistory?.(); host.remove(); model.dispose(); data.stop(); }
});

it("rejects superseded results, hides a result outside its scope, and keeps it while the same thing is asked for again", () => {
  const original = { scope: "old" };
  const newer = { scope: "new" };
  const first = step(step<string>(undefined, { type: "request", request: original }), { type: "result", request: original, value: "old" });
  expect(artifactReadIn(first, newer.scope)).toBeUndefined();
  const asked: ArtifactRead<string> = step(first, { type: "request", request: newer });
  const stale = step(asked, { type: "result", request: original, value: "late" });
  expect(artifactReadIn(stale, newer.scope)?.result).toBeUndefined();
  const refused = step(stale, { type: "result", request: newer, value: "unavailable" });
  const again = { scope: newer.scope };
  const waiting = step(refused, { type: "request", request: again });
  expect(artifactReadIn(waiting, newer.scope)?.result).toBe("unavailable");
  expect(artifactReadIn(step(waiting, { type: "result", request: again, value: "text" }), newer.scope)?.result).toBe("text");
});

it("shows the accepted version until the selected one's own reply, for the exact Thread and artifact", () => {
  const latest = version("/work/latest.md", "text/markdown", 3);
  const draft = version("/work/draft.md", "text/markdown", 1);
  const row = facts(latest).cut.header!;
  const page = artifactPage(row);
  const reply = (value: ReturnType<typeof version>) => ({ artifact_id: row.artifact_id, thread_id: row.thread_id, version: value, created_at: at, updated_at: at });
  const shown = (state: Parameters<typeof shownArtifactVersion>[0], scope: string, owner = "core") => shownArtifactVersion(state, owner, scope, row)?.uri;
  const one = { scope: "one" }, two = { scope: "two" };
  const pending = stepVersion(stepVersion({ page }, page, { type: "select", version: 1 }), page, { type: "request", request: one });
  expect(shown(pending, one.scope), "nothing is accepted yet").toBe(latest.uri);
  expect(shown(stepVersion(pending, page, { type: "result", request: one, owner: "core", value: { ...reply(draft), thread_id: "other" } }), one.scope)).toBe(latest.uri);
  const accepted = stepVersion(pending, page, { type: "result", request: one, owner: "core", value: reply(draft) });
  expect(shown(accepted, one.scope)).toBe(draft.uri);
  // Another owner's arrival retires it: the page's actions would go to that one. Its own reply shows the version again.
  const restarted = { scope: "one at the next owner" };
  expect(shown(accepted, restarted.scope, "next core")).toBeUndefined();
  const asked = stepVersion(accepted, page, { type: "request", request: restarted });
  expect(shown(stepVersion(asked, page, { type: "result", request: restarted, owner: "next core", value: reply(draft) }), restarted.scope, "next core")).toBe(draft.uri);
  const next = stepVersion(stepVersion(accepted, page, { type: "select", version: 2 }), page, { type: "request", request: two });
  expect(shown(next, two.scope)).toBe(draft.uri);
  expect(shown(stepVersion(next, page, { type: "result", request: two, owner: "core", value: "refused" }), two.scope)).toBeUndefined();
  const back = stepVersion(accepted, page, { type: "select", version: undefined });
  expect(shown(stepVersion(back, page, { type: "result", request: one, owner: "core", value: reply(draft) }), one.scope)).toBe(latest.uri);
  expect(shownArtifactVersion(accepted, "core", one.scope, { ...row, artifact_id: "other" })?.uri, "another artifact starts at its latest").toBe(latest.uri);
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
