import { afterEach } from "vitest";
import { unlistedRequests } from "../data/test/request-shapes";

// Studio #584: a Core request shape missing from web/data/src/request-shapes.json fails the test
// that sent it; add an example there and the bridge test checks that the allowlist admits it.
afterEach(() => {
  if (!unlistedRequests.length) return;
  const shapes = [...new Set(unlistedRequests.splice(0))];
  throw new Error(`Request shapes missing from web/data/src/request-shapes.json: ${shapes.join(", ")}`);
});
