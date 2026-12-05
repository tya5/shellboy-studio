import { describe, expect, it } from "vitest";
import { formatLaunchQuery, parseLaunchQuery } from "../src/app-launch-route";

describe("app launch query", () => {
  it("preserves exact values and serializes in declaration order", () => {
    const parsed = parseLaunchQuery("view=checks&label=Release%20notes%20%2B%20QA&repo=%2Fwork%2Fstudio");
    expect(parsed).toEqual({ ok: true, values: { repo: "/work/studio", view: "checks", label: "Release notes + QA" } });
    if (!parsed.ok) throw new Error("Expected a valid launch query");
    expect(formatLaunchQuery(["repo", "view", "label", "unused"], parsed.values)).toBe("repo=%2Fwork%2Fstudio&view=checks&label=Release%20notes%20%2B%20QA");
    expect(formatLaunchQuery(["repo", "label"], { repo: "/work", label: "" })).toBe("repo=%2Fwork&label=");
  });

  it.each(["repo=a&%72epo=b", "repo=%ZZ", "repo=%FF", "repo", "repo=a&&view=b", `repo=${"x".repeat(4096)}`])("rejects invalid query %s", query => {
    expect(parseLaunchQuery(query)).toEqual({ ok: false });
  });
});
