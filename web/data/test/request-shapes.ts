import shapes from "../src/request-shapes.json";

// Studio #584: the bridge allowlist and the web's requests are owned in two places. Every Core
// request a test sends must have its shape in request-shapes.json, and the bridge's
// every_web_request_shape_is_admitted test admits each listed example, so a new flag the bridge
// refuses fails a test instead of a screen. Bridge-local calls never reach the allowlist.

/** A request's shape for the allowlist: the command and the names of its args set to true. */
export const requestShape = (command: string, args: unknown): string => JSON.stringify([command,
  Object.entries((args ?? {}) as Record<string, unknown>).filter(([, value]) => value === true).map(([name]) => name).sort()]);

const listed = new Set(shapes.map(shape => requestShape(shape.command, shape.args)));
const bridgeLocal = /^(bridge|apps|rescue)\./;

/** Shapes sent since the last check; the test setup fails the test that sent one. */
export const unlistedRequests: string[] = [];

export function checkRequestShape(command: string, args: unknown): void {
  if (bridgeLocal.test(command)) return;
  const shape = requestShape(command, args);
  if (!listed.has(shape)) unlistedRequests.push(shape);
}
