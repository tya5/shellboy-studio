import { describe, expect, it } from "vitest";
import { parseStandaloneLaunch, standalonePath } from "../src/app-launch-route";

describe("standalone launch URLs", () => {
  it("distinguishes a bare app from committed empty parameters", () => {
    const path = "/standalone/field%20notes/";
    expect(parseStandaloneLaunch(path, "")).toEqual({ name: "field notes", query: undefined });
    expect(parseStandaloneLaunch(path, "#?")).toEqual({ name: "field notes", query: "" });
    expect(standalonePath({ name: "field notes", query: "" })).toBe(`${path}#?`);
  });

  it("uses the shared canonical launch codec", () => {
    const launch = parseStandaloneLaunch("/standalone/board", "#?view=day&project=North%20Hall");
    expect(launch && standalonePath(launch)).toBe("/standalone/board/#?project=North%20Hall&view=day");
  });

  it("preserves sibling identities and accepts the older slashless bookmark", () => {
    for (const name of ["board", "board-next"]) {
      const path = `/standalone/${name}/`;
      expect(standalonePath({ name })).toBe(path);
      expect(parseStandaloneLaunch(path, "")?.name).toBe(name);
      expect(parseStandaloneLaunch(path.slice(0, -1), "")?.name).toBe(name);
    }
  });

  it.each([
    ["/standalone/board/extra", ""], ["/standalone/%2F", ""], ["/standalone/%ZZ", ""],
    ["/standalone/board", "#token=not-a-launch"], ["/standalone/board", "#?x=1&x=2"],
  ])("rejects invalid routes: %s %s", (path, hash) => {
    expect(parseStandaloneLaunch(path, hash)).toBeUndefined();
  });
});
