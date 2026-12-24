import { act } from "preact/test-utils";
import { settle, type FakeOwnerDb, type FakeTransport } from "../data/test/harness";
import type { OwnerInfo } from "../data/src/protocol";

/** The four states of a Core restart that a mounted screen must show with the same layout (Studio #603). */
export type ConnectionState = "connected" | "lost" | "reads outstanding" | "settled";

/**
 * The rendered structure of the given roots: one entry per element (tag, classes, section slot, role, disabled),
 * without popovers (Tooltip bubbles), which sit in the top layer and follow the action's state there. Two equal shapes have the
 * same boxes in the same order: nothing was inserted, removed or moved.
 */
export function renderedShape(...roots: readonly (Element | null)[]): string[] {
  const shape: string[] = [];
  const walk = (element: Element, depth: number) => {
    if (element.hasAttribute("popover")) return;
    shape.push(`${"  ".repeat(depth)}${element.tagName.toLowerCase()}${[...element.classList].map(name => `.${name}`).join("")}`
      + ["data-section-slot", "data-section-state", "role", "aria-label"].map(name => element.hasAttribute(name) ? `[${name}=${element.getAttribute(name)}]` : "").join(""));
    for (const child of element.children) walk(child, depth + 1);
  };
  for (const root of roots) if (root) walk(root, 0);
  return shape;
}

/**
 * Walks a mounted fixture through a restart of the same owner data directory: the connection is lost, a new
 * instance connects and its reads are not answered yet (reads outstanding), then every read is answered (settled).
 * `via: "owner"`: the bridge stays and reports Core unreachable, then restarted; `via: "socket"`: the bridge socket
 * closes and opens again with a hello (with the bridge facts in `hello`, as the first one said them). `shape` is taken
 * in each state, the first one as the fixture stands when called.
 */
export async function acrossRestart<T>(fixture: { t: FakeTransport; db: FakeOwnerDb }, shape: () => T, via: "owner" | "socket",
  next: Pick<OwnerInfo, "instance_id" | "capabilities">, dataDir = "/temp/owner-a", hello: { desktop?: boolean; core_management?: boolean } = {}): Promise<Record<ConnectionState, T>> {
  const { t, db } = fixture;
  const connected = shape();
  const restarted = { state: "connected" as const, info: { protocol_version: 5, ...next } };
  act(() => {
    if (via === "socket") t.drop();
    else t.push({ t: "owner", event: "unreachable", owner: { state: "unreachable" } });
  });
  const lost = shape();
  await act(async () => {
    if (via === "socket") { t.open(); t.push({ t: "hello", bridge_version: "0.0.1", ...hello, data_dir: dataDir, enrolled_owner: null, owner: restarted }); }
    else t.push({ t: "owner", event: "restarted", owner: restarted });
  });
  if (t.calls().every(call => db.answered.has(call.id))) throw new Error("The new instance has no read outstanding");
  const outstanding = shape();
  for (let round = 0; round < 4; round++) await act(async () => { await settle(t, db); });
  return { connected, lost, "reads outstanding": outstanding, settled: shape() };
}
