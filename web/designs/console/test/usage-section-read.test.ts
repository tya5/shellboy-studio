import { describe, expect, it } from "vitest";
import { usageSectionRead, type SectionInput } from "../screens/panel-read";

// The Usage section over usage.get and the Thread detail its model row reads (Studio issue 637).
describe("usageSectionRead", () => {
  const usageRetry = () => {};
  const detailRetry = () => {};
  const usage = (read: Partial<SectionInput> = {}): SectionInput => ({ loaded: true, loading: false, retry: usageRetry, ...read });
  const detail = (read: Partial<SectionInput> = {}): SectionInput => ({ loaded: true, loading: false, retry: detailRetry, ...read });
  const failure = { kind: "owner", message: "storage" };

  it("waits for the detail although usage was accepted", () => {
    expect(usageSectionRead(usage(), detail({ loaded: false, loading: true }), false).state).toBe("loading");
    expect(usageSectionRead(usage({ loaded: false, loading: true }), detail(), false).state).toBe("loading");
    expect(usageSectionRead(usage(), detail(), false).state).toBe("ready");
  });

  it("shows a failed read and retries that read", () => {
    const detailFailed = usageSectionRead(usage(), detail({ loaded: false, error: failure }), false);
    expect(detailFailed.state).toBe("failed");
    expect(detailFailed.retry?.run).toBe(detailRetry);
    const usageFailed = usageSectionRead(usage({ loaded: false, error: "usage-read-failed" }), detail(), false);
    expect(usageFailed.state).toBe("failed");
    expect(usageFailed.retry?.run).toBe(usageRetry);
  });

  it("keeps accepted values over a failed reread", () => {
    const stale = usageSectionRead(usage(), detail({ error: failure }), false);
    expect(stale.state).toBe("stale");
    expect(stale.retry?.run).toBe(detailRetry);
  });
});
