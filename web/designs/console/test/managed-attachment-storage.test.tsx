// @vitest-environment happy-dom
import { qualifiedResource, type ReadState } from "../../../ui-core/src/insights";
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it } from "vitest";
import { translator } from "../../../ui-core/src";
import { fixtureModel } from "../../../ui-core/test/fixture";
import { readStorage, type StorageFacts } from "../../../ui-core/src/resources";
import { signalArrival } from "../../../test-support/signal-arrival";
import { StoragePane } from "../screens/Resources";
import { StorageCollectionReviewView } from "../screens/StorageActions";
import { StorageReviewSession, type Attempt } from "../screens/storage-review-state";

it("coalesces retention demand at the Storage read boundary before enabling collection", async () => {
  const f = await fixtureModel({ desktop: true, ownerResponds: call => call.command !== "storage.status" });
  const { model, t } = f;
  const host = document.body.appendChild(document.createElement("div"));
  const label = model.t.value;
  const button = (name: Parameters<typeof label>[0]) => [...host.querySelectorAll("button")].find(node => node.textContent === label(name));
  const status = () => t.request("storage.status", call => call.selected_instance === undefined);
  try {
    const initial = status();
    act(() => { model.navigate({ view: "analytics", section: "storage" }); render(<StoragePane model={model} />, host); });
    const first = await initial;
    const hint = { t: "changed", config_changed: false, thread_ids: [], list: false, retention_changed: true } as const;
    act(() => { t.push({ ...hint, thread_ids: [] }); t.push({ ...hint, thread_ids: [] }); });
    expect(t.calls("storage.status").filter(call => call.id !== first.id)).toEqual([]);
    const successor = status();
    await act(async () => { t.ok(first.id, { managed_bytes: 8192 }); await successor; });
    expect(model.insights.storage.peek().readAt).toBeUndefined();
    expect(button("storage.reclaimNow")).toBeUndefined();
    const current = await successor;
    const published = signalArrival(() => {
      const sample = model.insights.storage.value;
      return sample.readAt !== undefined && sample.value?.managedFileBytes === 4096 ? sample : undefined;
    });
    try { await act(async () => { t.ok(current.id, { managed_bytes: 4096 }); await published.promise; }); }
    finally { published.dispose(); }
    act(() => button("storage.cleanupManagedReview")!.click());
    expect(button("storage.reclaimNow")?.disabled).toBe(false);
    expect(host.textContent).toContain(label("storage.cleanupManagedReported", { amount: "4 KiB" }));
  } finally { act(() => render(null, host)); host.remove(); model.dispose(); f.data.stop(); }
});

it("keeps managed-image confirmation across a re-read, withholds it on a failed read or another owner, and settles only its exact attempt", () => {
  const host = document.body.appendChild(document.createElement("div"));
  const session = new StorageReviewSession(), owner = {}, t = translator("en");
  const attempts: Attempt[] = [];
  const port = { session, owner, t, available: true, qualifies: (read: ReadState<unknown>) => qualifiedResource(read) !== undefined, send: (attempt: Attempt) => { attempts.push(attempt); } };
  const publication = (bytes: number): ReadState<StorageFacts> => ({ loading: false, error: undefined, readAt: "2026-12-06T00:00:00Z", value: readStorage({ managed_bytes: bytes }) });
  const show = (sample: ReadState<StorageFacts>, shown = port) => act(() => render(<StorageCollectionReviewView port={shown} publication={sample} category="managed" />, host));
  const button = (name: string) => [...host.querySelectorAll("button")].find(node => node.textContent === name);
  try {
    show(publication(8192));
    const opener = button(t("storage.cleanupManagedReview"))!;
    act(() => opener.click());
    expect(host.textContent).toContain(t("storage.cleanupManagedUnknown"));
    const confirm = button(t("storage.reclaimNow"))!;
    act(() => confirm.focus());
    show({ ...publication(8192), loading: true });
    expect(button(t("storage.reclaimNow"))).toBe(confirm);
    show(publication(4096));
    expect(button(t("storage.reclaimNow"))).toBe(confirm);
    expect(document.activeElement).toBe(confirm);
    expect(host.textContent).not.toContain(t("storage.cleanupRawExpired"));
    show({ ...publication(4096), error: { kind: "invalid_response", message: "unreadable" } });
    expect(button(t("storage.reclaimNow"))).toBeUndefined();
    expect(host.textContent).toContain(t("storage.cleanupRawExpired"));
    show(publication(4096), { ...port, owner: {} });
    expect(button(t("storage.reclaimNow"))).toBeUndefined();
    show(publication(4096));
    act(() => { const again = button(t("storage.reclaimNow"))!; again.focus(); again.click(); });
    const [attempt] = attempts;
    expect(session.admitsSend(attempt!, { owner })).toBe(true);
    expect(session.admitsSend(attempt!, { owner: {} })).toBe(false);
    act(() => { session.accept({ type: "result", attempt: attempt!, owner, receipt: { ok: true, value: {
      kind: "managed", deleted: 2, failures: 1, refusals: ["a1: kept"], deferred: true, truncated: true,
    } } }); });
    expect(document.activeElement).toBe(opener);
    expect(host.textContent).toContain(t("storage.cleanupManagedResult", { count: 2 }));
    expect(host.textContent).toContain("a1: kept");
    expect(host.textContent).toContain(t("storage.reclaimDeferred"));
    expect(host.textContent).toContain(t("storage.reclaimTruncated"));
  } finally { act(() => render(null, host)); host.remove(); }
});
