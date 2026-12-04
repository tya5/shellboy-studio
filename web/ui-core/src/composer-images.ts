export type ImageResult = { status: "accepted" } | { status: "refused" | "unconfirmed"; reason: string };
export interface DraftImage { file: File; result?: ImageResult }
export const composerImageTypes = "image/png,image/jpeg,image/gif,image/webp";

export async function uploadComposerImage(instance: string, thread: string, file: File): Promise<ImageResult> {
  try {
    const response = await fetch(`/composer-images/${encodeURIComponent(instance)}/${encodeURIComponent(thread)}`, {
      method: "POST", body: file, credentials: "same-origin", redirect: "error",
    });
    const value: unknown = await response.json();
    if (value && typeof value === "object" && "status" in value) {
      if (response.ok && value.status === "accepted") return { status: "accepted" };
      if ((value.status === "refused" || (response.ok && value.status === "unconfirmed")) && "reason" in value && typeof value.reason === "string") {
        return { status: value.status, reason: value.reason };
      }
    }
  } catch { /* A lost HTTP result cannot establish whether Add was accepted. */ }
  return { status: "unconfirmed", reason: "" };
}

export async function addDraftImages(images: readonly DraftImage[], current: () => boolean,
  upload: (file: File) => Promise<ImageResult>, report: (index: number, result: ImageResult) => void): Promise<boolean> {
  if (images.some(image => image.result?.status === "unconfirmed")) return false;
  for (const [index, image] of images.entries()) {
    if (!current()) return false;
    if (image.result?.status === "accepted") continue;
    const result = await upload(image.file);
    report(index, result);
    if (result.status !== "accepted") return false;
  }
  return current();
}
