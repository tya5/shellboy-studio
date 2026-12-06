const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 500;
const MAX_COLUMNS = 50;

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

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

function markdown(text, content) {
  // A starter subset: headings, paragraphs and fenced code; never interpret raw HTML.
  const parts = text.split(/^```[^\n]*\n|^```\s*$/m);
  for (const [index, part] of parts.entries()) {
    if (index % 2) { content.append(node("pre", part)); continue; }
    for (const paragraph of part.trim().split(/\r?\n\s*\r?\n/)) {
      if (!paragraph) continue;
      const heading = /^(#{1,5}) (.+)$/.exec(paragraph);
      content.append(heading ? node(`h${heading[1].length + 1}`, heading[2]) : node("p", paragraph));
    }
  }
}

function csv(text) {
  const rows = [];
  let row = [], start = 0, quoted = false, closed = false;
  const push = end => {
    const value = text.slice(start, end);
    row.push(closed ? value.slice(1, -1).replaceAll('""', '"') : value);
    if (row.length > MAX_COLUMNS) throw new Error(`More than ${MAX_COLUMNS} columns.`);
    closed = false;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') i++;
      else if (char === '"') { quoted = false; closed = true; }
      continue;
    }
    if (char === '"' && i === start) { quoted = true; continue; }
    if (char === ',' || char === '\n' || char === '\r') {
      push(i);
      if (char !== ',') {
        rows.push(row);
        if (rows.length > MAX_ROWS + 1) throw new Error(`More than ${MAX_ROWS} data rows.`);
        row = [];
        if (char === '\r' && text[i + 1] === '\n') i++;
      }
      start = i + 1;
    } else if (closed || char === '"') throw new Error("Invalid quotes in CSV.");
  }
  if (quoted) throw new Error("Unclosed quoted CSV field.");
  if (start < text.length || row.length) { push(text.length); rows.push(row); }
  const [headers = [], ...values] = rows;
  if (values.some(value => value.length !== headers.length)) throw new Error("CSV rows have different column counts.");
  return [headers, values];
}

function jsonTable(text) {
  const values = JSON.parse(text);
  if (!Array.isArray(values) || values.some(row => !row || typeof row !== "object" || Array.isArray(row))) {
    throw new Error("Expected a JSON array of objects.");
  }
  if (values.length > MAX_ROWS) throw new Error(`More than ${MAX_ROWS} data rows.`);
  const headers = new Set();
  for (const row of values) {
    for (const key of Object.keys(row)) {
      headers.add(key);
      if (headers.size > MAX_COLUMNS) throw new Error(`More than ${MAX_COLUMNS} columns.`);
    }
  }
  const columns = [...headers];
  return [columns, values.map(row => columns.map(key => {
    if (!Object.hasOwn(row, key)) return "";
    const value = row[key];
    return typeof value === "string" ? value : JSON.stringify(value);
  }))];
}

function table(headers, values) {
  const output = node("table");
  const heading = output.createTHead().insertRow();
  for (const header of headers) {
    const cell = node("th", header);
    cell.scope = "col";
    heading.append(cell);
  }
  const body = output.createTBody();
  for (const valuesRow of values) {
    const row = body.insertRow();
    for (const value of valuesRow) row.insertCell().textContent = value;
  }
  return output;
}

const raster = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

export function viewDecision(kind, format, path) {
  const suffix = path.split('.').at(-1).toLowerCase();
  if (kind === "diff") return { kind: "diff" };
  if (kind === "table") {
    const effective = format === "auto" ? suffix : format;
    if (effective !== "csv" && effective !== "json") throw new Error("Choose CSV or JSON format.");
    return { kind: effective };
  }
  if (format === "image" || (format === "auto" && Object.hasOwn(raster, suffix))) {
    if (!Object.hasOwn(raster, suffix)) throw new Error("Only PNG, JPEG, GIF and WebP images are supported.");
    return { kind: "image", mime: raster[suffix] };
  }
  return { kind: format === "markdown" || (format === "auto" && ["md", "markdown"].includes(suffix)) ? "markdown" : "text" };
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
        const image = node("img");
        image.alt = path;
        image.src = url;
        await image.decode();
        content.append(image);
      } finally { URL.revokeObjectURL(url); }
    } else {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (view.kind === "csv" || view.kind === "json") {
        const [headers, values] = view.kind === "json" ? jsonTable(text) : csv(text);
        if (values.length > MAX_ROWS) throw new Error(`More than ${MAX_ROWS} data rows.`);
        content.append(table(headers, values));
      } else if (view.kind === "markdown") {
        markdown(text, content);
      } else {
        if (view.kind === "diff") content.append(node("p", "Saved diff snapshot. This app does not run Git."));
        content.append(node("pre", text));
      }
    }
    status.textContent = "";
  } catch (error) { status.textContent = error.message || "The file could not be displayed."; }
}

if (typeof document !== "undefined") void show();
