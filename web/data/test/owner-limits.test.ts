import { describe, expect, it } from "vitest";
import { Link } from "../src/link";
import { FakeOwnerDb, FakeTransport } from "./harness";
import cases from "./owner-limit-cases.json";

function fixture() {
  const transport = new FakeTransport();
  const link = new Link(transport);
  const owner = new FakeOwnerDb();
  owner.history.$thread = Array.from({ length: 4 }, (_, ordinal) => ({
    node_id: ordinal === 0 ? "$node" : `n${ordinal}`, selection: { ordinal },
  }));
  link.start();
  transport.open();
  transport.onCall = call => {
    const result = owner.answer(call);
    if (result.ok) transport.ok(call.id, result.result);
    else transport.ownerError(call.id, result.code, result.message, result.details);
  };
  return { transport, link };
}

const accepted = { ok: true, response: { ok: true } };
const refused = (code: string) => ({ ok: true, response: { ok: false, error: { code } } });

function send(link: Link, command: string, args: object) {
  return link.call(command, args).promise;
}

describe("fixture owner admission (also exercised by the pinned-owner CI suite)", () => {
  it.each(cases)("$name", async ({ command, args, one_over, code }) => {
    const { transport, link } = fixture();
    const result = await send(link, command, args);
    expect(result).toMatchObject(accepted);
    if (command === "history.window") expect(result).toMatchObject({ response: { result: { total: 4 } } });
    transport.onCall = () => { throw new Error("refused request reached the scenario override"); };
    await expect(send(link, command, { ...args, ...one_over })).resolves.toMatchObject(refused(code));
  });
});
