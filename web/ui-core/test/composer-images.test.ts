import { expect, it } from "vitest";
import { addDraftImages, type DraftImage, type ImageResult } from "../src/composer-images";

it.each(["refused", "unconfirmed"] as const)("stops at a %s Add and does not replay accepted or unconfirmed Adds", async status => {
  const images: DraftImage[] = ["one", "two", "three"].map(name => ({ file: new File([name], name) }));
  const calls: string[] = [];
  let fail = true;
  const upload = async (file: File): Promise<ImageResult> => {
    calls.push(file.name);
    return file.name === "two" && fail ? { status, reason: "Core reason" } : { status: "accepted" };
  };
  const report = (i: number, result: ImageResult) => { images[i]!.result = result; };
  expect(await addDraftImages(images, () => true, upload, report)).toBe(false);
  expect(calls).toEqual(["one", "two"]);
  expect(images[1]?.result).toMatchObject({ status, reason: "Core reason" });
  fail = false;
  expect(await addDraftImages(images, () => true, upload, report)).toBe(status === "refused");
  expect(calls.slice(2)).toEqual(status === "refused" ? ["two", "three"] : []);
});

it("keeps the accepted result but does not continue or allow Send if the selected scope changes", async () => {
  const images = ["a", "b"].map(name => ({ file: new File([], name) }));
  const calls: string[] = [];
  let current = true;
  const results: ImageResult[] = [];
  expect(await addDraftImages(images, () => current, async file => {
    calls.push(file.name);
    current = false;
    return { status: "accepted" };
  }, (_index, result) => results.push(result))).toBe(false);
  expect(calls).toEqual(["a"]);
  expect(results.map(result => result.status)).toEqual(["accepted"]);
});
