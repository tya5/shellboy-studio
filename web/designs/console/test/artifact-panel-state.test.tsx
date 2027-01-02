// @vitest-environment happy-dom
import { computed, signal } from "@preact/signals-core";
import type { OwnerState } from "../../../data/src/protocol";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { domPublication } from "../../../test-support/dom-publication";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { translator } from "../../../ui-core/src/i18n";
import { artifactAction, ArtifactDetail, ArtifactDetailView, type ArtifactDetailViewState } from "../screens/ArtifactPanel";
import { buttonAccessibleName } from "./fixtures/accessible-name";
import { ConnectionStatus } from "../system/connection-status";
import { artifactPage, artifactReadIn, selectedArtifactVersion, shownArtifactVersion, transitionArtifactRead as step, transitionArtifactVersion as stepVersion, type ArtifactRead } from "../screens/artifact-panel-state";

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

it("shows the accepted version until the selected one's own reply, for its owner and its artifact", () => {
  const latest = version("/work/latest.md", "text/markdown", 3);
  const draft = version("/work/draft.md", "text/markdown", 1), second = version("/work/second.md", "text/markdown", 2);
  const page = artifactPage(facts(latest).cut.header!);
  type State = Parameters<typeof shownArtifactVersion>[0];
  const shown = (state: State, owner = "core") => shownArtifactVersion(state, owner, latest)?.uri;
  const select = (state: State, number: number | undefined) => stepVersion(state, page, { type: "select", version: number });
  const ask = (state: State) => { const request = { scope: page }; return { request, state: stepVersion(state, page, { type: "request", request }) }; };
  const one = ask(select({ page }, 1));
  expect(shown(one.state), "nothing is accepted yet").toBe(latest.uri);
  const accepted = stepVersion(one.state, page, { type: "result", request: one.request, owner: "core", value: draft });
  expect([shown(accepted), selectedArtifactVersion(accepted)]).toEqual([draft.uri, 1]);
  // Another owner's arrival retires it: the page's actions would go to that one. Its own reply shows the version again.
  expect(shown(accepted, "next core")).toBeUndefined();
  const again = ask(accepted);
  expect(shown(stepVersion(again.state, page, { type: "result", request: again.request, owner: "next core", value: draft }), "next core")).toBe(draft.uri);
  const two = ask(select(accepted, 2));
  expect([shown(two.state), selectedArtifactVersion(two.state)]).toEqual([draft.uri, 2]);
  expect(shown(stepVersion(two.state, page, { type: "result", request: one.request, owner: "core", value: draft })), "a late reply is none of this selection").toBe(draft.uri);
  expect(shown(stepVersion(two.state, page, { type: "result", request: two.request, owner: "core", value: second }))).toBe(second.uri);
  const refused = stepVersion(two.state, page, { type: "result", request: two.request, owner: "core", value: "refused" });
  expect(shown(refused)).toBeUndefined();
  expect(shown(ask(refused).state), "asking again is no state to show").toBeUndefined();
  expect(shown(select(refused, 1)), "the accepted one is there still").toBe(draft.uri);
  expect(shown(select(accepted, undefined))).toBe(latest.uri);
  expect(stepVersion(accepted, "another artifact", { type: "select", version: undefined }).accepted).toBeUndefined();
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

it.each(["i1", "i2"])("qualifies the artifact handoff after a held HEAD when the current owner is %s", async instance => {
  const capabilities = ["artifact.list.page"];
  const headUrl = "/artifact-file/i1/epoch-1/lead/report/2?save";
  let finish!: (response: Response) => void;
  const current = signal<OwnerState>();
  let handoff!: (url: string) => void;
  const given = new Promise<string>(resolve => { handoff = resolve; });
  const download = vi.fn((url: string) => handoff(url));
  let asked!: () => void;
  const head = new Promise<void>(resolve => { asked = resolve; });
  const { model, data, t: wire } = await fixtureModel({ route: "conversation", threadId: "lead", lang: "en",
    capabilities, operationEpoch: "epoch-1", pathBrowse: "available", ownerResponds: () => true,
    configureData(data) {
      if (instance === "i1") return;
      // Keep the originating artifact mounted while the live bridge address changes.
      const owner = data.owner;
      Object.defineProperty(data, "owner", { value: computed(() => current.value ?? owner.value) });
    },
    pageFiles: { download, request: (url, init) => {
      expect([url, init?.method]).toEqual([headUrl, "HEAD"]);
      const response = new Promise<Response>(resolve => { finish = resolve; });
      asked();
      return response;
    } },
  });
  const latest = version("/work/report.pdf", "application/pdf");
  const host = document.body.appendChild(document.createElement("div"));
  const shown = domPublication(host, () => !!named(host, t("artifact.download")));
  let closeHistory: (() => void) | undefined;
  try {
    const header = wire.request("artifact.get", call => (call.args as { artifact_id: string }).artifact_id === "report");
    act(() => {
      closeHistory = model.artifacts.observeHistory(data.threadContext("lead"), "report");
      render(<ArtifactDetail model={model} />, host);
    });
    wire.ok((await header).id, { ...facts(latest).cut.header, versions: { items: [] } });
    await shown.promise;
    act(() => named(host, t("artifact.download")).click());
    await head;
    const owner = { state: "connected", info: { instance_id: instance, operation_epoch: "epoch-2", protocol_version: 97, capabilities } } satisfies OwnerState;
    const refused = domPublication(host, () => [...host.querySelectorAll('[role="alert"]')].some(el => el.textContent === t("fileLink.unavailable")));
    try {
      act(() => {
        if (instance === "i1") wire.push({ t: "owner", event: "connected", owner });
        else current.value = owner;
      });
      finish(new Response(null));
      if (instance === "i1") expect(await given).toBe("/artifact-file/i1/epoch-2/lead/report/2?save");
      else {
        expect(await Promise.race([refused.promise.then(() => "refused"), given])).toBe("refused");
        expect(download).not.toHaveBeenCalled();
      }
    } finally { refused.dispose(); }
  } finally { shown.dispose(); render(null, host); closeHistory?.(); host.remove(); model.dispose(); data.stop(); }
});
