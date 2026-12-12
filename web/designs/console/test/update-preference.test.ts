import { expect, it } from "vitest";
import { ShellboyData } from "../../../data/src";
import { RetainedBudget } from "../../../data/src/retained-budget";

import { FakeTransport } from "../../../data/test/harness";
import { createUpdatePreference } from "../../../app/update-preference";

it("retires pending on disconnect and ignores the retired socket result", async () => {
  const transport = new FakeTransport();
  const data = new ShellboyData({ ownerContext: { endpoint: "test" }, connect: () => transport, retainedBudget: new RetainedBudget() });
  const updates = createUpdatePreference(data);
  const publish = () => transport.push({ t: "release_notice", state: { enabled: true, version: null } });
  const calls = () => transport.calls("bridge.release_preference.set");
  try {
    data.start();
    transport.open();
    publish();
    const old = updates.setEnabled(false);
    expect(updates.busy.value).toBe(true);
    transport.drop();
    expect(updates.busy.value).toBe(false);
    transport.open();
    publish();
    const current = updates.setEnabled(false);
    transport.okRaw(calls()[0]!.id, { enabled: false });
    await old;
    expect(updates.failed.value).toBe(false);
    expect(updates.busy.value).toBe(true);
    transport.okRaw(calls()[1]!.id, { enabled: false });
    await current;
    expect(updates.busy.value).toBe(false);
  } finally {
    updates.dispose();
    data.stop();
  }
});
