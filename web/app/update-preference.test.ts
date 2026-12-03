import { signal } from "@preact/signals-core";
import { expect, it } from "vitest";
import type { ReleaseNoticeState } from "../data/src/protocol";
import { createUpdatePreference } from "./update-preference";

it("retires pending on disconnect and ignores the retired request's response", async () => {
  const confirmed = signal<ReleaseNoticeState | null>({ enabled: true, version: null });
  const responses: ((accepted: boolean) => void)[] = [];
  const updates = createUpdatePreference(confirmed, () => new Promise(resolve => responses.push(resolve)));
  try {
    const old = updates.setEnabled(false);
    expect(updates.busy.value).toBe(true);
    confirmed.value = null;
    expect(updates.busy.value).toBe(false);
    confirmed.value = { enabled: true, version: null };
    const current = updates.setEnabled(false);
    responses[0]!(false);
    await old;
    expect(updates.failed.value).toBe(false);
    expect(updates.busy.value).toBe(true);
    confirmed.value = { enabled: false, version: null };
    expect(updates.busy.value).toBe(false);
    responses[1]!(true);
    await current;
  } finally {
    updates.dispose();
  }
});
