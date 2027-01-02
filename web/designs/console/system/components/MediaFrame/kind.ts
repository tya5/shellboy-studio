import type { IconRole } from "../Icon";

/** What a file is, known before anything of it loads: the frame's first paint has its final height. */
export type Media = { readonly kind: "image" | "video" | "audio" | "other"; readonly icon: IconRole };

const IMAGE: Media = { kind: "image", icon: "artifact.image" };
const VIDEO: Media = { kind: "video", icon: "artifact.unknown" };
const AUDIO: Media = { kind: "audio", icon: "artifact.unknown" };
const PDF: Media = { kind: "other", icon: "artifact.pdf" };
const TEXT: Media = { kind: "other", icon: "artifact.text" };
const OTHER: Media = { kind: "other", icon: "artifact.unknown" };

/** From the name a message writes. The types here and below are the ones the bridge answers for the page (`src/shown_file.rs`). */
export function mediaByName(name: string): Media {
  const suffix = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return /^(?:png|jpe?g|gif|webp)$/.test(suffix) ? IMAGE : /^(?:mp4|m4v|mov|webm)$/.test(suffix) ? VIDEO
    : /^(?:mp3|m4a|wav|ogg|oga|opus|flac|aac)$/.test(suffix) ? AUDIO : suffix === "pdf" ? PDF : /^(?:md|txt|csv|log)$/.test(suffix) ? TEXT : OTHER;
}

/** From the MIME type an artifact version carries. */
export function mediaByType(mime: string | null | undefined): Media {
  const type = mime?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return /^image\/(?:png|jpeg|gif|webp)$/.test(type) ? IMAGE : /^video\/(?:mp4|x-m4v|quicktime|webm)$/.test(type) ? VIDEO
    : /^audio\/(?:mpeg|mp3|mp4|x-m4a|m4a|wav|x-wav|wave|vnd\.wave|ogg|opus|flac|x-flac|aac|x-aac)$/.test(type) ? AUDIO : type.startsWith("image/") ? { kind: "other", icon: "artifact.image" } : type === "application/pdf" ? PDF : type.startsWith("text/") ? TEXT : OTHER;
}
