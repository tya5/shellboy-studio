import { renderTextView, viewDecision } from "./viewer-content.js";

const MAX_BYTES = 8 * 1024 * 1024;

async function readBytes(api, path) {
  const chunks = [];
  let offset = 0;
  let cursor;
  do {
    const page = await api.file.read(path, cursor);
    const bytes = Uint8Array.from(atob(page.base64), char => char.charCodeAt(0));
    offset += bytes.byteLength;
    if (offset > MAX_BYTES) throw new Error("File exceeds the viewer's 8 MiB limit.");
    chunks.push(bytes);
    cursor = page.next_cursor;
  } while (cursor);
  const bytes = new Uint8Array(offset);
  let written = 0;
  for (const chunk of chunks) { bytes.set(chunk, written); written += chunk.byteLength; }
  return bytes;
}

async function show() {
  const api = window.shellboy;
  const status = document.querySelector("#status");
  const content = document.querySelector("#content");
  try {
    await api.ready;
    const { path, format = "auto" } = api.params;
    document.querySelector("#path").textContent = path;
    const view = viewDecision(document.documentElement.dataset.viewer, format, path);
    const bytes = await readBytes(api, path);
    if (view.kind === "image") {
      const url = URL.createObjectURL(new Blob([bytes], { type: view.mime }));
      try {
        const image = document.createElement("img");
        image.alt = path;
        image.src = url;
        await image.decode();
        content.append(image);
      } finally { URL.revokeObjectURL(url); }
    } else {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      content.append(renderTextView(view, text, document));
    }
    status.textContent = "";
  } catch (error) { status.textContent = error.message || "The file could not be displayed."; }
}

void show();
