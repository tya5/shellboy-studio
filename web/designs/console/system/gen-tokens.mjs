#!/usr/bin/env node
// Generates one token file per theme from tokens.json, the only source of token values.
// Run with `npm run tokens`. A test fails if the generated files drift.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function declarations(tokens, themeId, add, comment) {
  for (const c of tokens.color.tokens) add(c.name, c.value[themeId]);
  const families = tokens.type.families;
  add("font-mono", families.mono);
  add("font-sans", themeId === "terminal" ? "var(--font-mono)" : families.sans);
  for (const group of tokens.type.groups)
    for (const s of group.styles) {
      const family = group.family === "mono" ? "var(--font-mono)" : "var(--font-sans)";
      add(`type-${s.name}`, `${s.fontWeight} ${s.fontSize}/${s.lineHeight} ${family}`);
      add(`size-${s.name}`, s.fontSize);
    }
  for (const s of tokens.spacing.tokens) add(s.name, s.value);
  for (const l of tokens.letter.tokens) add(l.name, l.value);
  for (const r of tokens.radius.tokens) add(r.name, tokens.radius[themeId]?.[r.name] ?? r.value);
  for (const m of tokens.motion.tokens) add(m.name, m.value);
  for (const l of tokens.layout.tokens) {
    comment(l.usage);
    add(l.name, l.value);
  }
  for (const e of tokens.elevation.tokens) add(e.name, e.value[themeId] ?? e.value);
}

export function tokenCss(tokens, themeId, isDefault) {
  const lines = [];
  declarations(tokens, themeId, (name, value) => lines.push(`  --${name}: ${value};`), usage => lines.push(`  /* ${usage} */`));
  const scheme = themeId === "light" ? "light" : "dark";
  const selector = isDefault ? `:root, :root[data-ds="${themeId}"]` : `:root[data-ds="${themeId}"]`;
  // Auto starts from the default palette, switching the entire palette together in CSS.
  const auto = themeId === "light"
    ? `@media (prefers-color-scheme: light) { :root[data-ds="auto"] {\n  color-scheme: light;\n${lines.join("\n")}\n} }\n`
    : "";
  return `/* Generated from tokens.json by gen-tokens.mjs. Do not edit. */\n${selector} {\n  color-scheme: ${scheme};\n${lines.join("\n")}\n}\n${auto}`;
}

export function allTokenFiles(tokens) {
  return tokens.color.themes.map((theme, i) => ({ id: theme.id, css: tokenCss(tokens, theme.id, i === 0) }));
}

// Generate the runtime data contract from the same declarations as built-in CSS.
export function themeSchema(tokens) {
  const colors = new Set(tokens.color.tokens.map(token => token.name));
  const radii = new Set(tokens.radius.tokens.map(token => token.name));
  const schema = { fonts: { ...tokens.type.families, system: "system-ui, sans-serif" }, tokens: {} };
  declarations(tokens, "console", (name, value) => {
    if (colors.has(name)) schema.tokens[name] = { kind: "color", value };
    else if (name.startsWith("font-")) schema.tokens[name] = { kind: "font" };
    else if (name.startsWith("type-")) {
      const [weight, scale, family] = value.split(" ");
      const [size, height] = scale.split("/");
      schema.tokens[name] = { kind: "type", weight: Number(weight), size: parseFloat(size), height: height.endsWith("px") ? parseFloat(height) / parseFloat(size) : Number(height), family };
    } else if (name === "shadow-popover") schema.tokens[name] = { kind: "shadow" };
    else {
      // Geometry stays near Studio's shipped proportions; never shrink a touch target.
      const base = name === "size-right-panel" ? Number.parseFloat(tokens.layout.tokens.find(t => t.name === "size-details").value) : parseFloat(value);
      const unit = name === "size-right-panel" ? "px" : String(value).slice(String(base).length);
      if (!Number.isFinite(base) || !["px", "em", "s", ""].includes(unit)) throw new Error(`No theme token schema: ${name}`);
      const typeSize = schema.tokens[`type-${name.slice(5)}`]?.kind === "type";
      const min = radii.has(name) ? 0 : name === "size-touch" ? 44 : typeSize ? Math.max(11, base * 0.85) : base * 0.75;
      const max = radii.has(name) ? 16 : base * 1.25;
      const kind = tokens.layout.tokens.find(t => t.name === name)?.valueType ?? "number";
      schema.tokens[name] = { kind, min, max, unit };
    }
  }, () => {});
  const rows = Object.entries(schema.tokens).map(([name, rule]) => `    ${JSON.stringify(name)}: ${JSON.stringify(rule)}`);
  return `{\n  "fonts": ${JSON.stringify(schema.fonts)},\n  "tokens": {\n${rows.join(",\n")}\n  }\n}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tokens = JSON.parse(readFileSync(join(here, "tokens.json"), "utf8"));
  writeFileSync(join(here, "theme-schema.json"), themeSchema(tokens));
  for (const f of allTokenFiles(tokens)) writeFileSync(join(here, "tokens", `${f.id}.css`), f.css);
}
