import type { IconRole } from "../Icon";

/** What a file is, known before anything of it loads: the frame's first paint has its final height. */
export type Media = { readonly kind: "image" | "other"; readonly icon: IconRole };

const IMAGE: Media = { kind: "image", icon: "artifact.image" };
const PDF: Media = { kind: "other", icon: "artifact.pdf" };
const TEXT: Media = { kind: "other", icon: "artifact.text" };
const OTHER: Media = { kind: "other", icon: "artifact.unknown" };

/** From the name a message writes. The image types here and below are the ones the bridge draws (`src/shown_file.rs`). */
export function mediaByName(name: string): Media {
  const suffix = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return /^(?:png|jpe?g|gif|webp)$/.test(suffix) ? IMAGE : suffix === "pdf" ? PDF : /^(?:md|txt|csv|log)$/.test(suffix) ? TEXT : OTHER;
}

/** From the MIME type an artifact version carries. */
export function mediaByType(mime: string | null | undefined): Media {
  const type = mime?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return /^image\/(?:png|jpeg|gif|webp)$/.test(type) ? IMAGE : type.startsWith("image/") ? { kind: "other", icon: "artifact.image" } : type === "application/pdf" ? PDF : type.startsWith("text/") ? TEXT : OTHER;
}
