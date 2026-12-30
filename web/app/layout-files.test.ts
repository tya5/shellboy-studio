import { afterEach, expect, it, vi } from "vitest";
import { createLayoutFiles } from "./layout-files";
import { parseLayout, type ConsoleLayout } from "../ui-core/src/layout";

const revision = "b".repeat(64);
const document = JSON.stringify({version: 1, regions: {leftSidebar: [], rightSidebar: [], main: [], header: [], footer: []}});
const admitted: ConsoleLayout = {design: "console", leftSidebar: ["thread-list", "thread-tools"], rightSidebar: ["thread", "activity", "decisions"], main: ["route-content"], header: ["route-header"], footer: ["connection-status"]};
const reply = (source: string, current = revision) => new Response(source, {headers: {etag: `"${current}"`}});
const app = (saved?: string) => {
  const persist = vi.fn();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  return {files: createLayoutFiles(saved, persist, source => { const result = parseLayout(source); return result.ok ? {ok: true, layout: admitted} : result; }), persist, fetch};
};
afterEach(() => vi.unstubAllGlobals());

it("lists without applying and publishes only a verified explicit selection", async () => {
  const {files, fetch, persist} = app();
  fetch.mockResolvedValueOnce(Response.json({work: revision}));
  await files.refresh();
  expect(files.catalogue.value).toEqual({status: "complete", files: [{id: "work", revision}]});
  let reread!: (response: Response) => void;
  fetch.mockReturnValueOnce(new Promise(resolve => { reread = resolve; }));
  const refresh = files.refresh();
  expect(files.catalogue.value).toEqual({status: "complete", files: [{id: "work", revision}]});
  reread(Response.json({work: revision, more: null}));
  await refresh;
  expect(files.catalogue.value).toEqual({status: "complete", files: [{id: "work", revision}, {id: "more", revision: null}]});
  // A failed re-read keeps the files the last scan listed (#202).
  fetch.mockResolvedValueOnce(new Response(null, {status: 503}));
  await files.refresh();
  expect(files.catalogue.value).toEqual({status: "failed", files: [{id: "work", revision}, {id: "more", revision: null}]});
  expect(files.arrangement.value).toBeUndefined();
  expect(persist).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(reply(document));
  await files.select("work", revision);
  expect(files.selected.value).toBe("work");
  expect(files.arrangement.value).toEqual(admitted);
  expect(persist).toHaveBeenLastCalledWith("work");
  fetch.mockResolvedValueOnce(reply(document, "a".repeat(64)));
  await files.select("work", revision);
  expect(files.arrangement.value).toBeUndefined();
  expect(files.rejection.value).toEqual({reason: "changed"});
});

it("rejects an invalid saved file on restore and cannot publish a reply after reset", async () => {
  const {files, fetch} = app("work");
  fetch.mockResolvedValueOnce(reply('{"version":2,"regions":{}}'));
  await files.restore();
  expect(files.rejection.value).toEqual({reason: "version"});
  let respond!: (response: Response) => void;
  fetch.mockReturnValueOnce(new Promise(resolve => { respond = resolve; }));
  const selection = files.select("work", revision);
  files.reset();
  respond(reply(document));
  await selection;
  expect(files.rejection.value).toBeUndefined();
  expect(files.arrangement.value).toBeUndefined();
});
